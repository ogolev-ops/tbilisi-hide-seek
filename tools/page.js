// Общая часть инструментов: страница игры в Chromium без картинок карты (библиотеки лежат в lib/)
const path = require('path');
const http = require('http');
const fs = require('fs');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2', svg: 'image/svg+xml', png: 'image/png' };

function startServer() {
  const server = http.createServer((req, res) => {
    const file = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[file.split('.').pop()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  }).listen(0);
  return { server, port: server.address().port };
}

// Новая вкладка с игрой. seed — повторяемый Math.random
async function newGamePage(browser, port, seed = null, errors = []) {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  if (seed !== null) {
    await ctx.addInitScript((s) => {
      let a = s >>> 0;
      Math.random = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    }, seed);
  }
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith(`http://localhost:${port}`)) return r.continue();
    return r.fulfill({ body: Buffer.alloc(0), contentType: 'image/png' });
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/index.html#seeker`);
  await page.waitForFunction(() => typeof turfPolygon !== 'undefined' && turfPolygon, null, { timeout: 30000 });
  await page.evaluate('SIM = true; localStorage.clear();');
  return page;
}

async function openGame(seed = null) {
  const { server, port } = startServer();
  const browser = await chromium.launch();
  const page = await newGamePage(browser, port, seed);
  return { page, close: async () => { await browser.close(); server.close(); } };
}

module.exports = { startServer, newGamePage, openGame, chromium };
