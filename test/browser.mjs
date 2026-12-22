// Optional smoke test. Use an existing Playwright install and its Chromium.
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const {chromium} = createRequire(import.meta.url)(process.env.DIAGNOSTICS_PLAYWRIGHT || 'playwright');
const dir = mkdtempSync(join(tmpdir(),'chat-diagnostics-'));
const file = join(dir,'demo.html');
const shots = process.env.DIAGNOSTICS_SHOTS;
let browser;
try {
  execFileSync(process.execPath, [fileURLToPath(new URL('../preview.mjs', import.meta.url)), file]);
  browser = await chromium.launch({headless:true, args:['--disable-background-networking']});
  const context = await browser.newContext({locale:'zh-CN', offline:true});
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message.slice(0,120)));
  page.on('request', req => { if (/^https?:/.test(req.url())) errors.push('network'); });
  page.setDefaultTimeout(3500);
  const press = name => page.getByRole('button',{name,exact:true}).click();
  const preview = async (width, name) => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll('.chat-diag')].every(node => node.scrollWidth <= node.clientWidth + 1)), name);
    if (shots) await page.screenshot({path:join(shots, width + '-' + name + '.png')});
  };
  for (const width of [390, 320, 1024]) {
    await page.setViewportSize({width, height: 790});
    await page.goto(pathToFileURL(file).href);
    if (errors.length) throw new Error(errors[0]);
    const choose = i => width > 730 ? page.locator('#cases button').nth(i).click()
      : page.getByLabel('模拟场景').selectOption(String(i));
    const text = () => page.locator('#mount').innerText();
    const rows = page.locator('.cd-row');
    await page.locator('.cd-notice').waitFor();
    await preview(width, 'start');
    await press('查询结果');
    await page.getByText('已经恢复', {exact:true}).waitFor();
    assert.match(await text(), /提醒已创建/);
    await press('最近故障');
    assert.equal(await rows.count(), 8);
    assert.match(await rows.first().innerText(), /已恢复/);
    await rows.nth(1).click();
    await press('标记已看');
    await press('‹ 返回');
    assert.match(await rows.nth(1).innerText(), /已看/);
    await press('运行记录');
    assert.equal(await page.locator('.cd-toggle[aria-expanded=true]').count(), 0);
    await press('历史故障记录');
    assert.match(await rows.nth(1).innerText(), /已看/);
    await press('最近运行');
    await page.getByLabel('执行状态').selectOption('recovered');
    assert.equal(await rows.count(), 2);
    await page.getByLabel('执行状态').selectOption('issues');
    await preview(width, 'list');
    await rows.nth(3).click();
    assert.match(await text(), /提醒已创建/);
    assert.match(await text(), /HTTP 409/);
    await preview(width, 'detail');
    const download = page.waitForEvent('download');
    await press('导出 JSON');
    const exported = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
    assert.equal(exported.effect, 'reminder');
    assert.doesNotMatch(JSON.stringify(exported), /sample-|demo|图书馆/);
    await press('‹ 返回');
    assert.equal(await page.getByLabel('执行状态').inputValue(), 'issues');
    await press('最近运行');
    await press('缓存长期观察');
    await press('缓存长期观察说明');
    assert.match(await text(), /命中 1 · 未命中 1 · 未知 1/);
    await press('保存与清理');
    await press('清空故障列表');
    await press('取消');
    await press('清空故障列表');
    await press('确认清除');
    await press('历史故障记录');
    assert.equal(await rows.count(), 0);
    await press('最近运行');
    assert.equal(await rows.count(), 8);
    await press('保存与清理');
    await press('清除全部记录');
    await press('确认清除');
    await press('消息提示');
    assert.equal(await page.locator('#empty').isVisible(), true);
    await press('还原示例');
    await choose(2);
    assert.match(await text(), /重新发一遍/);
    await choose(3);
    assert.doesNotMatch(await text(), /重新发一遍/);
    await choose(4);
    assert.match(await text(), /可以接着聊/);
    await choose(5);
    await press('查询结果');
    await page.getByText('仍在处理', {exact:true}).waitFor();
    await choose(6);
    assert.match(await text(), /刷新/);
    await choose(8);
    assert.match(await text(), /已完成/);
    assert.deepEqual(errors, []);
    console.log('offline browser OK', width);
  }
} finally {
  await browser?.close();
  rmSync(dir,{recursive:true,force:true});
}
