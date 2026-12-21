// Быстрый прогон партий «прятки в зоне» на экране: те же правила, что в index.html, без отрисовки.
// Запуск из корня репозитория:  node tools/sim.js [партий=300] [зерно] [--profile профиль.json]
// Нужен Playwright с Chromium. Leaflet и Turf берутся из node_modules рядом (NODE_PATH) или с CDN.
// Записей партий и мест игрока не пишет — печатает только сводку.
const os = require('os');
const fs = require('fs');
const { startServer, newGamePage, chromium } = require('./page');

const args = process.argv.slice(2);
const flag = (name) => { const k = args.indexOf(name); if (k < 0) return null; const v = args[k + 1]; args.splice(k, 2); return v; };
const PROFILE_FILE = flag('--profile');
const GAMES = Number(args[0] || 300);
const SEED = args[1] === undefined ? null : Number(args[1]);
const PROFILE = PROFILE_FILE ? JSON.parse(fs.readFileSync(PROFILE_FILE)).kinds.screen : null;

// Бот ищущих: едет в сторону случайной точки оставшейся области, задаёт из доступных вопрос, который делит её ближе всего к пополам,
// в концовке ищет кнопкой «Он здесь?». Привычки игрока (шаг 2) — потом.
function botRun(games, offset, profile) {
  const rows = [];
  const pick = (shares) => { let x = Math.random(); for (const [k, v] of Object.entries(shares)) { x -= v; if (x <= 0) return k; } return Object.keys(shares)[0]; };
  const any = (list) => list[Math.floor(Math.random() * list.length)];
  const STAGE = (km2) => (km2 > 10 ? 'far' : km2 > 1 ? 'mid' : 'end');
  const nearestStop = (p) => BUS_ROUTES_AT.reduce((best, s) => { const d = planar(p, [s[0], s[1]]); return d < best[1] ? [[s[0], s[1]], d] : best; }, [null, Infinity]);
  // Сколько в среднем останется после вопроса (по выборке до 1500 мест); ≥0,97 — вопрос почти пустой
  const keptOf = (q, infos) => {
    const counts = {};
    infos.forEach((info) => { const v = QUESTION_TYPES[q.type].test(q, info); counts[v] = (counts[v] || 0) + 1; });
    return Object.values(counts).reduce((a, n) => a + (n / infos.length) ** 2, 0);
  };
  const tryAsk = (q) => {
    const { p, a, b, ...rest } = q;
    Object.assign(seek.draft, rest);
    if (q.type === 'thermo') seek.draft.a = a;
    if (blockReason()) return false;
    return Boolean(askMap());
  };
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
      const target = any(stops);
      if (stops.length <= 12) {
        setPin([target[1], target[2]]);
        searchHere();
        searches++;
        continue;
      }
      const sample = stops.length > 1500 ? stops.filter((_, k) => k % Math.ceil(stops.length / 1500) === 0) : stops;
      const infos = sample.map((s) => infoOf(s));
      const st = profile && profile.stages[STAGE(zoneArea(stops.length))];
      let done = false;
      if (st) {
        // Как игрок: остаться на месте или переехать к метро, к остановке или просто в точку оставшейся области
        // Куда ехать: точка оставшейся области примерно на привычном для этой стадии расстоянии (из 40 случайных)
        const want = st.move ? st.move * (0.5 + Math.random()) : 0;
        const pool = Array.from({ length: 40 }, () => any(stops));
        const best = want ? pool.reduce((x, y) => (Math.abs(planar(game.at, [y[1], y[2]]) - want) < Math.abs(planar(game.at, [x[1], x[2]]) - want) ? y : x)) : target;
        const t = [best[1], best[2]];
        const type = pick(st.types);
        if (type === 'thermo') {
          const d = st.thermo.length ? any(st.thermo) : 1000;
          const a = game.at;
          seek.draft.type = 'thermo'; seek.draft.d = d; seek.draft.a = a;
          setPin(t);
          done = tryAsk({ type: 'thermo', a, b: seek.pin, d });
        } else {
          if (step === 0 || Math.random() >= st.same) {
            const where = pick(st.place);
            let to = t;
            if (where === 'metro') { const m = nearestMetro(t); if (planar(t, [m.lat, m.lng]) <= 2500) to = [m.lat, m.lng]; }
            if (where === 'stop') { const [s, d] = nearestStop(t); if (d <= 600) to = s; }
            delete seek.draft.a;
            setPin(to);
            if (curseIs('troll')) setPin(nearestBridge(seek.pin));
          }
          let variants = (type === 'thermo' ? [] : variantsOf(type, seek.pin)).filter((q) => !askedBefore(q));
          if (type === 'radar' && st.radar.length && variants.length) {
            const d = stops.map((s) => planar(seek.pin, [s[1], s[2]])).sort((x, y) => x - y);
            const want = any(st.radar) * Math.max(50, d[Math.floor(d.length / 2)]);
            variants.sort((x, y) => Math.abs(Math.log(x.r / want)) - Math.abs(Math.log(y.r / want)));
            variants = variants.slice(0, 1);
          } else variants = variants.map((q) => ({ q, kept: keptOf(q, infos) })).sort((x, y) => x.kept - y.kept).map((o) => o.q);
          for (const q of variants) { if (keptOf(q, infos) >= 0.97) continue; done = tryAsk(q); break; }
        }
      }
      if (!done && gameOn()) {
        // Простой бот (и запасной ход профильного): ближе к случайной точке области, вопрос, что делит ближе всего к пополам
        if (!st) { const at = game.at; setPin([at[0] + (target[1] - at[0]) * 0.6, at[1] + (target[2] - at[1]) * 0.6]); }
        delete seek.draft.a;
        if (curseIs('troll')) setPin(nearestBridge(seek.pin));
        const options = Object.keys(QUESTION_TYPES).filter((type) => type !== 'thermo').flatMap((type) => variantsOf(type, seek.pin))
          .map((q) => ({ q, kept: keptOf(q, infos) })).filter((o) => o.kept < 0.97).sort((x, y) => x.kept - y.kept);
        for (const { q } of options) {
          const { p, ...rest } = q;
          Object.assign(seek.draft, rest);
          if (blockReason()) continue;
          done = Boolean(askMap());
          break;
        }
      }
      if (done) asked++;
      else if (gameOn() && !activeCurses().length) {
        setPin([target[1], target[2]]);
        searchHere();
        searches++;
      }
    }
    if (gameOn()) finishGame('found');
    const cursesCast = game.log.filter((l) => CARDS[l.id] && CARDS[l.id].curse && !/^(Посадка|Проклятие закончилось|sim|Вопрос у моста|Вы побывали|Выпало|Слово|Не отгадали)/.test(l.text) && !/запрещён/.test(l.text)).length;
    rows.push({ start: start.name, clock: game.clock, bonus: game.bonus || 0, asked, searches, spotted: Boolean(game.spotted), endgame: small === null ? 0 : game.clock - small, curses: cursesCast });
  }
  return rows;
}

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
    return page.evaluate(`(${botRun.toString()})(${share}, ${offset}, ${JSON.stringify(PROFILE)})`);
  };
  const t0 = Date.now();
  const rows = (await Promise.all([...Array(workers).keys()].map(runWorker))).flat();
  const sec = (Date.now() - t0) / 1000;
  await browser.close();
  server.close();

  const avg = (k, list = rows) => list.reduce((a, r) => a + Number(r[k]), 0) / list.length;
  const med = (k, list = rows) => { const v = list.map((r) => Number(r[k])).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
  const hm = (m) => `${Math.floor(m / 60)} ч ${String(Math.round(m % 60)).padStart(2, '0')}`;
  console.log(`Партий: ${rows.length} за ${sec.toFixed(0)} с (вкладок: ${workers})${SEED === null ? '' : `, зерно ${SEED}`}, бот: ${PROFILE ? 'по профилю игрока' : 'простой'}`);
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
