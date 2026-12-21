// Быстрый прогон партий «прятки в зоне» на экране: те же правила, что в index.html, без отрисовки.
// Запуск из корня репозитория:  node tools/sim.js [партий=300] [зерно]
// Нужен Playwright с Chromium. Leaflet и Turf берутся из node_modules рядом (NODE_PATH) или с CDN.
// Записей партий и мест игрока не пишет — печатает только сводку.
const path = require('path');
const http = require('http');
const fs = require('fs');
const os = require('os');
const { chromium } = require('playwright');

const GAMES = Number(process.argv[2] || 300);
const SEED = process.argv[3] === undefined ? null : Number(process.argv[3]);
const ROOT = path.resolve(__dirname, '..');

const local = (pkg, file) => {
  try { return path.join(path.dirname(require.resolve(`${pkg}/package.json`)), file); } catch (err) { return null; }
};
const LIBS = { 'leaflet.js': local('leaflet', 'dist/leaflet.js'), 'leaflet.css': local('leaflet', 'dist/leaflet.css'), turf: local('@turf/turf', 'turf.min.js') };

// Бот ищущих: едет в сторону случайной точки оставшейся области, задаёт из доступных вопрос, который делит её ближе всего к пополам,
// в концовке ищет кнопкой «Он здесь?». Привычки игрока (шаг 2) — потом.
function botRun(games, offset) {
  const sum = { rows: [] };
  for (let g = offset; g < offset + games; g++) {
    const start = SCREEN_STARTS[g % SCREEN_STARTS.length];
    const stop = Math.floor(Math.random() * HIDE_STOPS.length);
    seek = { ...newSeek(), pin: start.pos, game: { key: zoneKey('sim' + g, stop), zone: true, access: true, at: start.pos, start: start.name, clock: 0, searches: [], status: 'play', cards: newCards(), curses: [], log: [], reveal: [], extra: 0, carry: [] } };
    const game = seek.game;
    let small = null;
    let asked = 0;
    let searches = 0;
    for (let step = 0; step < 80 && gameOn(); step++) {
      const { stops } = remainingStops();
      if (small === null && zoneArea(stops.length) < 1) small = game.clock;
      // Проклятия-задания на экране: бросок и турагент выполняются кнопками, остальные бот снимает за 15 мин
      for (const c of [...activeCurses()]) {
        if (c.id === 'tumble') while (curseOf('tumble')) handleCurse('roll');
        else if (c.id === 'agent') handleCurse('visit');
        else if (['hangman', 'car', 'bird', 'cairn', 'lemon', 'egg', 'uturn'].includes(c.id)) { game.clock += 15; endCurse(c.id, 'sim'); }
      }
      if (!gameOn()) break;
      if (stops.length <= 12) {
        const t = stops[Math.floor(Math.random() * stops.length)];
        setPin([t[1], t[2]]);
        searchHere();
        searches++;
        continue;
      }
      const t = stops[Math.floor(Math.random() * stops.length)];
      const at = game.at;
      setPin([at[0] + (t[1] - at[0]) * 0.6, at[1] + (t[2] - at[1]) * 0.6]);
      if (curseIs('troll')) setPin(nearestBridge(seek.pin));
      // Из всех доступных вопросов — тот, что в среднем оставит меньше всего (по выборке до 1500 мест)
      const sample = stops.length > 1500 ? stops.filter((_, k) => k % Math.ceil(stops.length / 1500) === 0) : stops;
      const infos = sample.map((s) => infoOf(s));
      const options = Object.keys(QUESTION_TYPES).filter((type) => type !== 'thermo').flatMap((type) => variantsOf(type, seek.pin)).map((q) => {
        const counts = {};
        infos.forEach((info) => { const v = QUESTION_TYPES[q.type].test(q, info); counts[v] = (counts[v] || 0) + 1; });
        const kept = Object.values(counts).reduce((a, n) => a + (n / infos.length) ** 2, 0);
        return { q, kept };
      }).filter((o) => o.kept < 0.97).sort((a, b) => a.kept - b.kept);
      let done = false;
      for (const { q } of options) {
        const { p, ...rest } = q;
        Object.assign(seek.draft, rest);
        if (blockReason()) continue;
        if (askMap()) { asked++; done = true; }
        break;
      }
      if (!done && gameOn() && !activeCurses().length) {
        setPin([t[1], t[2]]);
        searchHere();
        searches++;
      }
    }
    if (gameOn()) finishGame('found');
    const cursesCast = game.log.filter((l) => CARDS[l.id] && CARDS[l.id].curse && !/^(Посадка|Проклятие закончилось|sim|Вопрос у моста|Вы побывали|Выпало|Слово|Не отгадали)/.test(l.text) && !/запрещён/.test(l.text)).length;
    sum.rows.push({ start: start.name, clock: game.clock, bonus: game.bonus || 0, asked, searches, spotted: Boolean(game.spotted), endgame: small === null ? 0 : game.clock - small, curses: cursesCast });
  }
  return sum.rows;
}

(async () => {
  const server = http.createServer((req, res) => {
    const file = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': file.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  }).listen(0);
  const port = server.address().port;
  const browser = await chromium.launch();
  // Партии делятся между параллельными вкладками (по числу ядер, не больше 4): у каждой своё зерно
  const workers = Math.max(1, Math.min(4, os.cpus().length, GAMES));
  const errors = [];
  const runWorker = async (w) => {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 } });
    if (SEED !== null) {
      await ctx.addInitScript((seed) => {
        let a = seed >>> 0;
        Math.random = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      }, SEED * 1000 + w);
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
    const share = Math.floor(GAMES / workers) + (w < GAMES % workers ? 1 : 0);
    const offset = w * Math.ceil(GAMES / workers);
    return page.evaluate(`(() => { SIM = true; localStorage.clear(); return (${botRun.toString()})(${share}, ${offset}); })()`);
  };
  const t0 = Date.now();
  const rows = (await Promise.all([...Array(workers).keys()].map(runWorker))).flat();
  const sec = (Date.now() - t0) / 1000;
  await browser.close();
  server.close();

  const avg = (k, list = rows) => list.reduce((a, r) => a + Number(r[k]), 0) / list.length;
  const med = (k, list = rows) => { const v = list.map((r) => Number(r[k])).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
  const hm = (m) => `${Math.floor(m / 60)} ч ${String(Math.round(m % 60)).padStart(2, '0')}`;
  console.log(`Партий: ${rows.length} за ${sec.toFixed(0)} с (вкладок: ${workers})${SEED === null ? '' : `, зерно ${SEED}`}`);
  console.log(`Время ищущих: среднее ${hm(avg('clock'))}, медиана ${hm(med('clock'))}`);
  console.log(`Бонус прячущегося: среднее ${avg('bonus').toFixed(0)} мин; итог прячущегося ${hm(avg('clock') + avg('bonus'))}`);
  console.log(`Вопросов: ${avg('asked').toFixed(1)}, проверок «Он здесь?»: ${avg('searches').toFixed(1)}, проклятий сыграно: ${avg('curses').toFixed(1)}`);
  console.log(`Концовка (от <1 км² до конца): среднее ${avg('endgame').toFixed(0)} мин, ${(100 * avg('endgame') / avg('clock')).toFixed(0)}% партии`);
  console.log(`Заметили: ${(100 * avg('spotted')).toFixed(0)}%, нашли поиском: ${(100 - 100 * avg('spotted')).toFixed(0)}%`);
  console.log('По старту:');
  [...new Set(rows.map((r) => r.start))].forEach((s) => {
    const list = rows.filter((r) => r.start === s);
    console.log(`  ${s.padEnd(20)} ${String(list.length).padStart(4)} партий, время ${hm(avg('clock', list))}`);
  });
  if (errors.length) console.log('Ошибки страницы:', errors.slice(0, 3).join(' | '));
})();
