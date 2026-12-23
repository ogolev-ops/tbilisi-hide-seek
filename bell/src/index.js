// Будильник для уведомлений игры. Телефон присылает адрес своей push-подписки и список моментов,
// сервер в эти моменты шлёт на адрес пустой push. Текст уведомления лежит в самом телефоне (sw.js):
// ни места, ни вопроса, ни ответа сервер не знает. Всё отправленное сразу удаляется.
import { DurableObject } from 'cloudflare:workers';

const MAX_TIMES = 12; // моментов у одного телефона
const MAX_ROWS = 5000; // всего в очереди
const MAX_AHEAD = 24 * 3600e3;
const TRIES = 3;
// Слать можно только настоящим службам push, иначе сервером можно было бы дёргать чужие сайты
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.notify\.windows\.com$/];

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const text64 = (value) => b64(new TextEncoder().encode(JSON.stringify(value)));

function pushAddress(value, testHost) {
  if (typeof value !== 'string' || value.length > 1000) return null;
  try {
    const url = new URL(value);
    if (testHost && url.host === testHost) return url.href;
    return url.protocol === 'https:' && !url.port && PUSH_HOSTS.some((h) => h.test(url.hostname)) ? url.href : null;
  } catch {
    return null;
  }
}

export class Bell extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS plan (endpoint TEXT NOT NULL, at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (endpoint, at))');
  }

  // Пара ключей сервера создаётся сама при первом обращении и наружу не выходит
  async keys() {
    if (this.pair) return this.pair;
    this.pair = await this.ctx.blockConcurrencyWhile(async () => {
      let saved = await this.ctx.storage.get('keys');
      if (!saved) {
        const made = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
        saved = { secret: await crypto.subtle.exportKey('jwk', made.privateKey), open: b64(await crypto.subtle.exportKey('raw', made.publicKey)) };
        await this.ctx.storage.put('keys', saved);
      }
      return { open: saved.open, secret: await crypto.subtle.importKey('jwk', saved.secret, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']) };
    });
    return this.pair;
  }

  async openKey() {
    return (await this.keys()).open;
  }

  // Новый список телефона целиком заменяет прежний; пустой — всё отменить
  async plan(endpoint, times) {
    const { sql } = this.ctx.storage;
    sql.exec('DELETE FROM plan WHERE endpoint = ?', endpoint);
    const full = sql.exec('SELECT COUNT(*) AS n FROM plan').one().n + times.length > MAX_ROWS;
    if (!full) times.forEach((at) => sql.exec('INSERT OR IGNORE INTO plan (endpoint, at) VALUES (?, ?)', endpoint, at));
    await this.wind();
    return !full;
  }

  async wind() {
    const { at } = this.ctx.storage.sql.exec('SELECT MIN(at) AS at FROM plan').one();
    if (at === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.max(at, Date.now()));
  }

  async alarm() {
    const { sql } = this.ctx.storage;
    const now = Date.now() + 500;
    const due = sql.exec('SELECT endpoint, MAX(tries) AS tries FROM plan WHERE at <= ? GROUP BY endpoint LIMIT 40', now).toArray();
    due.forEach(({ endpoint }) => sql.exec('DELETE FROM plan WHERE endpoint = ? AND at <= ?', endpoint, now));
    await Promise.all(due.map(async ({ endpoint, tries }) => {
      let status = 0;
      try {
        status = await this.send(endpoint);
      } catch { /* сеть: повторим */ }
      if (status === 404 || status === 410) sql.exec('DELETE FROM plan WHERE endpoint = ?', endpoint);
      else if ((!status || status === 429 || status >= 500) && tries + 1 < TRIES) {
        sql.exec('INSERT OR IGNORE INTO plan (endpoint, at, tries) VALUES (?, ?, ?)', endpoint, Date.now() + 20000 * (tries + 1), tries + 1);
      }
    }));
    await this.wind();
  }

  async send(endpoint) {
    const { open, secret } = await this.keys();
    const claim = `${text64({ typ: 'JWT', alg: 'ES256' })}.${text64({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 6 * 3600, sub: this.env.SITE })}`;
    const sign = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, secret, new TextEncoder().encode(claim));
    const res = await fetch(endpoint, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
      headers: { TTL: '1800', Urgency: 'high', 'Content-Length': '0', Authorization: `vapid t=${claim}.${b64(sign)}, k=${open}` }
    });
    if (res.status >= 400) console.log('push', new URL(endpoint).host, res.status);
    return res.status;
  }
}

export default {
  async fetch(request, env) {
    const site = new URL(env.SITE).origin;
    const origin = request.headers.get('Origin');
    const headers = { 'Access-Control-Allow-Origin': site, 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', 'Cache-Control': 'no-store', Vary: 'Origin' };
    const reply = (status, body) => Response.json(body, { status, headers });
    const path = new URL(request.url).pathname;
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const bell = env.BELL.get(env.BELL.idFromName('bell'));
    if (request.method === 'GET' && path === '/key') return reply(200, { key: await bell.openKey() });
    if (request.method === 'GET' && path === '/') return reply(200, { ok: true, what: 'Уведомления Hide + Seek Тбилиси' });
    if (request.method !== 'POST' || path !== '/plan') return reply(404, { error: 'нет такого адреса' });
    if (origin !== site) return reply(403, { error: 'только для игры' });
    const raw = await request.text();
    if (raw.length > 4000) return reply(413, { error: 'слишком много' });
    let body = null;
    try {
      body = JSON.parse(raw);
    } catch { /* ниже */ }
    const endpoint = pushAddress(body && body.endpoint, env.TEST_HOST);
    const now = Date.now();
    if (!endpoint || !Array.isArray(body.times) || body.times.length > MAX_TIMES || !body.times.every((t) => Number.isInteger(t) && t < now + MAX_AHEAD)) return reply(400, { error: 'не понял запрос' });
    const ok = await bell.plan(endpoint, body.times.filter((t) => t > now - 60000));
    return ok ? reply(200, { ok: true }) : reply(503, { error: 'очередь полна' });
  }
};
