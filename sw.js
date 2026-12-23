// Уведомления игры вживую. Страницу не кэширует и запросы не трогает: новые версии игры приходят как раньше.
// Сервер присылает пустой сигнал, а что показать, страница заранее записала сюда, в память браузера
const STORE = 'hs-bell';
const SHELF = new URL('bell-plan', self.registration.scope).href;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

async function onPush() {
  const cache = await caches.open(STORE);
  const saved = await cache.match(SHELF);
  const plan = saved ? await saved.json() : [];
  const now = Date.now() + 5000;
  let due = plan.filter((x) => x.at <= now);
  // Часы телефона отстают от сервера: сигнал про ближайшее
  if (!due.length && plan.length && plan[0].at - now < 300000) due = [plan[0]];
  await cache.put(SHELF, new Response(JSON.stringify(plan.filter((x) => !due.includes(x)))));
  const pages = await self.clients.matchAll({ type: 'window' });
  const open = pages.some((p) => p.visibilityState === 'visible');
  // Игра и так на экране. Safari требует показывать уведомление всегда, поэтому там молчим только звуком
  const forced = due.some((x) => x.show);
  if (open && !forced && !/iPhone|iPad|Macintosh/.test(self.navigator.userAgent)) return;
  const show = due.length ? due : [{ title: 'Hide + Seek Тбилиси', body: 'Есть новости в партии', tag: 'news' }];
  await Promise.all(show.map((x) => self.registration.showNotification(x.title, {
    body: x.body, tag: x.tag, renotify: true, icon: 'apple-touch-icon.png', lang: 'ru',
    ...(open && !forced ? { silent: true } : { vibrate: [200, 100, 200] })
  })));
}
self.addEventListener('push', (event) => event.waitUntil(onPush()));
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((pages) => (pages.length ? pages[0].focus() : self.clients.openWindow('./'))));
});
