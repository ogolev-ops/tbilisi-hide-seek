// Профиль игрока по записям партий: где ставит пин, какие вопросы задаёт на каждой стадии, как ищет.
// Запуск:  node tools/profile.js <папка с записями .json> <куда записать профиль.json>
// В профиле только доли и средние, без мест и времени конкретных партий.
const path = require('path');
const fs = require('fs');
const { openGame } = require('./page');

const [dir, out] = process.argv.slice(2);
if (!dir || !out) { console.log('node tools/profile.js <папка с записями> <профиль.json>'); process.exit(1); }

const records = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => {
  const d = JSON.parse(fs.readFileSync(path.join(dir, f)));
  const game = d.game || {};
  return { kind: d.kind || (game.real ? 'real' : 'screen'), stop: d.stop, spot: d.spot, questions: d.questions || [], searches: Array.isArray(game.searches) ? game.searches.length : (d.searches || 0), spotted: Boolean(game.spotted) };
}).filter((r) => r.spot && r.questions.length);

// Разбор в странице игры: для каждого вопроса — стадия (сколько осталось), где задан, что за вопрос
function analyse(records) {
  const STAGE = (km2) => (km2 > 10 ? 'far' : km2 > 1 ? 'mid' : 'end');
  const placeOf = (p) => {
    const m = nearestMetro(p);
    if (planar(p, [m.lat, m.lng]) <= 150) return 'metro';
    if (BUS_ROUTES_AT.some(([lat, lng]) => planar(p, [lat, lng]) <= 80)) return 'stop';
    return 'free';
  };
  const rows = [];
  records.forEach((rec) => {
    seek = { ...newSeek(), game: { key: btoa(`p:${rec.stop}:${rec.spot[0]}:${rec.spot[1]}`), zone: true, access: true, at: [0, 0], clock: 0, searches: [], status: 'play', curses: [], log: [], reveal: [] } };
    let prev = null;
    rec.questions.forEach((q, i) => {
      seek.questions = rec.questions.slice(0, i).map((x) => ({ ...x }));
      const { stops } = remainingStops();
      const km2 = zoneArea(stops.length);
      const at = q.type === 'thermo' ? q.b : q.p;
      const row = { kind: rec.kind, stage: STAGE(km2), type: q.type, place: placeOf(q.type === 'thermo' ? q.a : at), same: Boolean(prev && planar(prev, q.type === 'thermo' ? q.a : at) < 30), move: prev ? planar(prev, q.type === 'thermo' ? q.a : at) : null };
      if (q.type === 'radar') {
        const d = stops.map((s) => planar(q.p, [s[1], s[2]])).sort((a, b) => a - b);
        row.ratio = q.r / Math.max(50, d[Math.floor(d.length / 2)]);
      }
      if (q.type === 'thermo') row.d = q.d;
      rows.push(row);
      prev = at;
    });
  });
  return rows;
}

(async () => {
  const { page, close } = await openGame();
  const rows = await page.evaluate(`(${analyse.toString()})(${JSON.stringify(records)})`);
  await close();
  const profile = { made: new Date().toISOString().slice(0, 10), games: records.length, questions: rows.length, kinds: {} };
  ['screen', 'real'].forEach((kind) => {
    const mine = rows.filter((r) => r.kind === kind);
    if (!mine.length) return;
    const share = (list, key) => {
      const c = {};
      list.forEach((r) => { c[r[key]] = (c[r[key]] || 0) + 1; });
      Object.keys(c).forEach((k) => { c[k] = Math.round((c[k] / list.length) * 1000) / 1000; });
      return c;
    };
    const stages = {};
    ['far', 'mid', 'end'].forEach((st) => {
      const list = mine.filter((r) => r.stage === st);
      if (!list.length) return;
      const moved = list.filter((r) => !r.same && r.move !== null).map((r) => r.move).sort((a, b) => a - b);
      stages[st] = {
        n: list.length,
        types: share(list, 'type'),
        place: share(list.filter((r) => !r.same), 'place'),
        same: Math.round((list.filter((r) => r.same).length / list.length) * 1000) / 1000,
        move: moved.length ? moved[Math.floor(moved.length / 2)] : null,
        radar: list.filter((r) => r.ratio).map((r) => Math.round(r.ratio * 100) / 100),
        thermo: list.filter((r) => r.d).map((r) => r.d)
      };
    });
    const recs = records.filter((r) => r.kind === kind);
    profile.kinds[kind] = { games: recs.length, stages, searches: recs.reduce((a, r) => a + r.searches, 0) / recs.length };
  });
  fs.writeFileSync(out, JSON.stringify(profile, null, 1));
  console.log(JSON.stringify(profile, null, 1));
})();
