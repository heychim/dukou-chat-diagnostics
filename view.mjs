import {actions, statuses, steps, reasons, guidance, report, showAlert,
  isComplete, isIssue, hadIssue, cacheTotals} from './model.mjs';

const labels = {
  runs: ['最近运行', '按时间查看执行步骤。含失败或中断的记录也包括后来已恢复的请求。'],
  history: ['历史故障记录', '和「最近故障」共用记录。标记已看只消除提醒，只有完成回执能确认恢复。'],
  cache: ['缓存长期观察', '按操作和缓存有效期汇总保留的样本。未提供读取量记为未知，读取为零才算未命中。'],
  storage: ['保存与清理', '这里不会删除聊天、取消任务或改变服务器上的原始数据。']
};
const date = new Intl.DateTimeFormat('zh-CN', {month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false});
const number = n => n == null ? '未知' : n.toLocaleString('zh-CN');
const duration = n => n == null ? '耗时未知' : n < 1000 ? n + ' ms' : (n / 1000).toFixed(2) + ' s';
const metadata = run => [run.reason && reasons[run.reason], run.httpStatus && 'HTTP ' + run.httpStatus].filter(Boolean).join(' · ');

function el(tag, style, ...children) {
  const node = document.createElement(tag);
  if (style) node.className = style;
  node.append(...children.filter(child => child != null));
  return node;
}
function button(text, action, style = '') {
  const node = el('button', style, text);
  node.type = 'button';
  node.onclick = action;
  return node;
}
function select(title, choices, current, change) {
  const node = el('select', '');
  node.setAttribute('aria-label', title);
  for (const [value, label] of Object.entries(choices)) node.add(new Option(label, value));
  node.value = current;
  node.onchange = () => change(node.value);
  return el('label', 'cd-select', node);
}
function timeline(run) {
  const list = el('ol', 'cd-steps');
  const longest = Math.max(1, ...run.steps.map(s => s.durationMs || 0));
  for (const [i, step] of run.steps.entries()) {
    const row = el('li', 'cd-' + step.status,
      el('div', 'cd-line', el('span', 'cd-index', String(i+1).padStart(2, '0')),
        el('strong', '', steps[step.name]), el('small', '', duration(step.durationMs)),
        el('span', 'cd-state', statuses[step.status])));
    if (step.durationMs != null) {
      const fill = el('span', '');
      fill.style.width = step.durationMs / longest * 100 + '%';
      row.append(el('div', 'cd-track', fill));
    }
    if (metadata(step)) row.append(el('p', 'cd-indent', metadata(step)));
    list.append(row);
  }
  return list;
}

function diagnostic(run) {
  const json = JSON.stringify(report(run), null, 2);
  const note = el('div', 'cd-note');
  note.setAttribute('role', 'status');
  const copy = button('复制诊断', async () => {
    try {
      await navigator.clipboard.writeText(json);
      note.textContent = '已复制脱敏诊断。';
    } catch {
      const area = el('textarea', '');
      area.readOnly = true;
      area.value = json;
      area.setAttribute('aria-label', '脱敏诊断');
      note.replaceChildren('无法直接复制，请手动复制下方内容。', area);
      area.focus();
      area.select();
    }
  });
  const save = button('导出 JSON', () => {
    const link = el('a', '');
    link.href = URL.createObjectURL(new Blob([json], {type:'application/json'}));
    link.download = 'chat-diagnostic.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });
  return el('div', 'cd-export', el('p', '', '只含本次运行的状态、步骤、耗时和用量，不含聊天正文或请求编号。'),
    el('div', 'cd-actions', copy, save), note);
}

// Each mount is independent. Reuse the same store in a message, the recent
// failures drawer and settings. All three update from a single receipt.
export function mountDiagnostics(root, store, {page = 'recent', key, onLocate} = {}) {
  if (!['notice', 'recent', 'records'].includes(page)) throw new TypeError('未知的诊断视图。');
  const panel = el('div', 'chat-diag cd-page-' + page);
  root.replaceChildren(panel);
  const state = {section: null, selected: null, scope: 'daily', filter: 'all', help: null, confirm: null};
  let disposed = false;
  let previousTop = 0;
  let queryError = null;
  const busy = new Set();

  function open(run) {
    previousTop = panel.scrollTop;
    state.selected = run.key;
    queryError = null;
    render();
    panel.scrollTop = 0;
    panel.querySelector('.cd-back')?.focus({preventScroll:true});
  }
  function back() {
    const last = state.selected;
    state.selected = null;
    queryError = null;
    render();
    panel.scrollTop = previousTop;
    [...panel.querySelectorAll('.cd-row')].find(node => node.runKey === last)?.focus({preventScroll:true});
  }
  function notice(run, full) {
    const canQuery = store.canQuery(run.key);
    const {title, message} = guidance(run, canQuery);
    const actionsBar = el('div', 'cd-actions');
    if (canQuery) {
      const query = button(busy.has(run.key) ? '查询中…' : '查询结果', async () => {
        if (busy.has(run.key)) return;
        queryError = null;
        busy.add(run.key);
        render();
        try { await store.query(run.key); }
        catch { queryError = run.key; }
        finally { busy.delete(run.key); render(); }
      });
      query.disabled = busy.has(run.key);
      actionsBar.append(query);
    }
    if (!full) actionsBar.append(button('查看详情', () => open(run)));
    if (full && typeof onLocate === 'function') {
      actionsBar.append(button('定位原记录', () => onLocate({
        windowTag: run.windowTag, requestId: run.requestId, action: run.action
      })));
    }
    if (full && showAlert(run)) {
      actionsBar.append(button('标记已看', () => store.markSeen(run.key)));
    }
    const box = el('div', 'cd-notice cd-' + run.status, el('strong', '', title), el('p', '', message));
    box.setAttribute('role', 'status');
    if (actionsBar.childElementCount) box.append(actionsBar);
    if (queryError === run.key && canQuery) box.append(el('p', 'cd-error', '这次没能查到新回执。原记录仍在，没有重发。'));
    return box;
  }
  function detail(run) {
    return el('div', 'cd-details',
      el('div', 'cd-line cd-fixed', button('‹ 返回', back, 'cd-back'), el('h3', '', actions[run.action]),
        el('small', '', date.format(run.at))),
      notice(run, true),
      el('div', 'cd-line cd-heading', el('h3', '', '执行过程'), el('small', '', duration(run.durationMs))),
      metadata(run) ? el('p', '', metadata(run)) : null,
      run.steps.length ? timeline(run) : el('p', '', '这次没有步骤记录。'),
      diagnostic(run));
  }
  function entries(rows, history) {
    const list = el('ol', 'cd-list');
    for (const run of rows) {
      const text = history ? guidance(run).title : actions[run.action];
      const failed = run.steps.findLast(s => isIssue(s.status));
      const hint = history ? actions[run.action] :
        [failed && steps[failed.name], duration(run.durationMs)].filter(Boolean).join(' · ');
      const toolDone = guidance(run).decision === 'follow_up';
      const status = el('span', 'cd-state', toolDone ? '回复未完成' : statuses[run.status]);
      const row = button(el('span', 'cd-name', el('strong', '', text),
        el('small', '', date.format(run.at) + ' · ' + hint)), () => open(run), 'cd-row cd-' + run.status);
      row.runKey = run.key;
      if (history && showAlert(run)) {
        const dot = el('span', 'cd-dot');
        dot.setAttribute('aria-label', '未读');
        row.prepend(dot);
      }
      if (history && !isComplete(run.status) && run.seen) status.append(el('small', '', '已看'));
      row.append(status, el('span', 'cd-arrow'));
      list.append(el('li', '', row));
    }
    return rows.length ? list : el('p', 'cd-empty', history ? '暂无故障记录。' : '没有符合条件的运行。');
  }
  function runs() {
    const filter = select('执行状态', {all:'全部结果', issues:'含失败或中断', recovered:'已恢复'},
      state.filter, value => { state.filter = value; render(); });
    const scope = select('运行范围', {daily:'日常记录', all:'全部记录', send:'发送消息',
      sync:'更新记录', summary:'整理摘要', task:'后台任务', voice:'语音'},
      state.scope, value => { state.scope = value; render(); });
    const rows = store.list().filter(run => {
      if (state.scope === 'daily' && run.action === 'sync' && isComplete(run.status) && !hadIssue(run)) return false;
      if (!['daily','all'].includes(state.scope) && run.action !== state.scope) return false;
      return state.filter === 'all' || (state.filter === 'issues' ? hadIssue(run) : run.status === 'recovered');
    });
    return el('div', '', el('div', 'cd-actions', scope, filter), entries(rows, false));
  }
  function cache() {
    const groups = cacheTotals(store.list());
    const list = el('ol', 'cd-list');
    for (const g of groups) {
      const ttl = {'5m':'5 分钟', '1h':'1 小时', unknown:'时长未知'}[g.ttl];
      list.append(el('li', 'cd-sample',
        el('strong', '', actions[g.action] + ' · ' + ttl),
        el('p', '', `${g.calls} 次调用 · 命中 ${g.hit} · 未命中 ${g.miss} · 未知 ${g.unknown}`),
        el('p', '', '已报告的读取量 ' + (g.calls === g.unknown ? '未知' : number(g.read)) +
          ' · 写入量 ' + (g.writeSamples ? number(g.write) : '未知'))));
    }
    return groups.length ? list : el('p', 'cd-empty', '暂无缓存样本。');
  }
  function storage() {
    const info = {memory:'仅保存在这次打开的页面内。', local:'保存在此设备上。', error:'设备存储读写失败，请勿依赖本地副本。'};
    const block = el('div', 'cd-storage', el('p', '', info[store.storageState] + '最多保留 ' + store.limit + ' 次运行。'));
    const all = state.confirm === 'all';
    if (state.confirm) {
      block.append(el('p', '', all ? '清除组件中的全部运行、缓存统计和故障记录？' : '清空故障列表？运行步骤和缓存统计会保留。'),
        el('div', 'cd-actions', button('取消', () => { state.confirm = null; render(); }),
          button('确认清除', () => { state.confirm = null; if (all) store.clear(); else store.clearHistory(); }, 'cd-error')));
    } else {
      block.append(el('div', 'cd-actions',
        button('清空故障列表', () => { state.confirm = 'history'; render(); }),
        button('清除全部记录', () => { state.confirm = 'all'; render(); }, 'cd-error')));
    }
    return block;
  }
  function section(id) {
    const [title, hint] = labels[id];
    const expanded = id === state.section;
    const label = button(title, () => {
      state.section = expanded ? null : id;
      state.help = null;
      state.confirm = null;
      render();
    }, 'cd-toggle');
    label.setAttribute('aria-expanded', String(expanded));
    label.prepend(el('span', 'cd-arrow'));
    const heading = el('div', 'cd-line cd-fixed', label);
    const section = el('section', 'cd-section', heading);
    if (expanded) {
      const help = button('?', () => { state.help = state.help ? null : id; render(); }, 'cd-help');
      help.setAttribute('aria-label', title + '说明');
      help.setAttribute('aria-expanded', String(Boolean(state.help)));
      heading.append(help);
      if (state.help) section.append(el('p', 'cd-hint', hint));
      section.append(({runs, history: () => entries(store.history(), true), cache, storage})[id]());
    }
    return section;
  }
  function render() {
    if (disposed) return;
    const offset = panel.scrollTop;
    const focused = panel.contains(document.activeElement) ? document.activeElement : null;
    const focusLabel = focused?.getAttribute('aria-label') || focused?.textContent;
    const selected = store.get(state.selected);
    if (selected && !(selected.cleared && (page === 'recent' || state.section === 'history'))) {
      panel.replaceChildren(detail(selected));
    } else {
      state.selected = null;
      if (page === 'records') panel.replaceChildren(...Object.keys(labels).map(section));
      if (page === 'recent') panel.replaceChildren(entries(store.history(), true));
      if (page === 'notice') {
        const run = store.get(key);
        panel.replaceChildren(...(run && !run.cleared ? [notice(run, false)] : []));
      }
    }
    panel.scrollTop = offset;
    if (focusLabel) [...panel.querySelectorAll('button,select')].find(node =>
      (node.getAttribute('aria-label') || node.textContent) === focusLabel)?.focus({preventScroll:true});
  }
  const unsubscribe = store.subscribe(render);
  render();
  return () => { disposed = true; unsubscribe(); panel.remove(); };
}
