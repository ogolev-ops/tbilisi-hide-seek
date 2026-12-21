// Быстрый прогон партий «прятки в зоне» на экране: боты из index.html (simBatch), те же правила, без отрисовки.
// Запуск из корня репозитория:
//   node tools/sim.js [партий=300] [зерно] [--bot smart|twin|simple] [--profile профиль.json] [--card мин]
// --card — во сколько минут умный бот оценивает карту, отданную прячущемуся (по умолчанию 15)
// smart — умный бот (бенчмарк), twin — двойник игрока по профилю, simple — простой. По умолчанию: twin с профилем, иначе simple.
// Нужен Playwright с Chromium. Записей партий и мест игрока не пишет — печатает только сводку.
const os = require('os');
const fs = require('fs');
const { startServer, newGamePage, chromium } = require('./page');

const args = process.argv.slice(2);
const flag = (name) => { const k = args.indexOf(name); if (k < 0) return null; const v = args[k + 1]; args.splice(k, 2); return v; };
const PROFILE_FILE = flag('--profile');
const PROFILE = PROFILE_FILE ? JSON.parse(fs.readFileSync(PROFILE_FILE)).kinds.screen : null;
const CARD = flag('--card');
const BOT = flag('--bot') || (PROFILE ? 'twin' : 'simple');
const GAMES = Number(args[0] || 300);
const SEED = args[1] === undefined ? null : Number(args[1]);
const NAMES = { smart: 'умный', twin: 'двойник по профилю', simple: 'простой' };

(async () => {
  const { server, port } = startServer();
  const browser = await chromium.launch();
  // Партии делятся между параллельными вкладками (по числу ядер, не больше 4): у каждой своё зерно
  const workers = Math.max(1, Math.min(4, os.cpus().length, GAMES));
  const errors = [];
  const runWorker = async (w) => {
    const page = await newGamePage(browser, port, SEED === null ? null : SEED * 1000 + w, errors);
    const share = Math.floor(GAMES / workers) + (w < GAMES % workers ? 1 : 0);
    const offset = w * Math.ceil(GAMES / workers);
    if (CARD !== null) await page.evaluate(`SIM_CARD_COST = ${Number(CARD)}`);
    return page.evaluate(`simBatch(${JSON.stringify(BOT)}, ${share}, ${offset}, ${JSON.stringify(PROFILE)})`);
  };
  const t0 = Date.now();
  const rows = (await Promise.all([...Array(workers).keys()].map(runWorker))).flat();
  const sec = (Date.now() - t0) / 1000;
  await browser.close();
  server.close();

  const avg = (k, list = rows) => list.reduce((a, r) => a + Number(r[k]), 0) / list.length;
  const med = (k, list = rows) => { const v = list.map((r) => Number(r[k])).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
  const hm = (m) => `${Math.floor(m / 60)} ч ${String(Math.round(m % 60)).padStart(2, '0')}`;
  console.log(`Партий: ${rows.length} за ${sec.toFixed(0)} с (вкладок: ${workers})${SEED === null ? '' : `, зерно ${SEED}`}, бот: ${NAMES[BOT] || BOT}`);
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
