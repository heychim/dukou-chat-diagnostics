import {identity, normalize, isComplete, isIssue, guidance} from './model.mjs';

function snapshot(run) {
  run.steps.forEach(Object.freeze);
  run.cache.forEach(Object.freeze);
  Object.freeze(run.steps);
  Object.freeze(run.cache);
  return Object.freeze(run);
}

// One entry per window, original request and action. A later client clock
// cannot replace a server receipt. Versions are ordered within each source.
function merge(previous, incoming) {
  if (previous) {
    if (isComplete(previous.status)) return previous;
    if (previous.source === 'server' && incoming.source === 'client') return previous;
    if (previous.source === incoming.source && incoming.version <= previous.version) return previous;
    incoming.at = previous.at;
    // Keep the confirmed side effect if a later snapshot only reports text.
    if (!['unknown', 'none'].includes(previous.effect) && ['unknown', 'none'].includes(incoming.effect) &&
        !incoming.steps.some(s => ['voice','tool'].includes(s.name) && !isComplete(s.status))) {
      incoming.effect = previous.effect;
    }
    if (previous.delivery !== 'not_sent' && incoming.delivery === 'not_sent' &&
        ['sent', 'saved'].includes(previous.delivery)) incoming.delivery = 'unknown';
    incoming.operation ??= previous.operation;
    incoming.durationMs ??= previous.durationMs;
    if (!incoming.steps.length) incoming.steps = previous.steps;
    if (!incoming.cache.length) incoming.cache = previous.cache;
    if (isComplete(incoming.status) && previous.hadFailure) incoming.status = 'recovered';
    incoming = normalize(incoming);
  }
  return snapshot({...incoming,
    hadFailure: Boolean(previous?.hadFailure || isIssue(incoming.status) || incoming.status === 'recovered'),
    seen: Boolean(previous?.seen), cleared: Boolean(previous?.cleared)
  });
}

export function createDiagnostics({lookup, limit = 100, storage, storageKey, timeoutMs = 8000} = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000 ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000 ||
      (lookup != null && typeof lookup !== 'function') ||
      (storage && (typeof storageKey !== 'string' || !storageKey.trim()))) {
    throw new TypeError('请检查数量上限、查询配置或独立的存储键。');
  }
  const records = new Map();
  const listeners = new Set();
  const pending = new Map();
  const list = () => [...records.values()].reverse().sort((a, b) => b.at - a.at);
  let storageError = false;
  if (storage) {
    try {
      const data = JSON.parse(storage.getItem(storageKey) ?? '[]');
      if (!Array.isArray(data)) throw new TypeError();
      for (const item of data.slice(0, limit).reverse()) {
        const run = normalize(item);
        records.set(run.key, snapshot({...run, seen: item.seen === true, cleared: item.cleared === true,
          hadFailure: item.hadFailure === true || isIssue(run.status) || run.status === 'recovered'}));
      }
    } catch {
      storageError = true;
    }
  }

  function publish() {
    if (storage) {
      try {
        if (!records.size) storage.removeItem(storageKey);
        else storage.setItem(storageKey, JSON.stringify(list()));
        storageError = false;
      } catch {
        storageError = true;
      }
    }
    for (const notify of listeners) notify();
  }
  function record(input) {
    const run = normalize(input);
    const previous = records.get(run.key);
    const next = merge(previous, run);
    if (next !== previous) {
      records.set(run.key, next);
      if (records.size > limit) {
        const oldest = list().at(-1).key;
        records.delete(oldest);
        pending.delete(oldest);
      }
      publish();
    }
    return next;
  }

  function canQuery(key) {
    const run = records.get(key);
    return Boolean(lookup && run && !run.cleared && !isComplete(run.status) &&
      ['check', 'wait'].includes(guidance(run).decision));
  }
  function query(key) {
    if (pending.has(key)) return pending.get(key);
    if (!canQuery(key)) return Promise.reject(new Error('这条记录无法查询。'));
    const initial = records.get(key);
    const {windowTag, requestId, action} = initial;
    const controller = new AbortController();
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error()); }, timeoutMs);
    });
    const read = Promise.resolve().then(() => pending.get(key) === task
      ? lookup({windowTag, requestId, action}, {signal: controller.signal}) : null);
    const task = Promise.race([read, timeout]).then(receipt => {
      const current = records.get(key);
      // A clear, eviction or concurrent update wins over this response.
      if (pending.get(key) !== task || !current || current.cleared ||
          current.version !== initial.version || current.source !== initial.source) return current;
      if (!receipt || identity(receipt) !== key) throw new TypeError();
      const confirmed = record({...receipt, source: 'server'});
      if (confirmed === current && receipt.status !== current.status) throw new Error();
      return confirmed;
    }).catch(() => {
      throw new Error('没有查到新的回执，原记录已保留。查询没有重发。');
    }).finally(() => {
      clearTimeout(timer);
      if (pending.get(key) === task) pending.delete(key);
    });
    pending.set(key, task);
    return task;
  }

  return Object.freeze({
    record, query, canQuery, list, limit,
    get: key => records.get(key),
    history: () => list().filter(run => run.hadFailure && !run.cleared),
    get storageState() { return storageError ? 'error' : storage ? 'local' : 'memory'; },
    subscribe(notify) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    markSeen(key) {
      const run = records.get(key);
      if (!run || run.seen) return;
      records.set(key, snapshot({...run, seen: true}));
      publish();
    },
    clearHistory() {
      for (const [key, run] of records) {
        if (!run.hadFailure) continue;
        records.set(key, snapshot({...run, cleared: true}));
        pending.delete(key);
      }
      publish();
    },
    clear() {
      records.clear();
      pending.clear();
      publish();
    }
  });
}
