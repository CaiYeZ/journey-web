import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import JSZip from 'jszip';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'http://127.0.0.1:4189/';
const OUT = path.join(ROOT, 'docs', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .filter(Boolean).find((candidate) => fs.existsSync(candidate));
if (!chrome) throw new Error('找不到 Chrome 或 Edge；可用 CHROME_PATH 指定。');

const pad = (value) => String(value).padStart(2, '0');
const now = new Date();
const dateAt = (year, month, day, hour, minute) =>
  `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:00.000`;
const year = now.getFullYear();
const month = now.getMonth() + 1;
const day = now.getDate();
const today = (hour, minute) => dateAt(year, month, day, hour, minute);

function note(id, rawContent, createdAt, tags, annotations = []) {
  return {
    id, content: rawContent.replace(/#[^\s#]+(?=\s|$)/g, '').replace(/ +/g, ' ').trim(),
    rawContent, tags, images: [], createdAt, updatedAt: null,
    annotations: annotations.map((content, index) => ({
      id: `${id}-a${index}`, content, createdAt, updatedAt: null
    }))
  };
}

const sample = [
  note('sample-1', '把日子写成可以回去看的地方\n\n今天没有发生什么大事。只是傍晚的光落在桌角，忽然觉得，能把这一刻写下来就已经很好。\n\n#日常 #记录', today(18, 40), ['日常', '记录'], ['明年再读到这句，希望你还记得今天窗外的光。']),
  note('sample-2', '周末散步，风里已经有冬天的味道。拐进小巷时看见一家旧书店，买回一本讲手作的旧书。 #日常 #散步', today(14, 5), ['日常', '散步']),
  note('sample-3', '年尾小结\n\n把今年想做的事重新写了一遍。不是计划表，只是提醒自己：慢一点，也是在向前。 #回顾', today(9, 20), ['回顾']),
  note('history-1', '去年的今天，我在整理一整年的照片。原来很多以为已经忘记的瞬间，都还在。 #回顾 #日常', dateAt(year - 1, month, day, 21, 10), ['回顾', '日常']),
  note('history-2', '两年前的今天，第一次把想法记进 Journey。那时还不知道，这个小本子会陪我这么久。 #Journey', dateAt(year - 2, month, day, 8, 45), ['Journey'])
];
sample[0].annotations.push({
  id: 'sample-1-a1',
  content: '也要记得把平凡的日子留给自己。',
  createdAt: today(19, 5),
  updatedAt: null
});
const draft = {
  version: '2.0', backupTime: `${year}-${pad(month)}-${pad(day)} 12:00:00`, notes: sample,
  settings: { draftContent: '', draftTags: [], draftImages: [], showAnnotations: true },
  webSettings: { schema: 1, showAnnotations: true, soundEnabled: true, tagOrder: ['日常', '记录', '回顾', 'Journey'], sort: 'created-desc' }
};

let preview = null;
const ready = async () => { try { return (await fetch(BASE)).ok; } catch { return false; } };
if (await ready()) throw new Error('截图专用端口 4189 已被占用。');
preview = spawn(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'preview', '--host', '127.0.0.1', '--port', '4189', '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
for (let attempt = 0; attempt < 50 && !(await ready()); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 200));
if (!(await ready())) throw new Error('预览服务器没有启动。');

const browser = await chromium.launch({ executablePath: chrome, headless: true });
try {
  const zip = new JSZip();
  zip.file('backup.json', JSON.stringify(draft, null, 2));
  zip.file('notes.json', JSON.stringify(sample, null, 2));
  zip.file('settings.json', JSON.stringify(draft.settings, null, 2));
  const backup = await zip.generateAsync({ type: 'uint8array' });
  async function seed(context, nav) {
    const page = await context.newPage();
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForSelector('.note-card');
    await page.locator(`${nav} button`).filter({ hasText: /设置/ }).click();
    await page.waitForSelector('.settings-view');
    await page.getByLabel('选择 Journey 备份').setInputFiles({ name: 'journey_backup_preview.zip', mimeType: 'application/zip', buffer: Buffer.from(backup) });
    await page.waitForSelector('dialog[open] .backup-preview');
    await page.getByRole('button', { name: '替换并恢复' }).click();
    await page.waitForSelector('.toast');
    await page.locator('.toast').waitFor({ state: 'detached', timeout: 8_000 });
    await page.locator(`${nav} button`).filter({ hasText: /笔记/ }).click();
    await page.waitForSelector('.note-card');
    await page.waitForTimeout(350);
    return page;
  }
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 920 }, locale: 'zh-CN', timezoneId: 'Asia/Hong_Kong' });
  const page = await seed(desktop, '.side-nav');
  await page.screenshot({ path: path.join(OUT, 'desktop-notes.png') });
  await page.setViewportSize({ width: 1736, height: 966 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(OUT, 'desktop-wide.png') });
  await page.locator('.comment-toggle').first().click();
  await page.locator('.comment-panel').first().waitFor();
  await page.locator('.comment-thread').first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(OUT, 'desktop-comments.png') });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.setViewportSize({ width: 1280, height: 920 });
  await page.waitForTimeout(200);
  await page.locator('.side-nav').getByRole('button', { name: '往年今日' }).click();
  await page.waitForSelector('.year-group');
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(OUT, 'desktop-on-this-day.png') });
  await page.locator('.side-nav').getByRole('button', { name: /笔记/ }).click();
  await page.waitForSelector('.note-card');
  await page.locator('.note-card').first().getByRole('button', { name: '编辑这条笔记', exact: true }).click();
  await page.waitForSelector('.editor-tag-row');
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(OUT, 'editor-tags.png') });
  await page.locator('.editor-textarea').press('Control+End');
  await page.locator('.editor-textarea').pressSequentially(' #回');
  await page.waitForSelector('.tag-suggestions');
  await page.screenshot({ path: path.join(OUT, 'editor-suggestions.png') });
  await desktop.close();
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'zh-CN', timezoneId: 'Asia/Hong_Kong', isMobile: true, hasTouch: true });
  const phone = await seed(mobile, '.mobile-nav');
  await phone.screenshot({ path: path.join(OUT, 'mobile-notes.png') });
  await mobile.close();
  console.log('截图已写入', OUT);
} finally {
  await browser.close();
  if (preview) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(preview.pid), '/T', '/F'], { stdio: 'ignore' });
    else preview.kill('SIGTERM');
  }
}
