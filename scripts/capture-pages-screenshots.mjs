import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'docs', 'assets', 'screenshots');
const mainBundle = path.join(root, 'dist-electron', 'main.cjs');
const webIndex = path.join(root, 'dist', 'index.html');

const WIDTH = 1180;
const HEIGHT = 780;
const DIST_DEV_PORT = 1420;
const DIST_DEV_ORIGIN = `http://127.0.0.1:${DIST_DEV_PORT}`;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function startDistServer(distDir) {
  const server = http.createServer((req, res) => {
    const rawPath = (req.url || '/').split('?')[0];
    let decoded = '/';
    try { decoded = decodeURIComponent(rawPath); } catch { decoded = '/'; }
    const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    const target = path.resolve(distDir, relative);
    if (!target.startsWith(distDir + path.sep) && target !== path.join(distDir, 'index.html')) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    const finalPath = existsSync(target) ? target : path.join(distDir, 'index.html');
    const ext = path.extname(finalPath).toLowerCase();
    res.writeHead(200, { 'content-type': STATIC_MIME[ext] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(finalPath));
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(DIST_DEV_PORT, '127.0.0.1', () => resolve(server));
  });
}

function isMainUiTarget(target) {
  return target.type === 'page' && (target.url.startsWith(DIST_DEV_ORIGIN) || target.url.includes('/dist/index.html'));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      server.close(() => resolve(addr.port));
    });
  });
}

function startMockUpdateServer() {
  const sha512 = createHash('sha512').update('bagin-pages-screenshot-fixture').digest('base64');
  const yml = [
    'version: 0.1.86',
    'files:',
    '  - url: Bagin-0.1.86-linux-x64.AppImage',
    `    sha512: ${sha512}`,
    '    size: 98420160',
    'path: Bagin-0.1.86-linux-x64.AppImage',
    `sha512: ${sha512}`,
    "releaseDate: '2026-12-22T12:00:00.000Z'",
    'releaseNotes: |',
    '  - Yeni güncelleme ve kurulum akışı',
    '  - Yerel çeviri ve gizlilik iyileştirmeleri',
    '  - Çoklu pencere ve sekme kararlılığı',
    '',
  ].join('\n');

  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath === '/latest-linux.yml' || reqPath === '/latest.yml') {
      res.writeHead(200, { 'content-type': 'text/yaml; charset=utf-8', 'cache-control': 'no-store' });
      res.end(yml);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

async function listTargets(cdpPort) {
  const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
  if (!response.ok) throw new Error(`CDP list failed: ${response.status}`);
  return await response.json();
}

async function waitForTargets(cdpPort, predicate, timeoutMs = 20_000, label = 'target') {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const targets = await listTargets(cdpPort);
      const matched = predicate(targets);
      if (matched) return matched;
    } catch {
      // CDP endpoint may still be starting up.
    }
    await delay(150);
  }
  throw new Error(`Timed out waiting for CDP ${label}`);
}

function cdpCall(wsUrl, method, params = {}, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const id = 1;
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      ws.close();
      reject(new Error(`CDP timeout on ${method}`));
    }, timeoutMs);
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ id, method, params }));
    });
    ws.addEventListener('message', (event) => {
      if (settled) return;
      const msg = JSON.parse(String(event.data));
      if (msg.id !== id) return;
      settled = true;
      clearTimeout(timer);
      ws.close();
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    });
    ws.addEventListener('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`CDP socket error on ${method}: ${err?.message || 'unknown'}`));
    });
  });
}

async function evalInTarget(target, expression) {
  const result = await cdpCall(target.webSocketDebuggerUrl, 'Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(`Eval failed: ${result.exceptionDetails.text || JSON.stringify(result.exceptionDetails)}`);
  }
  return result.result?.value;
}

async function waitForEval(target, expression, timeoutMs = 15_000, label = 'condition') {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const value = await evalInTarget(target, expression);
      if (value) return value;
    } catch {
      // Target may be reloading.
    }
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function capturePng(target, filePath) {
  const result = await cdpCall(target.webSocketDebuggerUrl, 'Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
  });
  if (!result?.data) throw new Error(`Empty screenshot for ${filePath}`);
  writeFileSync(filePath, Buffer.from(result.data, 'base64'));
}

function runPythonPillow(script, args) {
  execFileSync('python3', ['-c', script, ...args], { stdio: 'inherit' });
}

function encodeWebp(inputPng, outputWebp) {
  runPythonPillow(
    `
import sys
from PIL import Image
src, dst, w, h = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
img = Image.open(src).convert("RGB")
if img.size != (w, h):
    img = img.resize((w, h), getattr(Image, "Resampling", Image).LANCZOS)
img.save(dst, "WEBP", quality=86, method=6)
`,
    [inputPng, outputWebp, String(WIDTH), String(HEIGHT)],
  );
}

function compositeWindowAndView(chromePng, viewPng, topOffset, outputWebp) {
  runPythonPillow(
    `
import sys
from PIL import Image
chrome_path, view_path, top_y, dst, w, h = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4], int(sys.argv[5]), int(sys.argv[6])
chrome = Image.open(chrome_path).convert("RGBA")
if chrome.size != (w, h):
    chrome = chrome.resize((w, h), getattr(Image, "Resampling", Image).LANCZOS)
view = Image.open(view_path).convert("RGBA")
target_h = max(1, h - top_y)
if view.size != (w, target_h):
    view = view.resize((w, target_h), getattr(Image, "Resampling", Image).LANCZOS)
chrome.paste(view, (0, top_y), view)
chrome.convert("RGB").save(dst, "WEBP", quality=86, method=6)
`,
    [chromePng, viewPng, String(topOffset), outputWebp, String(WIDTH), String(HEIGHT)],
  );
}

function compositeUpdateOverBackdrop(backdropWebp, dialogPng, outputWebp) {
  runPythonPillow(
    `
import sys
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter
backdrop_path, dialog_path, dst, w, h = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5])
bg = Image.open(backdrop_path).convert("RGBA")
if bg.size != (w, h):
    bg = bg.resize((w, h), getattr(Image, "Resampling", Image).LANCZOS)
bg = bg.filter(ImageFilter.GaussianBlur(radius=9))
bg = ImageEnhance.Brightness(bg).enhance(0.55)
shade = Image.new("RGBA", (w, h), (10, 14, 22, 110))
bg = Image.alpha_composite(bg, shade)

dialog = Image.open(dialog_path).convert("RGBA")
dw, dh = dialog.size
radius = 16
mask = Image.new("L", (dw, dh), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, dw - 1, dh - 1), radius=radius, fill=255)

x = (w - dw) // 2
y = (h - dh) // 2

shadow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
ImageDraw.Draw(shadow).rounded_rectangle((x, y + 14, x + dw - 1, y + dh + 13), radius=radius, fill=(0, 0, 0, 155))
shadow = shadow.filter(ImageFilter.GaussianBlur(radius=22))
bg = Image.alpha_composite(bg, shadow)

rounded = Image.new("RGBA", (dw, dh), (0, 0, 0, 0))
rounded.paste(dialog, (0, 0), mask)
bg.paste(rounded, (x, y), rounded)

border_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
ImageDraw.Draw(border_layer).rounded_rectangle((x, y, x + dw - 1, y + dh - 1), radius=radius, outline=(255, 255, 255, 42), width=1)
bg = Image.alpha_composite(bg, border_layer)

bg.convert("RGB").save(dst, "WEBP", quality=86, method=6)
`,
    [backdropWebp, dialogPng, outputWebp, String(WIDTH), String(HEIGHT)],
  );
}

function seedProfileDatabase(profileDir, downloadsDir, { setupComplete }) {
  const dbPath = path.join(profileDir, 'bagini-electron.sqlite3');
  const db = new DatabaseSync(dbPath);
  const set = db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  set.run('language', 'tr');
  set.run('theme', 'dark');
  set.run('bookmark_bar_mode', 'always');
  set.run('setup_complete', setupComplete ? 'true' : 'false');
  set.run('check_updates_on_startup', 'false');
  set.run('restore_last_tabs', 'false');

  if (setupComplete) {
    const bookmarkCount = Number(db.prepare('SELECT COUNT(*) AS count FROM bookmarks').get().count);
    if (bookmarkCount === 0) {
      const insertBookmark = db.prepare('INSERT INTO bookmarks(title,url,folder,folder_id,sort_order) VALUES (?,?,NULL,NULL,?)');
      insertBookmark.run('Bagin GitHub', 'https://github.com/azizgiorgis/bagini', 0);
      insertBookmark.run('Chromium Projesi', 'https://www.chromium.org/chromium-projects/', 1);
      insertBookmark.run('Vikipedi', 'https://tr.wikipedia.org/', 2);
    }

    const downloadCount = Number(db.prepare('SELECT COUNT(*) AS count FROM downloads').get().count);
    if (downloadCount === 0) {
      mkdirSync(downloadsDir, { recursive: true });
      const now = Date.now();
      const fixtures = [
        {
          fileName: 'Bagin-0.1.85-linux-x64.AppImage',
          url: 'https://github.com/azizgiorgis/bagini/releases/latest',
          bytes: 98_420_160,
          startedAt: new Date(now - 10 * 60 * 1000).toISOString(),
          finishedAt: new Date(now - 8 * 60 * 1000).toISOString(),
        },
        {
          fileName: 'bagin-kullanim-rehberi.pdf',
          url: 'https://azizgiorgis.github.io/bagini/blog/',
          bytes: 2_418_320,
          startedAt: new Date(now - 55 * 60 * 1000).toISOString(),
          finishedAt: new Date(now - 54 * 60 * 1000).toISOString(),
        },
        {
          fileName: 'acik-kaynak-lisanslar.zip',
          url: 'https://example.org/files/licenses.zip',
          bytes: 645_120,
          startedAt: new Date(now - 26 * 60 * 60 * 1000).toISOString(),
          finishedAt: new Date(now - 26 * 60 * 60 * 1000 + 20_000).toISOString(),
        },
      ];
      const insertDownload = db.prepare(
        "INSERT INTO downloads(url,path,file_name,status,started_at,finished_at,received_bytes,total_bytes) VALUES (?,?,?,'completed',?,?,?,?)",
      );
      for (const item of fixtures) {
        const target = path.join(downloadsDir, item.fileName);
        writeFileSync(target, 'synthetic-placeholder');
        insertDownload.run(item.url, target, item.fileName, item.startedAt, item.finishedAt, item.bytes, item.bytes);
      }
    }
  }
  db.close();
}

async function launchElectron({ profileDir, cdpPort, feedUrl }) {
  const executable = require('electron');
  const env = {
    ...process.env,
    BAGIN_DEV_PROFILE_DIR: profileDir,
  };
  if (feedUrl) env.BAGIN_UPDATE_FEED_URL = feedUrl;
  else delete env.BAGIN_UPDATE_FEED_URL;
  delete env.ELECTRON_RUN_AS_NODE;

  const child = spawn(
    executable,
    ['--no-sandbox', `--remote-debugging-port=${cdpPort}`, root],
    {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});

  try {
    await waitForTargets(cdpPort, (targets) => targets.some(isMainUiTarget), 20_000, 'main window');
    return child;
  } catch (error) {
    await stopElectron(child);
    throw error;
  }
}

async function stopElectron(child) {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      resolve();
    }, 5_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try { child.kill('SIGTERM'); } catch { resolve(); }
  });
}

async function main() {
  if (!existsSync(mainBundle) || !existsSync(webIndex)) {
    throw new Error('Build output missing. Run `npm run build` before capturing screenshots.');
  }
  mkdirSync(outDir, { recursive: true });
  const tempRoot = mkdtempSync(path.join(tmpdir(), 'bagin-pages-shots-'));
  const profileSetupDir = path.join(tempRoot, 'profile-setup');
  const profileMainDir = path.join(tempRoot, 'profile-main');
  const downloadsDir = path.join(tempRoot, 'downloads');
  const rawDir = path.join(tempRoot, 'raw');
  mkdirSync(profileSetupDir, { recursive: true });
  mkdirSync(profileMainDir, { recursive: true });
  mkdirSync(rawDir, { recursive: true });

  let distServer = null;
  let mockServer = null;
  let child = null;

  try {
    distServer = await startDistServer(path.join(root, 'dist'));

    // Pass A: First-run setup screenshot (dark theme, Turkish)
    const setupPort = await getFreePort();
    child = await launchElectron({ profileDir: profileSetupDir, cdpPort: setupPort });
    let mainTarget = await waitForTargets(
      setupPort,
      (targets) => targets.find(isMainUiTarget),
      15_000,
      'setup main window',
    );
    await waitForEval(mainTarget, `Boolean(document.querySelector('.first-run-dialog'))`, 15_000, 'first-run dialog');
    await evalInTarget(
      mainTarget,
      `(() => {
        const selects = document.querySelectorAll('.first-run-dialog select');
        if (selects[1]) {
          const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
          setter.call(selects[1], 'dark');
          selects[1].dispatchEvent(new Event('change', { bubbles: true }));
        }
        document.documentElement.dataset.theme = 'dark';
        document.documentElement.dataset.colorMode = 'dark';
        document.documentElement.style.colorScheme = 'dark';
        return true;
      })()`,
    );
    await waitForEval(mainTarget, `(() => { const img = document.querySelector('.first-run-brand img'); return !img || img.complete; })()`, 5_000, 'setup logo');
    await delay(450);
    const setupPng = path.join(rawDir, 'kurulum.png');
    await capturePng(mainTarget, setupPng);
    encodeWebp(setupPng, path.join(outDir, 'kurulum.webp'));
    console.log('Captured kurulum.webp');
    await stopElectron(child);
    child = null;

    // Seed main profile using the DB created by Bagin (first let Electron initialize schema once if needed)
    const mainPort = await getFreePort();
    mockServer = await startMockUpdateServer();
    child = await launchElectron({ profileDir: profileMainDir, cdpPort: mainPort, feedUrl: mockServer.url });
    await waitForTargets(
      mainPort,
      (targets) => targets.find(isMainUiTarget),
      15_000,
      'initial schema window',
    );
    await delay(500);
    await stopElectron(child);
    child = null;

    seedProfileDatabase(profileMainDir, downloadsDir, { setupComplete: true });

    // Pass B: Main screens (consistent dark theme, Turkish, seeded clean data)
    const port = await getFreePort();
    child = await launchElectron({ profileDir: profileMainDir, cdpPort: port, feedUrl: mockServer.url });
    mainTarget = await waitForTargets(
      port,
      (targets) => targets.find(isMainUiTarget),
      15_000,
      'main window',
    );
    await waitForEval(mainTarget, `Boolean(document.querySelector('.topbar'))`, 15_000, 'topbar');
    const getTopbarHeight = async (target) => {
      const h = await evalInTarget(target, `Math.round(document.querySelector('.topbar')?.getBoundingClientRect().height || 90)`);
      return Number.isFinite(h) && h > 40 ? h : 90;
    };

    // 1. Launcher (baslatici.webp)
    const newtabTarget = await waitForTargets(
      port,
      (targets) => targets.find((t) => t.type === 'page' && t.url.includes('/electron/newtab.html')),
      15_000,
      'newtab view',
    );
    await waitForEval(
      newtabTarget,
      `(() => {
        const layer = document.querySelector('.wallpaper-layer.active');
        const shortcuts = document.querySelectorAll('.shortcut-link').length;
        return Boolean(layer && getComputedStyle(layer).backgroundImage !== 'none' && shortcuts > 0);
      })()`,
      15_000,
      'newtab wallpaper and shortcuts',
    );
    await delay(800);
    const baslaticiChromePng = path.join(rawDir, 'baslatici-chrome.png');
    const baslaticiViewPng = path.join(rawDir, 'baslatici-view.png');
    const baslaticiWebp = path.join(outDir, 'baslatici.webp');
    await capturePng(mainTarget, baslaticiChromePng);
    await capturePng(newtabTarget, baslaticiViewPng);
    compositeWindowAndView(baslaticiChromePng, baslaticiViewPng, await getTopbarHeight(mainTarget), baslaticiWebp);
    console.log('Captured baslatici.webp');

    // 2. Settings (ayarlar.webp)
    await evalInTarget(mainTarget, `window.bagini.invoke('open_settings_tab')`);
    const settingsTarget = await waitForTargets(
      port,
      (targets) => targets.find((t) => t.type === 'page' && t.url.includes('/electron/panel.html') && t.url.includes('mode=settings')),
      15_000,
      'settings view',
    );
    await waitForEval(settingsTarget, `Boolean(document.querySelector('.settings-fullpage .settings-nav, .settings-fullpage h1'))`, 15_000, 'settings rendered');
    await evalInTarget(settingsTarget, `(() => { document.activeElement?.blur?.(); document.querySelector('.settings-nav button[data-category="appearance"]')?.focus?.(); document.activeElement?.blur?.(); return true; })()`);
    await delay(400);
    const ayarlarChromePng = path.join(rawDir, 'ayarlar-chrome.png');
    const ayarlarViewPng = path.join(rawDir, 'ayarlar-view.png');
    await capturePng(mainTarget, ayarlarChromePng);
    await capturePng(settingsTarget, ayarlarViewPng);
    compositeWindowAndView(ayarlarChromePng, ayarlarViewPng, await getTopbarHeight(mainTarget), path.join(outDir, 'ayarlar.webp'));
    console.log('Captured ayarlar.webp');

    // 3. Downloads (indirmeler.webp)
    await evalInTarget(mainTarget, `window.bagini.invoke('open_downloads_tab')`);
    const downloadsTarget = await waitForTargets(
      port,
      (targets) => targets.find((t) => t.type === 'page' && t.url.includes('/electron/panel.html') && t.url.includes('mode=downloads')),
      15_000,
      'downloads view',
    );
    await waitForEval(downloadsTarget, `document.querySelectorAll('.download-item').length >= 3`, 15_000, 'download rows');
    await delay(500);
    const indirmelerChromePng = path.join(rawDir, 'indirmeler-chrome.png');
    const indirmelerViewPng = path.join(rawDir, 'indirmeler-view.png');
    await capturePng(mainTarget, indirmelerChromePng);
    await capturePng(downloadsTarget, indirmelerViewPng);
    compositeWindowAndView(indirmelerChromePng, indirmelerViewPng, await getTopbarHeight(mainTarget), path.join(outDir, 'indirmeler.webp'));
    console.log('Captured indirmeler.webp');

    // 4. New window (yeni-pencere.webp)
    const firstMainId = mainTarget.id;
    await evalInTarget(mainTarget, `window.bagini.invoke('open_new_window')`);
    const secondWindowTarget = await waitForTargets(
      port,
      (targets) => targets.find((t) => isMainUiTarget(t) && t.id !== firstMainId),
      15_000,
      'second window',
    );
    await waitForEval(secondWindowTarget, `Boolean(document.querySelector('.topbar') && window.bagini)`, 15_000, 'second window topbar');
    await evalInTarget(secondWindowTarget, `window.bagini.invoke('open_bookmarks_tab')`);
    await waitForEval(secondWindowTarget, `document.querySelectorAll('.bookmark-table-row').length >= 3`, 15_000, 'second window bookmarks');
    await evalInTarget(secondWindowTarget, `(() => { document.activeElement?.blur?.(); window.getSelection?.()?.removeAllRanges?.(); return true; })()`);
    await delay(400);
    const yeniPencerePng = path.join(rawDir, 'yeni-pencere.png');
    await capturePng(secondWindowTarget, yeniPencerePng);
    encodeWebp(yeniPencerePng, path.join(outDir, 'yeni-pencere.webp'));
    console.log('Captured yeni-pencere.webp');

    // 5. Update window (guncelleme.webp)
    await evalInTarget(mainTarget, `window.bagini.invoke('check_updates')`);
    const updateTarget = await waitForTargets(
      port,
      (targets) => targets.find((t) => t.type === 'page' && t.url.includes('/electron/update-window.html')),
      15_000,
      'update window',
    );
    await waitForEval(
      updateTarget,
      `(() => {
        const changelog = document.getElementById('changelog');
        const primary = document.getElementById('action-primary');
        const targetVer = document.getElementById('target-version')?.textContent || '';
        return Boolean(changelog && !changelog.hidden && primary && !primary.hidden && targetVer.includes('0.1.86'));
      })()`,
      20_000,
      'update available state',
    );
    await delay(400);
    const updatePng = path.join(rawDir, 'guncelleme.png');
    await capturePng(updateTarget, updatePng);
    compositeUpdateOverBackdrop(baslaticiWebp, updatePng, path.join(outDir, 'guncelleme.webp'));
    console.log('Captured guncelleme.webp');
  } finally {
    await stopElectron(child);
    if (mockServer?.server) {
      await new Promise((resolve) => mockServer.server.close(() => resolve()));
    }
    if (distServer) {
      await new Promise((resolve) => distServer.close(() => resolve()));
    }
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exitCode = 1;
});
