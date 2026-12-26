import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import JSZip from 'jszip';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'http://127.0.0.1:4188/';
const RESULTS = path.join(ROOT, 'test-results');
fs.mkdirSync(RESULTS, { recursive: true });

const chromeCandidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium'
].filter(Boolean);
const executablePath = chromeCandidates.find((candidate) => fs.existsSync(candidate));
if (!executablePath) throw new Error('找不到 Chrome 或 Edge；可用 CHROME_PATH 指定。');

const ready = async () => {
  try { return (await fetch(BASE)).ok; } catch { return false; }
};
if (await ready()) {
  throw new Error('端到端测试专用端口 4188 已被占用，请先关闭占用它的进程。');
}
let previewProcess = spawn(
  process.execPath,
  [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'preview', '--host', '127.0.0.1', '--port', '4188', '--strictPort'],
  { cwd: ROOT, stdio: 'ignore' }
);
for (let attempt = 0; attempt < 50 && !(await ready()); attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 200));
}
if (!(await ready())) throw new Error('预览服务器没有启动。');

const browser = await chromium.launch({ executablePath, headless: true });
const errors = [];
const passed = [];
function pass(message) {
  passed.push(message);
  console.log(`  ✓ ${message}`);
}
function watch(page, name) {
  page.on('pageerror', (error) => errors.push(`${name} PAGEERROR: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${name} CONSOLE: ${message.text()}`);
  });
  page.on('dialog', (dialog) => { void dialog.accept(); });
}
async function openPage(context, name, hash = '') {
  const page = await context.newPage();
  watch(page, name);
  await page.goto(`${BASE}${hash}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.notes-layout, .editor-view, .settings-view, .anniversary-view', { timeout: 10_000 });
  return page;
}
async function noOverflow(page, label) {
  const size = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth
  }));
  assert.ok(size.scroll <= size.client, `${label} 横向溢出：${JSON.stringify(size)}`);
}
async function toast(page, text) {
  await page.locator('.toast').filter({ hasText: text }).last().waitFor({ state: 'visible', timeout: 8_000 });
}
function card(page, text) {
  return page.locator('.note-card').filter({ hasText: text });
}
async function openNote(page, text) {
  await card(page, text).getByRole('button', { name: '编辑这条笔记', exact: true }).click();
  await page.waitForSelector('.editor-view');
}
async function saveEditor(page) {
  await page.locator('.save-button').click();
  await page.waitForSelector('.notes-layout', { timeout: 8_000 });
  await page.waitForSelector('.note-card');
}
async function go(page, hash, expected) {
  await page.evaluate((nextHash) => { window.location.hash = nextHash; }, hash);
  await page.waitForSelector(expected, { timeout: 8_000 });
}
function checkbox(page, label) {
  return page.locator('.toggle-row').filter({ hasText: label }).locator('input[type=checkbox]');
}

const tinyPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);
const desktopOptions = {
  viewport: { width: 1280, height: 900 },
  locale: 'zh-CN',
  timezoneId: 'Asia/Hong_Kong',
  acceptDownloads: true
};

try {
  console.log('\n[1] 安装资源与首次打开');
  const manifestResponse = await fetch(`${BASE}manifest.webmanifest`);
  assert.equal(manifestResponse.status, 200);
  const manifest = await manifestResponse.json();
  assert.equal(manifest.name, 'Journey');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.theme_color, '#2b5c89');
  assert.equal(manifest.background_color, '#f0f3f5');
  assert.ok(manifest.icons.some((icon) => icon.sizes === '192x192'));
  assert.ok(manifest.icons.some((icon) => icon.purpose === 'maskable'));
  for (const file of ['app.js', 'styles.css', 'service-worker.js', 'favicon.svg']) {
    assert.equal((await fetch(`${BASE}${file}`)).status, 200, `${file} 应存在`);
  }
  pass('清单、192/512/遮罩图标与固定文件名资源就绪');

  const context = await browser.newContext(desktopOptions);
  const page = await openPage(context, 'desktop');
  assert.match(await page.title(), /Journey/);
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--blue').trim()), '#2b5c89');
  assert.equal(await page.locator('.sidebar-new').evaluate((element) => getComputedStyle(element).backgroundColor), 'rgb(43, 92, 137)');
  assert.equal(await page.locator('.note-card').count(), 1);
  assert.match(await page.locator('.note-card').innerText(), /欢迎使用 Journey/);
  pass('首次打开只生成一条欢迎笔记');

  console.log('\n[2] 新建、标签建议、编辑与批注');
  await page.locator('.sidebar-new').click();
  await page.locator('.editor-textarea').fill('网页端端到端验证 #指');
  await page.waitForSelector('.tag-suggestions button');
  assert.match(await page.locator('.tag-suggestions').innerText(), /#指南/);
  assert.match(await page.locator('.suggestion-meta').innerText(), /标签建议/);
  assert.equal(await page.locator('.suggestion-hint').count(), 0);
  assert.equal(await page.locator('.suggestion-options button.is-active').count(), 1);
  const suggestionStart = await page.evaluate(() => {
    const ta = document.querySelector('.editor-textarea');
    const mirror = document.querySelector('.editor-mirror');
    const edge = ta.getBoundingClientRect();
    const popup = document.querySelector('.tag-suggestions').getBoundingClientRect();
    return {
      selection: getComputedStyle(ta, '::selection').backgroundColor,
      mirror: getComputedStyle(mirror).color,
      popupLeft: popup.left,
      insideEditor: popup.left >= edge.left && popup.right <= edge.right && popup.top >= edge.top && popup.bottom <= edge.bottom
    };
  });
  const selectionParts = suggestionStart.selection.match(/[\d.]+/g)?.map(Number) ?? [];
  assert.ok(selectionParts.length === 4 && selectionParts[3] > 0 && selectionParts[3] < 1, '选区应是半透明，能看到镜像文字');
  assert.notEqual(suggestionStart.mirror, 'rgba(0, 0, 0, 0)');
  assert.equal(suggestionStart.insideEditor, true);
  await page.locator('.editor-textarea').pressSequentially('南');
  await page.waitForFunction(
    (previousLeft) => (document.querySelector('.tag-suggestions')?.getBoundingClientRect().left ?? 0) > previousLeft + 2,
    suggestionStart.popupLeft
  );
  assert.match(await page.locator('.editor-textarea').inputValue(), /#指南$/);
  await page.locator('.editor-textarea').press('Enter');
  assert.match(await page.locator('.editor-textarea').inputValue(), /#指南 $/);
  await page.locator('.editor-textarea').fill('网页端端到端验证 #指南 #待整理');
  assert.equal(await page.locator('.editor-tag-chip').count(), 2);
  assert.match(await page.locator('.editor-tag-row').innerText(), /#指南/);
  await page.getByRole('button', { name: '移除标签 待整理' }).click();
  assert.equal(await page.locator('.editor-textarea').inputValue(), '网页端端到端验证 #指南');
  assert.equal(await page.locator('.editor-tag-chip').count(), 1);
  await page.locator('.editor-textarea').fill('网页端端到端验证 #指南 #待整理');
  assert.equal(await page.locator('.editor-tag-chip').count(), 2);
  await page.waitForTimeout(450);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.editor-textarea');
  assert.equal(await page.locator('.editor-textarea').inputValue(), '网页端端到端验证 #指南 #待整理');
  pass('# 建议可用，未保存的新笔记刷新后恢复');
  await page.locator('.save-button').click();
  await page.waitForSelector('.note-card');
  assert.equal(await page.locator('.note-card').count(), 2);
  assert.equal(await page.locator('.sidebar-new').innerText(), '写一条笔记');
  pass('保存后草稿清空，笔记立即进入列表');
  const directCard = card(page, '网页端端到端验证');
  assert.equal(await directCard.locator('.note-menu').count(), 0);
  for (const name of ['编辑这条笔记', '删除这条笔记']) {
    assert.equal(await directCard.getByRole('button', { name, exact: true }).isVisible(), true, `${name} 应直接可见`);
  }
  assert.equal(await directCard.getByRole('button', { name: /批注/ }).count(), 0);
  assert.equal(await directCard.locator('.comment-thread').isVisible(), true);
  assert.match(await directCard.locator('.comment-toggle').innerText(), /评论\s*0/);
  assert.equal(await directCard.locator('.comment-toggle').getAttribute('aria-expanded'), 'false');
  assert.equal(await directCard.getByLabel('写评论').count(), 0);
  const directMeta = await directCard.locator('.note-meta').innerText();
  assert.match(directMeta, /字数 \d+/);
  assert.match(directMeta, /创建 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  assert.match(directMeta, /最后编辑 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  await directCard.locator('.note-body').click();
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.editor-view').count(), 0);
  assert.equal(await page.locator('.notes-layout').count(), 1);
  pass('点击正文只阅读，不进入编辑；卡片只留编辑和删除，评论区默认折叠');

  await openNote(page, '网页端端到端验证');
  await page.locator('.editor-textarea').fill('网页端端到端验证，已经修改 #指南 #待整理');
  await page.locator('.save-button').click();
  await page.waitForSelector('.notes-layout');
  assert.match(await card(page, '网页端端到端验证').innerText(), /已经修改/);
  const commentCard = card(page, '网页端端到端验证');
  await commentCard.locator('.comment-thread').waitFor();
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.equal(await commentCard.locator('.comment-avatar, .comment-badge, .comment-like').count(), 0);
  await commentCard.locator('.comment-toggle').click();
  await commentCard.getByLabel('写评论').waitFor();
  assert.equal(await commentCard.locator('.comment-toggle').getAttribute('aria-expanded'), 'true');
  await commentCard.getByLabel('写评论').fill('第一条评论');
  await commentCard.getByRole('button', { name: '发送' }).click();
  await toast(page, '评论已发布');
  assert.equal(await commentCard.locator('.comment-byline .comment-icon-action').count(), 2);
  assert.equal(await commentCard.locator('.comment-actions').count(), 0);
  await commentCard.getByRole('button', { name: '编辑这条评论' }).click();
  await commentCard.getByLabel('编辑评论').fill('修改后的评论');
  await commentCard.locator('.comment-save').click();
  await toast(page, '评论已更新');
  await commentCard.getByLabel('写评论').fill('第二条评论');
  await commentCard.getByLabel('写评论').press('Enter');
  await toast(page, '评论已发布');
  assert.equal(await commentCard.locator('.comment-item').count(), 2);
  assert.equal(await commentCard.getByRole('button', { name: '点赞' }).count(), 0);
  assert.equal(await commentCard.getByRole('button', { name: '回复这条评论' }).count(), 0);
  await commentCard.locator('.comment-item').filter({ hasText: '第二条评论' }).getByRole('button', { name: '删除这条评论' }).click();
  await toast(page, '评论已删除');
  await page.waitForFunction(() => document.querySelectorAll('.comment-item').length === 1);
  assert.match(await commentCard.locator('.comment-item').innerText(), /修改后的评论/);
  await commentCard.locator('.comment-toggle').click();
  assert.equal(await commentCard.locator('.comment-toggle').getAttribute('aria-expanded'), 'false');
  assert.equal(await commentCard.locator('.comment-item').count(), 0);
  assert.equal(await commentCard.getByLabel('写评论').count(), 0);
  assert.match(await commentCard.locator('.comment-toggle').innerText(), /评论\s*1/);
  await commentCard.locator('.comment-toggle').click();
  assert.equal(await commentCard.locator('.comment-item').count(), 1);
  assert.match(await commentCard.locator('.comment-item').innerText(), /修改后的评论/);
  pass('评论区默认折叠，可独立展开／收起；单作者评论只保留内容、时间、编辑和删除');

  console.log('\n[3] 图片、草稿与筛选');
  await page.locator('.sidebar-new').click();
  await page.locator('.editor-textarea').fill('带一张图片 #影像');
  await page.locator('.editor-view input[type=file]').setInputFiles({
    name: 'tiny.png', mimeType: 'image/png', buffer: tinyPng
  });
  await page.waitForSelector('.editor-thumb img');
  await page.locator('.save-button').click();
  await page.waitForSelector('.notes-layout');
  const imageCard = card(page, '带一张图片');
  await imageCard.locator('.note-thumb img').waitFor();
  await imageCard.locator('.note-thumb').first().click();
  await page.waitForSelector('.lightbox-dialog[open]');
  assert.equal(await page.locator('.lightbox-image-wrap img').count(), 1);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.lightbox-dialog')?.hasAttribute('open'));
  pass('新上传图片被压缩保存，可在卡片和全屏预览中打开');

  await page.locator('.sidebar-new').click();
  await page.locator('.editor-textarea').fill('未完成的草稿 #草稿');
  await page.waitForTimeout(500);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.editor-textarea');
  assert.equal(await page.locator('.editor-textarea').inputValue(), '未完成的草稿 #草稿');
  await page.locator('.save-button').click();
  await page.waitForSelector('.notes-layout');
  assert.equal(await page.locator('.note-card').count(), 4);
  pass('带标签草稿独立保存，另存为笔记后才清空');

  await page.getByLabel('搜索笔记').fill('端到端验证');
  await page.waitForFunction(() => document.querySelectorAll('.note-card').length === 1);
  assert.match(await page.locator('.note-card').innerText(), /已经修改/);
  await page.getByRole('button', { name: '清空搜索' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.note-card').length === 4);
  await card(page, '网页端端到端验证').getByRole('button', { name: '#待整理' }).click();
  await page.waitForFunction(() => decodeURIComponent(location.hash).includes('tag=待整理'));
  assert.equal(await page.locator('.note-card').count(), 1);
  await page.getByRole('button', { name: '清除标签筛选' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.note-card').length === 4);
  pass('搜索和标签筛选组合清除正确');

  await page.getByLabel('笔记排序').selectOption('updated-asc');
  await page.waitForFunction(() => location.hash.includes('sort=updated-asc'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.note-card');
  assert.equal(await page.getByLabel('笔记排序').inputValue(), 'updated-asc');
  await page.getByLabel('笔记排序').selectOption('created-desc');
  pass('排序写入地址，刷新后保持');

  await page.getByRole('button', { name: '日期', exact: true }).click();
  await page.locator('.date-dialog').getByRole('button', { name: '昨天' }).click();
  await page.locator('.date-dialog').getByRole('button', { name: '应用' }).click();
  await page.waitForSelector('.empty-state');
  assert.match(await page.locator('.empty-state').innerText(), /没有符合条件的笔记/);
  await page.getByRole('button', { name: '清除日期筛选' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.note-card').length === 4);
  pass('日期草稿只在应用后生效，清除日期不影响其他条件');

  console.log('\n[4] 标签管理');
  await page.locator('.sidebar-tags').getByRole('button', { name: '管理标签' }).click();
  await page.getByRole('button', { name: '重命名 待整理' }).click();
  await page.getByLabel('新标签名').fill('已整理');
  await page.getByRole('button', { name: '保存标签名' }).click();
  await toast(page, '标签已重命名');
  assert.match(await card(page, '网页端端到端验证').innerText(), /#已整理/);
  await page.locator('.tag-manager-dialog .dialog-head button').click();
  await page.locator('.sidebar-tag-item').filter({ hasText: '已整理' }).click();
  await page.waitForFunction(() => decodeURIComponent(location.hash).includes('tag=已整理'));
  assert.equal(await page.locator('.sidebar-tag-item').filter({ hasText: '已整理' }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.note-card').count(), 1);
  await page.locator('.sidebar-tags').getByRole('button', { name: '管理标签' }).click();
  const orderedBefore = await page.locator('.tag-manager-list .tag-name').allInnerTexts();
  const beforeIndex = orderedBefore.indexOf('#已整理');
  assert.ok(beforeIndex > 0);
  await page.getByRole('button', { name: '上移 已整理' }).click();
  await page.locator('.tag-manager-dialog .dialog-head button').click();
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.note-card');
  assert.equal(await page.locator('.sidebar-tag-item').filter({ hasText: '已整理' }).getAttribute('aria-pressed'), 'true');
  await page.locator('.sidebar-tags').getByRole('button', { name: '管理标签' }).click();
  const orderedAfter = await page.locator('.tag-manager-list .tag-name').allInnerTexts();
  assert.equal(orderedAfter.indexOf('#已整理'), beforeIndex - 1);
  await page.getByRole('button', { name: '删除 已整理' }).click();
  await page.getByRole('button', { name: '只移除标签' }).click();
  await toast(page, '标签已从笔记中移除');
  await page.locator('.tag-manager-dialog .dialog-head button').click();
  assert.equal(await page.locator('.note-card').count(), 4);
  assert.equal(await card(page, '网页端端到端验证').getByRole('button', { name: '#已整理' }).count(), 0);
  pass('侧栏标签可筛选并高亮，重命名、排序跨刷新保留，删除可只移标签');

  console.log('\n[5] 显示设置、开发者时间与往年今日');
  await page.locator('.side-nav').getByRole('button', { name: '设置' }).click();
  await page.waitForSelector('.settings-view');
  assert.equal(await page.getByText('Google Drive 同步', { exact: true }).isVisible(), true);
  assert.equal(await page.getByPlaceholder(/apps\.googleusercontent\.com/).count(), 1);
  await page.locator('.toggle-row').filter({ hasText: '显示评论区' }).click();
  assert.equal(await checkbox(page, '显示评论区').isChecked(), false);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.settings-view');
  assert.equal(await checkbox(page, '显示评论区').isChecked(), false);
  await page.locator('.side-nav').getByRole('button', { name: '笔记' }).click();
  await page.waitForSelector('.note-card');
  assert.equal(await card(page, '网页端端到端验证').locator('.comment-thread').count(), 0);
  pass('显示评论区开关持久保存，隐藏后评论数据仍在');

  await page.locator('.side-nav').getByRole('button', { name: '设置' }).click();
  await page.waitForSelector('.settings-view');
  await page.locator('.toggle-row').filter({ hasText: '开发者模式' }).click();
  await page.locator('.side-nav').getByRole('button', { name: '笔记' }).click();
  await page.waitForSelector('.note-card');
  await openNote(page, '网页端端到端验证');
  const local = await page.evaluate(() => {
    const now = new Date();
    const year = now.getFullYear() - 1;
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return { date: `${year}-${month}-${day}`, value: `${year}-${month}-${day}T09:30` };
  });
  const createdInput = page.locator('.created-row input[type=datetime-local]');
  assert.equal(await createdInput.count(), 1);
  await createdInput.fill(local.value);
  await page.locator('.save-button').click();
  await page.waitForSelector('.notes-layout');
  assert.match(await card(page, '网页端端到端验证').innerText(), new RegExp(`${local.date} 09:30`));
  await page.locator('.side-nav').getByRole('button', { name: '往年今日' }).click();
  await page.waitForSelector('.anniversary-view');
  await page.waitForSelector('.year-group');
  assert.match(await page.locator('.anniversary-view').innerText(), new RegExp(`${local.date.slice(0, 4)}年`));
  assert.ok(await card(page, '网页端端到端验证').count());
  pass('开发者模式可改墙钟创建时间，日期筛选与往年今日随之更新');

  await page.locator('.side-nav').getByRole('button', { name: '设置' }).click();
  await page.waitForSelector('.settings-view');
  await page.locator('.toggle-row').filter({ hasText: '开发者模式' }).click();
  await page.locator('.side-nav').getByRole('button', { name: '笔记' }).click();
  await page.waitForSelector('.note-card');
  await openNote(page, '网页端端到端验证');
  assert.equal(await page.locator('.created-row input[type=datetime-local]').count(), 0);
  await page.locator('.editor-bar .icon-button').click();
  await page.waitForSelector('.notes-layout');
  await page.locator('.side-nav').getByRole('button', { name: '设置' }).click();
  await page.waitForSelector('.settings-view');
  await page.locator('.toggle-row').filter({ hasText: '显示评论区' }).click();
  assert.equal(await checkbox(page, '显示评论区').isChecked(), true);
  pass('关闭开发者模式后创建时间只读，设置可恢复');

  console.log('\n[6] 完整备份、清除与恢复');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '创建备份' }).click();
  const download = await downloadPromise;
  const exportedPath = path.join(RESULTS, 'journey-e2e-export.zip');
  await download.saveAs(exportedPath);
  assert.match(download.suggestedFilename(), /^journey_backup_\d{8}_\d{6}\.zip$/);
  await toast(page, '备份已生成');
  const exportedZip = await JSZip.loadAsync(fs.readFileSync(exportedPath));
  const backupJson = JSON.parse(await exportedZip.file('backup.json').async('string'));
  assert.equal(backupJson.version, '2.0');
  assert.equal(backupJson.notes.length, 4);
  const migrated = backupJson.notes.find((note) => note.content.includes('网页端端到端验证'));
  assert.ok(migrated);
  assert.equal(migrated.createdAt.slice(0, 16), local.value);
  assert.ok(migrated.images.length === 0);
  const imageBackup = backupJson.notes.find((note) => note.content.includes('带一张图片'));
  assert.equal(imageBackup.images.length, 1);
  assert.match(imageBackup.images[0].backupPath, /^images\//);
  assert.ok(exportedZip.file(imageBackup.images[0].backupPath));
  assert.ok(exportedZip.file('notes.json'));
  assert.ok(exportedZip.file('settings.json'));
  pass('导出的 ZIP 含 Android 文件结构、本地创建时间和图片');

  await page.getByRole('button', { name: '清除…' }).click();
  await page.locator('.delete-confirm input').fill('DELETE');
  await page.getByRole('button', { name: '永久清除' }).click();
  await toast(page, '本机数据已清除');
  await page.locator('.side-nav').getByRole('button', { name: '笔记' }).click();
  await page.waitForSelector('.empty-state');
  assert.match(await page.locator('.empty-state').innerText(), /本子里还是空的/);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.empty-state');
  assert.equal(await page.locator('.note-card').count(), 0);
  pass('清除需输入 DELETE，清空后刷新不重新生成欢迎笔记');

  await page.locator('.side-nav').getByRole('button', { name: '设置' }).click();
  await page.waitForSelector('.settings-view');
  await page.getByLabel('选择 Journey 备份').setInputFiles(exportedPath);
  await page.waitForSelector('dialog[open] .backup-preview');
  const previewText = await page.locator('dialog[open] .backup-preview').innerText();
  assert.match(previewText, /4 条/);
  assert.match(previewText, /1 张/);
  await page.getByRole('button', { name: '替换并恢复' }).click();
  await toast(page, '恢复成功，共 4 条笔记');
  await page.locator('.side-nav').getByRole('button', { name: '笔记' }).click();
  await page.waitForSelector('.note-card');
  assert.equal(await page.locator('.note-card').count(), 4);
  assert.match(await card(page, '网页端端到端验证').innerText(), new RegExp(local.date));
  const restoredCommentCard = card(page, '网页端端到端验证');
  assert.match(await restoredCommentCard.locator('.comment-toggle').innerText(), /评论\s*1/);
  await restoredCommentCard.locator('.comment-toggle').click();
  assert.match(await restoredCommentCard.locator('.comment-item').innerText(), /修改后的评论/);
  await card(page, '带一张图片').locator('.note-thumb img').waitFor();
  pass('备份先预览再事务替换，恢复文字、时间、批注与图片');

  console.log('\n[7] 离线、写入与多标签页');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.note-card');
  assert.equal(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), true);
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.note-card');
  assert.equal(await page.locator('.note-card').count(), 4);
  await page.locator('.sidebar-new').click();
  await page.locator('.editor-textarea').fill('离线也能写下这一条 #离线');
  await page.locator('.save-button').click();
  await page.waitForSelector('.notes-layout');
  assert.equal(await page.locator('.note-card').count(), 5);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.note-card');
  assert.equal(await page.locator('.note-card').count(), 5);
  await context.setOffline(false);
  pass('Service Worker 下断网刷新仍可打开、写入并在再次重开后保留');

  await page.setViewportSize({ width: 1736, height: 966 });
  await page.waitForTimeout(150);
  const wide = await page.evaluate(() => {
    const notes = document.querySelector('.notes-main').getBoundingClientRect();
    const list = getComputedStyle(document.querySelector('.notes-main .notes-list'));
    return {
      listDisplay: list.display,
      notesWidth: notes.width,
      sidebarDisplay: getComputedStyle(document.querySelector('.sidebar')).display,
      sidebarTagCount: document.querySelectorAll('.sidebar-tags .sidebar-tag-item').length,
      leftoverRail: Boolean(document.querySelector('.tag-rail')),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
    };
  });
  assert.notEqual(wide.sidebarDisplay, 'none');
  assert.ok(wide.sidebarTagCount > 0);
  assert.equal(wide.leftoverRail, false);
  assert.equal(wide.listDisplay, 'flex');
  assert.ok(wide.notesWidth <= 921);
  assert.ok(wide.overflow <= 0);
  await noOverflow(page, '宽屏笔记列表');
  pass('标签并入侧边栏，宽屏笔记区为居中的单列阅读流，无横向溢出');

  const other = await browser.newContext(desktopOptions);
  const firstTab = await openPage(other, 'tab-1');
  const secondTab = await openPage(other, 'tab-2');
  await firstTab.locator('.sidebar-new').click();
  await firstTab.locator('.editor-textarea').fill('从另一标签页同步过来的笔记 #同步');
  await firstTab.locator('.save-button').click();
  await firstTab.waitForSelector('.notes-layout');
  await card(secondTab, '从另一标签页同步过来的笔记').waitFor({ timeout: 8_000 });
  assert.equal(await secondTab.locator('.note-card').count(), 2);
  pass('另一个标签页保存后，无需刷新即收到记录');
  await other.close();
  await context.close();

  console.log('\n[8] 手机尺寸与布局');
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 }, locale: 'zh-CN', timezoneId: 'Asia/Hong_Kong', isMobile: true, hasTouch: true
  });
  const mobile = await openPage(mobileContext, 'mobile');
  await noOverflow(mobile, '手机笔记列表');
  assert.equal(await mobile.locator('.mobile-nav').isVisible(), true);
  assert.equal(await mobile.locator('.fab').count(), 0);
  await mobile.locator('.mobile-top').getByRole('button', { name: /新笔记/ }).click();
  await mobile.locator('.editor-textarea').fill('手机端的一条记录 #手机');
  await mobile.locator('.save-button').click();
  await mobile.waitForSelector('.notes-layout');
  await noOverflow(mobile, '手机笔记保存后');
  const mobileNote = card(mobile, '手机端的一条记录');
  await mobileNote.locator('.comment-thread').waitFor();
  await mobileNote.locator('.comment-toggle').click();
  await mobileNote.getByLabel('写评论').fill('手机上的评论');
  await mobileNote.getByLabel('写评论').press('Enter');
  await toast(mobile, '评论已发布');
  await noOverflow(mobile, '手机卡片内评论区');
  await mobile.locator('.mobile-tag-button').click();
  await mobile.waitForSelector('.mobile-tag-dialog[open]');
  await mobile.locator('.mobile-tag-dialog').getByRole('button', { name: /#手机/ }).click();
  await mobile.waitForFunction(() => document.querySelectorAll('.note-card').length === 1);
  await noOverflow(mobile, '手机按标签筛选');
  await mobile.screenshot({ path: path.join(RESULTS, 'mobile-notes.png'), fullPage: true });
  await mobile.locator('.mobile-nav').getByRole('button', { name: '往年今日' }).click();
  await mobile.waitForSelector('.anniversary-view');
  await noOverflow(mobile, '手机往年今日');
  pass('390×844 下列表、编辑、标签抽屉和往年今日无横向溢出');
  await mobileContext.close();

  assert.deepEqual(errors, [], `页面不应出现错误：\n${errors.join('\n')}`);
  console.log(`\n通过 ${passed.length} 组端到端检查。`);
} finally {
  await browser.close();
  if (previewProcess) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(previewProcess.pid), '/T', '/F'], { stdio: 'ignore' });
    else previewProcess.kill('SIGTERM');
    previewProcess = null;
  }
}
