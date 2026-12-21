// Профиль игрока по записям партий (buildProfile из index.html): где ставит пин, какие вопросы задаёт на каждой стадии.
// Запуск:  node tools/profile.js <папка с записями .json> <куда записать профиль.json>
// В профиле только доли и средние, без мест и времени конкретных партий. Храните его рядом с записями, не в публичном репозитории.
const path = require('path');
const fs = require('fs');
const { openGame } = require('./page');

const [dir, out] = process.argv.slice(2);
if (!dir || !out) { console.log('node tools/profile.js <папка с записями> <профиль.json>'); process.exit(1); }
const records = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f))));

(async () => {
  const { page, close } = await openGame();
  const profile = await page.evaluate(`buildProfile(${JSON.stringify(records)})`);
  await close();
  fs.writeFileSync(out, JSON.stringify(profile, null, 1));
  console.log(`Профиль: ${profile.games} партий, ${profile.questions} вопросов → ${out}`);
})();
