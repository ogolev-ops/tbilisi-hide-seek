// Общая часть инструментов: страница игры в Chromium без карты и CDN (Tailwind заглушен, Leaflet/Turf локально, если есть)
const path = require('path');
const http = require('http');
const fs = require('fs');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const local = (pkg, file) => {
  try { return path.join(path.dirname(require.resolve(`${pkg}/package.json`)), file); } catch (err) { return null; }
};
const LIBS = { 'leaflet.js': local('leaflet', 'dist/leaflet.js'), 'leaflet.css': local('leaflet', 'dist/leaflet.css'), turf: local('@turf/turf', 'turf.min.js') };

function startServer() {
  const server = http.createServer((req, res) => {
    const file = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': file.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' });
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
    for (const [key, file] of Object.entries(LIBS)) if (u.includes(key) && file) return r.fulfill({ path: file });
    if (u.includes('leaflet') || u.includes('turf')) return r.continue();
    if (u.match(/\.(png|jpg)|tile/)) return r.fulfill({ body: Buffer.alloc(0), contentType: 'image/png' });
    return r.fulfill({ body: '', contentType: u.includes('tailwind') ? 'text/javascript' : 'text/css' });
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
