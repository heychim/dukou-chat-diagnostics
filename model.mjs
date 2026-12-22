// The UI and the export both read this vocabulary. Never fall back to an
// arbitrary provider string, even when it happens to look like an error code.
export const statuses = Object.freeze({
  completed: '完成', partial: '部分未完成', recovered: '已恢复', failed: '失败',
  skipped: '未执行', waiting: '等待后续', running: '进行中', interrupted: '缺少回执'
});
export const actions = Object.freeze({
  send: '发送消息', edit: '修改消息', regenerate: '重新生成', sync: '更新记录',
  summary: '整理摘要', voice: '生成语音', task: '后台任务'
});
export const steps = Object.freeze({
  check: '发送前检查', send: '提交消息', store: '保存消息', memory: '读取记忆',
  model: '请求模型', tool: '执行工具', stream: '接收回复', receipt: '读取回执',
  voice: '合成语音', sync: '同步记录', summary: '整理摘要', other: '其他步骤'
});
export const reasons = Object.freeze({
  timeout: '等待超时', network: '连接中断', login: '登录已失效', permission: '没有操作权限',
  rate: '请求过于频繁', quota: '可用额度不足', busy: '上一条还在处理', format: '返回格式异常',
  arguments: '工具参数未通过检查', stream: '回复中断', unavailable: '服务暂时不可用',
  missing: '未收到最终回执', cancelled: '已取消', other: '未记录具体原因'
});
const completedEffects = Object.freeze({
  appointment: '预约已创建', reminder: '提醒已创建', voice: '语音已生成', done: '工具操作已完成'
});
const uncertainEffects = Object.freeze({
  appointment: '还不确定是否已预约', reminder: '还不确定是否已建好提醒',
  voice: '语音可能已经提交', done: '工具结果还没确认'
});
const oneOf = (name, dictionary, fallback) =>
  typeof name === 'string' && Object.hasOwn(dictionary, name) ? name : fallback;
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
const http = value => Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const opaque = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(value);
const safeDate = time => count(time) !== null && time <= 8640000000000000;

export function identity({windowTag, requestId, action}) {
  if (!opaque(windowTag) || !opaque(requestId) || !oneOf(action, actions)) {
    throw new TypeError('需要有效的窗口、请求编号和操作。');
  }
  return JSON.stringify([windowTag, requestId, action]);
}

function normalizeStep(step) {
  if (!object(step) || !oneOf(step.status, statuses)) throw new TypeError('无效的步骤状态。');
  return {
    name: oneOf(step.name, steps, 'other'), status: step.status, durationMs: count(step.durationMs),
    reason: oneOf(step.reason, reasons, null), httpStatus: http(step.httpStatus)
  };
}

// A cache sample represents one model call. Missing usage must stay unknown.
function normalizeSample(sample) {
  if (!object(sample)) throw new TypeError('无效的缓存样本。');
  return {
    input: count(sample.input), read: count(sample.read), write: count(sample.write),
    ttl: ['5m', '1h'].includes(sample.ttl) ? sample.ttl : 'unknown'
  };
}

export function normalize(input) {
  if (!object(input) || !oneOf(input.status, statuses)) throw new TypeError('无效的运行状态。');
  const key = identity(input);
  const {windowTag, requestId, action, status, steps = [], cache = [], version = 0,
    source = 'client', at = Date.now()} = input;
  if (!['client', 'server'].includes(source) || count(version) === null || !safeDate(at) ||
      !Array.isArray(steps) || steps.length > 128 || !Array.isArray(cache) || cache.length > 64) {
    throw new TypeError('请检查记录来源、版本、时间或步骤数量。');
  }
  const timeline = Array.from(steps, normalizeStep);
  let delivery = ['not_sent', 'sent', 'saved'].includes(input.delivery) ? input.delivery : 'unknown';
  const context = ['included', 'excluded'].includes(input.context) ? input.context : 'unknown';
  const operation = oneOf(input.operation, completedEffects, action === 'voice' ? 'voice' : null);
  let effect = oneOf(input.effect, completedEffects, input.effect === 'none' ? 'none' : 'unknown');
  if (delivery === 'not_sent' && (context === 'included' ||
      timeline.some(s => s.status !== 'skipped' && ['send','model','stream','tool','voice'].includes(s.name)))) {
    delivery = 'unknown';
  }
  const tools = timeline.filter(s => s.name === 'tool' || s.name === 'voice');
  // A final receipt can resolve an earlier missing step for one matching
  // operation. With multiple operations we need their individual outcomes.
  const settled = source === 'server' && isComplete(status) && tools.length === 1 &&
    Object.hasOwn(completedEffects, effect) && (!operation || operation === effect) &&
    tools[0].name === (effect === 'voice' ? 'voice' : 'tool');
  if (!Object.hasOwn(completedEffects, effect) && tools.some(s => isComplete(s.status))) effect = 'done';
  const unsettled = !settled && tools.some(s => ['waiting', 'running', 'interrupted', 'partial'].includes(s.status));
  if (unsettled) effect = 'unknown';
  return {
    key, windowTag, requestId, action, source, version, at, delivery, context, effect, operation,
    status: unsettled && isComplete(status) ? 'partial' : status,
    reason: oneOf(input.reason, reasons, null), httpStatus: http(input.httpStatus),
    durationMs: count(input.durationMs), steps: timeline, cache: Array.from(cache, normalizeSample)
  };
}

export const isComplete = status => status === 'completed' || status === 'recovered';
export const isIssue = status => ['partial', 'interrupted', 'failed'].includes(status);
export const hadIssue = run => run.hadFailure || isIssue(run.status) || run.status === 'recovered' ||
  run.steps.some(s => isIssue(s.status));
export const showAlert = run => run.hadFailure && !run.cleared && !run.seen && isIssue(run.status);

// The HTTP code can explain a step. It never decides whether to send again.
export function guidance(run, canQuery = false) {
  const {action, status, context, delivery, effect, reason} = run;
  const show = (title, message, decision) => ({title, message, decision});
  const check = (title = '先核对结果') => show(title, canQuery
    ? '点「查询结果」读取原请求。先别重发，查询不会发送消息。'
    : '先看原消息有没有回复或工具记录。结果还不确定，请不要重发。', 'check');
  if (isComplete(status)) {
    const text = Object.hasOwn(completedEffects, effect) ? completedEffects[effect] + '。不用重发，可以接着聊。'
      : ['send', 'edit', 'regenerate'].includes(action)
        ? '不用重发，回到聊天看回复，可以接着聊。' : '这次操作已完成，无需重复操作。';
    return show(status === 'recovered' ? '已经恢复' : '已完成', text, 'continue');
  }
  if (status === 'skipped') return show('本次未执行', '这次操作已跳过。', 'skip');
  if (status === 'running' || status === 'waiting') {
    return show('仍在处理', '请等这次处理结束，不用重发。', 'wait');
  }
  if (action === 'sync') {
    return show('记录没有刷新', '稍后再刷新。已经看到回复可以接着聊，不要因此重发消息。', 'refresh');
  }
  if (action === 'summary') {
    return show('请核对摘要进度', '先查看上次整理的位置，不用重发聊天消息。', 'review');
  }
  if (Object.hasOwn(completedEffects, effect)) {
    return show(completedEffects[effect], '不要重复下指令。想继续这个话题，只补问没答的部分。', 'follow_up');
  }
  if (effect === 'unknown' && Object.hasOwn(uncertainEffects, run.operation)) {
    return show(uncertainEffects[run.operation], canQuery
      ? '先点「查询结果」。只查原任务，不会重复提交。'
      : '请先核对原任务记录。重复提交可能执行两次。', 'check');
  }
  if (status === 'partial') {
    const step = run.steps.find(s => isIssue(s.status));
    if (step?.name === 'memory' && effect === 'none') {
      return show('回复已完成', '这次没能读到记忆。可以接着聊，需要时补充背景，不用重发。', 'continue');
    }
    return check('有步骤没有完成');
  }
  if (action === 'edit' || action === 'regenerate') return check(actions[action] + '的结果需要核对');
  if (status === 'interrupted' || effect !== 'none') return check();
  if (action !== 'send') return show(actions[action] + '未完成', '核对任务记录后再决定是否重试。', 'review');
  if (delivery === 'not_sent') {
    const hint = {login: '请先重新登录，再点发送。', permission: '请先检查权限，再点发送。',
      quota: '请先核对可用额度。', busy: '等上一条处理完，再点发送。'}[reason];
    return show('消息还没发出', hint || '请稍后再点发送。', hint ? 'review' : 'send');
  }
  if (delivery === 'saved' && context === 'excluded') {
    return show('请把这条消息重新发一遍', '回复中断了。下一轮不会自动带上这段话，换话题可以直接聊。', 'restate');
  }
  if (delivery === 'saved' && context === 'included') {
    return show('可以接着聊', '原消息会带到下一轮，可以请对方接着回答。', 'continue');
  }
  return check();
}

export function report(record) {
  // Rebuild at the export boundary too. Neither IDs, raw messages, absolute
  // times nor free-form provider diagnostics are part of the portable report.
  const run = normalize(record);
  const {action, status, delivery, context, effect, operation, durationMs, reason, httpStatus, steps, cache} = run;
  return {schema: 1, action, status, delivery, context, effect, operation, durationMs, reason, httpStatus,
    decision: guidance(run).decision, steps, cache};
}

export function cacheTotals(runs) {
  const cohorts = new Map();
  for (const run of runs) {
    for (const sample of run.cache) {
      const key = JSON.stringify([run.action, sample.ttl]);
      const group = cohorts.get(key) || {action: run.action, ttl: sample.ttl, calls: 0,
        hit: 0, miss: 0, unknown: 0, read: 0, write: 0, writeSamples: 0};
      group.calls++;
      if (sample.read === null) group.unknown++;
      else {
        group.read += sample.read;
        if (sample.read > 0) group.hit++;
        else group.miss++;
      }
      if (sample.write !== null) { group.write += sample.write; group.writeSamples++; }
      cohorts.set(key, group);
    }
  }
  return [...cohorts.values()].sort((a, b) => b.calls - a.calls);
}
