// RO Plant Control — remote monitoring & control app for an RO water plant. Developed by PokitBio.
// Demo mode: the plant is simulated on the server, so every phone sees the same live plant.
// Live mode: a 4G PLC gateway pushes readings to /api/device/push and picks up commands from /api/device/commands.
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const VERSION = require('./package.json').version;
const PORT = process.env.PORT || 3000;
const DEVICE_KEY = process.env.DEVICE_KEY || '';

/* ---------------- storage: Postgres (Neon) or a local JSON file ---------------- */
function fileStore() {
  const file = process.env.DATA_FILE || path.join(__dirname, 'data', 'db.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let d = { users: [], kv: {}, log: [], hist: [] };
  try { d = { ...d, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e) {}
  let t; const save = () => { clearTimeout(t); t = setTimeout(() => fs.writeFileSync(file, JSON.stringify(d)), 300); };
  return {
    kind: 'file', async init() {},
    async users() { return d.users; }, async addUser(u) { d.users.push(u); save(); },
    async updUser(id, f) { const u = d.users.find(x => x.id === id); if (u) Object.assign(u, f); save(); },
    async get(k) { return d.kv[k]; }, async set(k, v) { d.kv[k] = v; save(); },
    async addLog(e) { d.log.push(e); if (d.log.length > 3000) d.log.splice(0, d.log.length - 3000); save(); },
    async logs(n) { return d.log.slice(-n).reverse(); },
    async addHist(h) { d.hist.push(h); const cut = Date.now() - 8 * 864e5; d.hist = d.hist.filter(x => x.ts > cut); save(); },
    async hist(since) { return d.hist.filter(x => x.ts >= since); },
  };
}
function pgStore() {
  const { Pool } = require('pg');
  const url = process.env.DATABASE_URL;
  // SSL for hosted databases (Neon); none for localhost. Same handling as the TradeBook apps.
  const host = (url.match(/@([^:/?]+)/) || [])[1] || '';
  const needSsl = !/^(localhost|127\.0\.0\.1)$/.test(host) && host.includes('.');
  const pool = new Pool({ connectionString: url.replace(/[?&](sslmode|channel_binding)=[^&]*/g, ''), ssl: needSsl ? { rejectUnauthorized: false } : false, max: 4 });
  const q = (s, p) => pool.query(s, p);
  return {
    kind: 'postgres',
    async init() {
      await q(`create table if not exists ro_users (id text primary key, data jsonb not null)`);
      await q(`create table if not exists ro_kv (k text primary key, v jsonb)`);
      await q(`create table if not exists ro_log (id bigserial primary key, ts bigint not null, data jsonb not null)`);
      await q(`create table if not exists ro_hist (ts bigint primary key, data jsonb not null)`);
    },
    async users() { return (await q('select data from ro_users')).rows.map(r => r.data); },
    async addUser(u) { await q('insert into ro_users (id, data) values ($1, $2)', [u.id, u]); },
    async updUser(id, f) { await q(`update ro_users set data = data || $2::jsonb where id = $1`, [id, JSON.stringify(f)]); },
    async get(k) { const r = await q('select v from ro_kv where k = $1', [k]); return r.rows[0] ? r.rows[0].v : undefined; },
    async set(k, v) { await q('insert into ro_kv (k, v) values ($1, $2) on conflict (k) do update set v = $2', [k, JSON.stringify(v)]); },
    async addLog(e) { await q('insert into ro_log (ts, data) values ($1, $2)', [e.ts, e]); },
    async logs(n) { return (await q('select data from ro_log order by id desc limit $1', [n])).rows.map(r => r.data); },
    async addHist(h) { await q('insert into ro_hist (ts, data) values ($1, $2) on conflict do nothing', [h.ts, h]); await q('delete from ro_hist where ts < $1', [Date.now() - 8 * 864e5]); },
    async hist(since) { return (await q('select data from ro_hist where ts >= $1 order by ts', [since])).rows.map(r => r.data); },
  };
}
const store = process.env.DATABASE_URL ? pgStore() : fileStore();

/* ---------------- logins ---------------- */
const hashPin = (pin, salt = crypto.randomBytes(16).toString('hex')) => salt + ':' + crypto.scryptSync(String(pin), salt, 32).toString('hex');
const checkPin = (pin, h) => { const [salt, x] = String(h).split(':'); const y = crypto.scryptSync(String(pin), salt, 32).toString('hex'); return x && crypto.timingSafeEqual(Buffer.from(x), Buffer.from(y)); };
const weakPin = p => !/^\d{4,8}$/.test(p) || /^(\d)\1+$/.test(p) || '0123456789012'.includes(p) || '9876543210987'.includes(p);
let SECRET = process.env.SECRET || '';
const sign = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
const makeToken = u => { const b = Buffer.from(JSON.stringify({ id: u.id, tv: u.tv || 0, exp: Date.now() + 30 * 864e5 })).toString('base64url'); return b + '.' + sign(b); };
const ROLES = { owner: 'Owner', operator: 'Operator', viewer: 'Viewer' };
let USERS = [];
async function auth(req, res, next) {
  const t = String(req.headers.authorization || '').replace('Bearer ', ''); const [b, s] = t.split('.');
  if (!b || !s || sign(b) !== s) return res.status(401).json({ error: 'Please log in' });
  let p; try { p = JSON.parse(Buffer.from(b, 'base64url').toString()); } catch (e) { return res.status(401).json({ error: 'Please log in' }); }
  const u = USERS.find(x => x.id === p.id); if (!u || !u.active || (u.tv || 0) !== p.tv || p.exp < Date.now()) return res.status(401).json({ error: 'Session ended, log in again' });
  req.user = u; next();
}
const need = (...roles) => (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Your login cannot do this' });
const fails = new Map(); // username → { n, until }

/* ---------------- the plant ---------------- */
const EQ = ['feed', 'ro', 'd1', 'd2', 'd3', 'flush', 'uv', 'oz'];
const EQ_NAME = { feed: 'Feed pump', ro: 'High-pressure pump', d1: 'Dosing pump 1', d2: 'Dosing pump 2', d3: 'Dosing pump 3', flush: 'Flushing valve', uv: 'UV sterilizer', oz: 'Ozone generator' };
const DEF_SET = { plantName: 'RO Water Plant', rawStop: 10, rawStart: 25, pureStart: 70, pureFull: 95, tdsAlarm: 300, hpLimit: 15, flushSec: 20, alertPhones: '0300-0000000', cartridgeChanged: '2026-11-27', cartridgeDays: 30, cleaningDue: '2027-01-15' };
let SET = { ...DEF_SET };
const S = { mode: 'auto', estop: false, phase: true, inflow: true, on: Object.fromEntries(EQ.map(k => [k, false])), raw: 62, pure: 72, tds: 160, ph: 7.1, feedP: 0, hp: 0, wp: 0, pf: 0, wf: 0, volt: 408, amp: 0,
  prodDay: '', prod: 0, runH: 1287.4, flushLeft: 0, lastFlush: Date.now() - 41 * 60e3, f: { tds: 0, hp: 0, raw: 0 }, source: 'sim', lastPush: 0, updated: Date.now() };
const sent = {}; // which alarms are active, so each alert is sent once
const cmdQueue = []; // commands waiting for a real gateway
async function log(kind, text, by) { const e = { ts: Date.now(), kind, text, by: by || 'Plant' }; await store.addLog(e).catch(() => {}); return e; }
function alarm(key, on, text, okText) {
  if (on && !sent[key]) { sent[key] = 1; log('bad', text + ` · WhatsApp sent to ${SET.alertPhones}`); }
  else if (!on && sent[key]) { delete sent[key]; if (okText) log('ok', okText); }
}
const allOff = () => EQ.forEach(k => S.on[k] = false);
function blocked(k) {
  if (S.estop) return 'Emergency stop is pressed';
  if (!S.phase) return 'No power: phase failure';
  if (k === 'feed' && S.raw < SET.rawStop) return 'Raw water tank is too low';
  if (k === 'ro' && !S.on.feed) return 'Start the feed pump first';
  if (k === 'ro' && S.f.hp) return 'Membrane pressure too high';
  if (['d1', 'd2', 'd3'].includes(k) && !S.on.feed) return 'Dosing runs only with the feed pump';
  return '';
}
function autoLogic() {
  if (S.mode !== 'auto' || S.estop || !S.phase) return;
  if (S.flushLeft > 0) { S.on.flush = true; S.on.ro = false; S.on.feed = true; S.on.d1 = S.on.d2 = S.on.d3 = false; return; }
  const ok = S.raw > SET.rawStop && !S.f.hp && !S.f.tds;
  const start = ok && S.pure < SET.pureStart && S.raw > SET.rawStart;
  if (S.on.ro && (!ok || S.pure >= SET.pureFull)) {
    S.on.ro = false; S.on.d1 = S.on.d2 = S.on.d3 = false; S.on.uv = false;
    if (S.pure >= SET.pureFull) { S.flushLeft = SET.flushSec; log('info', 'Pure water tank full: RO stopped, flushing membranes'); }
  } else if (!S.on.ro && start) { S.on.feed = S.on.ro = S.on.d1 = S.on.d2 = S.on.d3 = S.on.uv = true; log('info', 'Pure tank at ' + Math.round(S.pure) + '%: RO started'); }
  if (!S.on.ro && S.flushLeft <= 0) S.on.feed = false;
  S.on.oz = S.pure > 5;
}
function simTick() {
  const on = S.on, r = (a, b) => a + Math.random() * (b - a);
  autoLogic();
  if (S.inflow) S.raw = Math.min(100, S.raw + 0.35);
  if (on.feed) S.raw = Math.max(0, S.raw - 0.55);
  if (on.ro) S.pure = Math.min(100, S.pure + 0.45);
  S.pure = Math.max(0, S.pure - 0.22); // bottles being filled
  if (S.raw < SET.rawStop && (on.feed || on.ro)) { allOff(); }
  alarm('raw', S.raw < SET.rawStop, 'Raw water tank empty: pumps stopped to protect them', 'Raw water tank refilling');
  if (S.f.hp > 0) { S.f.hp--; on.ro = false; }
  if (S.f.tds > 0) S.f.tds--;
  if (S.f.raw > 0) { S.f.raw--; S.inflow = S.f.raw === 0; }
  S.feedP = on.feed ? r(2.6, 3.0) : 0;
  S.hp = S.f.hp ? r(16.6, 17.0) : on.ro ? r(10.2, 10.9) : 0;
  S.wp = on.ro ? S.hp - r(0.6, 0.9) : 0;
  S.pf = on.ro ? r(52, 57) : 0; S.wf = on.ro ? r(28, 32) : on.flush ? r(60, 70) : 0;
  S.tds = S.f.tds ? r(330, 350) : on.ro ? r(150, 178) : S.tds;
  S.ph = on.d3 ? r(7.0, 7.3) : r(6.6, 6.9);
  S.volt = S.phase ? Math.round(r(404, 412)) : 0;
  S.amp = (on.feed ? 3.2 : 0) + (on.ro ? 6.4 : 0) + (on.uv ? 0.4 : 0) + (on.oz ? 0.5 : 0) + (on.d1 + on.d2 + on.d3) * 0.15;
  alarm('hp', S.hp > SET.hpLimit, `Membrane pressure ${S.hp.toFixed(1)} bar (limit ${SET.hpLimit}): RO pump stopped`, 'Membrane pressure normal');
  alarm('tds', S.tds > SET.tdsAlarm, `Product TDS ${Math.round(S.tds)} µS/cm, above ${SET.tdsAlarm}: RO stopped`, 'TDS back to normal');
  if (on.ro) { S.prod += S.pf / 60; S.runH += 1 / 3600; }
  if (S.flushLeft > 0) { S.flushLeft--; if (!S.flushLeft) { on.flush = false; S.lastFlush = Date.now(); log('ok', 'Membrane flush finished'); } }
}
function dayKey(t = Date.now()) { const d = new Date(t + 5 * 36e5); return d.toISOString().slice(0, 10); } // Pakistan time
let lastHist = 0;
async function tick() {
  if (S.source === 'device' && Date.now() - S.lastPush > 120e3) { S.source = 'sim'; log('bad', 'Gateway offline for 2 minutes: showing simulation'); }
  if (S.source === 'sim') simTick();
  const dk = dayKey(); if (S.prodDay !== dk) { if (S.prodDay) { const days = (await store.get('days')) || {}; days[S.prodDay] = Math.round(S.prod); await store.set('days', days); } S.prodDay = dk; S.prod = 0; }
  S.updated = Date.now();
  if (Date.now() - lastHist >= 60e3) { lastHist = Date.now(); store.addHist({ ts: lastHist, tds: +S.tds.toFixed(0), ph: +S.ph.toFixed(2), hp: +S.hp.toFixed(1), raw: Math.round(S.raw), pure: Math.round(S.pure), pf: Math.round(S.pf), ro: S.on.ro ? 1 : 0 }).catch(() => {}); store.set('plant', S).catch(() => {}); }
}

async function command(c, user) {
  const by = user.name;
  if (c.action === 'estop') {
    S.estop = !S.estop; if (S.estop) { allOff(); await log('bad', 'EMERGENCY STOP pressed: all machines stopped', by); } else { S.mode = 'off'; await log('ok', 'Emergency stop reset. Plant in Off mode', by); }
  } else if (c.action === 'mode') {
    if (S.estop) return 'Reset the emergency stop first';
    if (!['auto', 'off', 'manual'].includes(c.mode)) return 'Unknown mode';
    S.mode = c.mode; if (c.mode === 'off') allOff(); await log('info', `Mode changed to ${c.mode[0].toUpperCase() + c.mode.slice(1)}`, by);
  } else if (c.action === 'toggle') {
    const k = c.key; if (!EQ.includes(k)) return 'Unknown machine';
    if (S.mode !== 'manual') return 'Switch to Manual to run machines by hand';
    if (S.on[k]) { S.on[k] = false; if (k === 'feed') S.on.ro = S.on.d1 = S.on.d2 = S.on.d3 = false; await log('info', `${EQ_NAME[k]} stopped`, by); }
    else { const b = blocked(k); if (b) return 'Not started: ' + b; S.on[k] = true; if (k === 'flush') S.flushLeft = SET.flushSec; await log('info', `${EQ_NAME[k]} started`, by); }
  } else if (c.action === 'flush') {
    if (S.estop || !S.phase) return 'Plant is stopped'; S.flushLeft = SET.flushSec; S.on.flush = true; await log('info', 'Membrane flush started', by);
  } else if (c.action === 'fault') { // demo tools
    if (user.role !== 'owner') return 'Only the owner can use demo tools';
    if (c.f === 'raw') { S.raw = Math.min(S.raw, SET.rawStop - 3); S.f.raw = 20; S.inflow = false; }
    else if (c.f === 'tds') S.f.tds = 25;
    else if (c.f === 'hp') S.f.hp = 12;
    else if (c.f === 'phase') { S.phase = false; allOff(); await log('bad', `Power: phase failure on Line 2. All machines stopped · WhatsApp sent to ${SET.alertPhones}`); setTimeout(() => { S.phase = true; log('ok', 'Power back on all 3 lines'); }, 15000); }
  } else return 'Unknown command';
  if (S.source === 'device') cmdQueue.push({ id: crypto.randomUUID(), ts: Date.now(), ...c, by });
  return '';
}

/* ---------------- web ---------------- */
const app = express();

// JOBS_ON_DEMAND=true (laptop hosting): background jobs only run while someone is using the app,
// so the database (Neon) can go to sleep when nobody is. Health checks don't count as use.
const ON_DEMAND = process.env.JOBS_ON_DEMAND === 'true';
let lastSeen = Date.now();
app.use((req, _res, next) => { if (!/^\/(health|api\/ping)\b/.test(req.path)) lastSeen = Date.now(); next(); });
const inUse = () => !ON_DEMAND || Date.now() - lastSeen < 10 * 60e3;
app.disable('x-powered-by');
app.use(express.json({ limit: '50kb' }));
app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('X-Frame-Options', 'DENY'); if (req.headers['x-forwarded-proto'] === 'http') return res.redirect(301, 'https://' + req.headers.host + req.url); next(); });
const wrap = f => (req, res, next) => Promise.resolve(f(req, res, next)).catch(next);
const pub = u => ({ id: u.id, name: u.name, username: u.username, role: u.role, active: u.active });

app.get('/health', (req, res) => res.json({ ok: true, version: VERSION }));
app.get('/api/brand', (req, res) => res.json({ plantName: SET.plantName, version: VERSION }));
app.post('/api/login', wrap(async (req, res) => {
  const un = String(req.body.username || '').trim().toLowerCase(), pin = String(req.body.pin || '');
  const f = fails.get(un); if (f && f.until > Date.now()) return res.status(429).json({ error: 'Too many wrong PINs. Try again in 15 minutes' });
  const u = USERS.find(x => x.username === un && x.active);
  if (!u || !checkPin(pin, u.pin)) { const n = (f && f.until < Date.now() ? 0 : (f ? f.n : 0)) + 1; fails.set(un, { n, until: n >= 5 ? Date.now() + 15 * 60e3 : 0 }); return res.status(401).json({ error: 'Wrong username or PIN' }); }
  fails.delete(un); await log('info', 'Logged in', u.name);
  res.json({ token: makeToken(u), user: pub(u) });
}));
app.post('/api/pin', auth, wrap(async (req, res) => {
  const { old, pin } = req.body; if (!checkPin(old, req.user.pin)) return res.status(400).json({ error: 'Current PIN is wrong' });
  if (weakPin(String(pin))) return res.status(400).json({ error: 'Use 4–8 digits, not easy ones like 1234 or 0000' });
  const tv = (req.user.tv || 0) + 1; await store.updUser(req.user.id, { pin: hashPin(pin), tv }); Object.assign(req.user, { pin: hashPin(pin), tv });
  res.json({ token: makeToken(req.user) });
}));
app.get('/api/state', auth, wrap(async (req, res) => {
  const days = (await store.get('days')) || {};
  res.json({ s: { ...S, on: S.on, f: undefined }, set: SET, logs: await store.logs(40), today: Math.round(S.prod), days, device: !!DEVICE_KEY });
}));
app.post('/api/cmd', auth, need('owner', 'operator'), wrap(async (req, res) => { const err = await command(req.body || {}, req.user); if (err) return res.status(400).json({ error: err }); res.json({ ok: true }); }));
app.get('/api/history', auth, wrap(async (req, res) => { const h = Math.min(168, Math.max(1, +req.query.hours || 24)); res.json(await store.hist(Date.now() - h * 36e5)); }));
app.get('/api/logs', auth, wrap(async (req, res) => res.json(await store.logs(300))));
app.post('/api/settings', auth, need('owner'), wrap(async (req, res) => {
  const b = req.body || {}; const n = {};
  for (const k of Object.keys(DEF_SET)) if (b[k] !== undefined) n[k] = typeof DEF_SET[k] === 'number' ? Number(b[k]) : String(b[k]).slice(0, 120);
  for (const k of Object.keys(n)) if (typeof DEF_SET[k] === 'number' && !(n[k] >= 0 && n[k] <= 10000)) return res.status(400).json({ error: 'Check the number for ' + k });
  if ((n.rawStop ?? SET.rawStop) >= (n.rawStart ?? SET.rawStart)) return res.status(400).json({ error: 'Raw tank start level must be above the stop level' });
  if ((n.pureStart ?? SET.pureStart) >= (n.pureFull ?? SET.pureFull)) return res.status(400).json({ error: 'Pure tank start level must be below the full level' });
  SET = { ...SET, ...n }; await store.set('settings', SET); await log('info', 'Settings changed', req.user.name); res.json({ ok: true, set: SET });
}));
app.get('/api/users', auth, need('owner'), wrap(async (req, res) => res.json(USERS.map(pub))));
app.post('/api/users', auth, need('owner'), wrap(async (req, res) => {
  const { name, username, pin, role } = req.body || {}; const un = String(username || '').trim().toLowerCase();
  if (!name || !/^[a-z0-9._-]{3,20}$/.test(un)) return res.status(400).json({ error: 'Enter a name and a username (3–20 letters or numbers)' });
  if (USERS.some(u => u.username === un)) return res.status(400).json({ error: 'That username is taken' });
  if (!ROLES[role]) return res.status(400).json({ error: 'Choose a role' }); if (weakPin(String(pin))) return res.status(400).json({ error: 'Use a 4–8 digit PIN that is not easy to guess' });
  const u = { id: 'u_' + crypto.randomBytes(5).toString('hex'), name: String(name).slice(0, 40), username: un, role, pin: hashPin(pin), active: true, tv: 0 };
  await store.addUser(u); USERS.push(u); await log('info', `Login added: ${u.name} (${ROLES[role]})`, req.user.name); res.json(pub(u));
}));
app.post('/api/users/:id/active', auth, need('owner'), wrap(async (req, res) => {
  const u = USERS.find(x => x.id === req.params.id); if (!u || u.id === req.user.id) return res.status(400).json({ error: 'Not allowed' });
  u.active = !!req.body.active; u.tv = (u.tv || 0) + 1; await store.updUser(u.id, { active: u.active, tv: u.tv }); res.json(pub(u));
}));

/* ---- 4G PLC gateway (live mode) ---- */
const devAuth = (req, res, next) => DEVICE_KEY && req.headers['x-device-key'] === DEVICE_KEY ? next() : res.status(401).json({ error: 'Bad device key' });
app.post('/api/device/push', devAuth, (req, res) => {
  const b = req.body || {}; S.source = 'device'; S.lastPush = Date.now();
  ['raw', 'pure', 'tds', 'ph', 'feedP', 'hp', 'wp', 'pf', 'wf', 'volt', 'amp'].forEach(k => { if (typeof b[k] === 'number') S[k] = b[k]; });
  if (b.on && typeof b.on === 'object') EQ.forEach(k => { if (k in b.on) S.on[k] = !!b.on[k]; });
  if (typeof b.prodLitres === 'number') S.prod = b.prodLitres;
  res.json({ ok: true, commands: cmdQueue.splice(0) });
});
app.get('/api/device/commands', devAuth, (req, res) => res.json(cmdQueue.splice(0)));

app.use(express.static(path.join(__dirname, 'public'), { setHeaders: (res, p) => { if (/index\.html$|sw\.js$/.test(p)) res.setHeader('Cache-Control', 'no-cache'); } }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'Server error' }); });

/* ---------------- boot ---------------- */
(async () => {
  await store.init();
  if (!SECRET) { SECRET = await store.get('secret'); if (!SECRET) { SECRET = crypto.randomBytes(32).toString('hex'); await store.set('secret', SECRET); } }
  USERS = await store.users();
  if (!USERS.length) {
    for (const u of [{ id: 'u_owner', name: 'Owner', username: 'owner', pin: '5791', role: 'owner' }, { id: 'u_op', name: 'Plant operator', username: 'operator', pin: '3862', role: 'operator' }, { id: 'u_view', name: 'Partner (view only)', username: 'viewer', pin: '4927', role: 'viewer' }]) {
      const x = { ...u, pin: hashPin(u.pin), active: true, tv: 0 }; await store.addUser(x); USERS.push(x);
    }
    console.log('Demo logins: owner/5791, operator/3862, viewer/4927');
  }
  SET = { ...DEF_SET, ...((await store.get('settings')) || {}) };
  const saved = await store.get('plant'); if (saved) { Object.assign(S, { ...saved, f: { tds: 0, hp: 0, raw: 0 }, phase: true, inflow: true, source: 'sim' }); }
  if (!(await store.get('seeded'))) { // a week of history so the reports are not empty on day one
    const days = {}; for (let i = 7; i >= 1; i--) days[dayKey(Date.now() - i * 864e5)] = Math.round(14000 + Math.random() * 5000);
    await store.set('days', days);
    for (let t = Date.now() - 24 * 36e5; t < Date.now(); t += 10 * 60e3) { const w = Math.sin(t / 36e5 * 1.3), ro = w > -0.2 ? 1 : 0; await store.addHist({ ts: t, tds: ro ? Math.round(155 + 12 * Math.sin(t / 7e6) + Math.random() * 8) : 0, ph: +(7.1 + Math.random() * 0.15).toFixed(2), hp: ro ? 10.5 : 0, raw: Math.round(58 - 22 * w + Math.random() * 3), pure: Math.round(80 + 13 * Math.sin(t / 36e5 * 1.3 - 1) + Math.random() * 2), pf: ro ? 54 : 0, ro }); }
    S.prod = 6400; S.prodDay = dayKey(); await store.set('seeded', true); await log('ok', 'Plant connected: PLC online over 4G');
  }
  setInterval(() => { if (inUse()) tick().catch(e => console.error(e)); }, 1000); // plant simulation runs while someone is watching
  app.listen(PORT, () => console.log(`RO Plant Control v${VERSION} on :${PORT} using ${store.kind}`));
  const selfUrl = process.env.RENDER_EXTERNAL_URL; // keep Render's free plan awake
  if (selfUrl && process.env.KEEP_AWAKE !== 'false') setInterval(() => fetch(selfUrl + '/health').catch(() => {}), 10 * 60e3);
})().catch(e => { console.error(e); process.exit(1); });
