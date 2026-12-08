/* RO Plant Control — phone app. Developed by PokitBio. */
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const EQ = [
  ['feed', 'Feed pump', 'Raw water to filters'], ['ro', 'High-pressure pump', 'RO pump to membranes'],
  ['d1', 'Dosing pump 1', 'Chlorine (C)'], ['d2', 'Dosing pump 2', 'Antiscalant (S)'], ['d3', 'Dosing pump 3', 'Minerals (M)'],
  ['flush', 'Flushing valve', 'Membrane flush'], ['uv', 'UV sterilizer', 'After membranes'], ['oz', 'Ozone generator', 'Pure water tank'],
];
const ROLE = { owner: 'Owner', operator: 'Operator', viewer: 'View only' };
let sess = null; try { sess = JSON.parse(localStorage.getItem('ro_sess') || 'null'); } catch (e) {}
const ui = { tab: 'live', data: null, hrs: 24, logSeen: '' };
const fmtT = t => new Date(t).toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' });
const fmtDT = t => new Date(t).toLocaleString('en-PK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const n0 = v => Math.round(v).toLocaleString('en-PK');
const can = () => sess && sess.user.role !== 'viewer';
const isOwner = () => sess && sess.user.role === 'owner';

let tT; function toast(t, bad) { let el = document.querySelector('.toast'); if (!el) { el = document.createElement('div'); el.className = 'toast'; document.body.appendChild(el); } el.textContent = t; el.classList.toggle('bad', !!bad); clearTimeout(tT); tT = setTimeout(() => el.remove(), 3500); }
async function api(url, body) {
  const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(sess ? { Authorization: 'Bearer ' + sess.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && sess && url !== '/api/login') { logout(); throw new Error(j.error || 'Please log in'); }
  if (!r.ok) throw new Error(j.error || 'Something went wrong');
  return j;
}
function saveSess() { try { localStorage.setItem('ro_sess', JSON.stringify(sess)); } catch (e) {} }
function logout() { sess = null; try { localStorage.removeItem('ro_sess'); } catch (e) {} ui.data = null; loginView(); }

/* ---------------- login ---------------- */
function loginView() {
  $('app').innerHTML = `<form class="login" id="lf"><img class="logo" src="/icon-192.png" alt=""><h1 style="text-align:center;font-size:34px">RO Plant Control</h1><p class="mute" style="text-align:center;margin:4px 0 16px">Monitor and run your plant from your phone</p>
  <label for="lu">Username</label><input id="lu" autocapitalize="none" autocomplete="username" placeholder="owner">
  <label for="lp">PIN</label><input id="lp" type="password" inputmode="numeric" autocomplete="current-password" placeholder="••••">
  <button class="pri" style="width:100%;margin-top:16px" id="lb">Log in</button>
  <div class="demo" style="margin-top:16px">Demo logins: <b>owner</b> 5791 · <b>operator</b> 3862 · <b>viewer</b> 4927</div>
  <div class="credit mute">Developed by <img src="/pokitbio.png" alt="PokitBio"></div></form>`;
  $('lf').onsubmit = async e => { e.preventDefault(); $('lb').disabled = true;
    try { sess = await api('/api/login', { username: $('lu').value, pin: $('lp').value }); saveSess(); start(); }
    catch (err) { toast(err.message, true); $('lb').disabled = false; } };
}

/* ---------------- shell ---------------- */
const ICON = {
  live: '<path d="M3 12h4l3-8 4 16 3-8h4"/>', machines: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  alerts: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>', reports: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  settings: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
};
const TABS = [['live', 'Live'], ['machines', 'Machines'], ['alerts', 'Alerts'], ['reports', 'Reports'], ['settings', 'Account']];
function shell() {
  $('app').innerHTML = `<header class="top"><div class="in"><div><h1 id="pname">RO Water Plant</h1><div style="opacity:.85;font-size:14px">${esc(sess.user.name)} · ${ROLE[sess.user.role]}</div></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><span class="pill"><span class="dot" id="netDot"></span><span id="netTxt">Connecting…</span></span><span class="pill" id="clock"></span></div></div></header>
    <nav>${TABS.map(([k, l]) => `<button id="t_${k}" onclick="go('${k}')"><svg viewBox="0 0 24 24">${ICON[k]}</svg>${l}</button>`).join('')}</nav>
    <div class="wrap" id="main"></div>`;
}
window.go = t => { ui.tab = t; TABS.forEach(([k]) => $('t_' + k).classList.toggle('act', k === t)); $('main').innerHTML = VIEW[t](); window.scrollTo(0, 0); if (AFTER[t]) AFTER[t](); update(); };

/* ---------------- views ---------------- */
const diagram = `<div class="card diag" aria-label="Plant process diagram"><svg viewBox="0 0 1000 310" role="img" aria-label="Live process diagram">
  <g id="gIn"><path class="pipe" d="M65 14V60"/><path class="flow" d="M65 14V60"/></g><text class="lbs" x="78" y="30">Borewell</text>
  <g id="g1"><path class="pipe" d="M110 220H392"/><path class="flow" d="M110 220H392"/></g>
  <g id="g2"><path class="pipe" d="M392 220H470V118H490M470 168H490"/><path class="flow" d="M392 220H470V118H490M470 168H490"/></g>
  <g id="g3"><path class="pipe" d="M660 118H684V220H840"/><path class="flow" d="M660 118H684V220H840"/></g>
  <g id="gW" class="waste"><path class="pipe" d="M660 168H668V266H985"/><path class="flow" d="M660 168H668V266H985"/></g><text class="lbs" x="925" y="290">Drain</text>
  <g id="gOut"><path class="pipe" d="M940 200H985"/><path class="flow" d="M940 200H985"/></g><text class="lbs" x="944" y="188">Filling</text>
  <rect class="ves" x="20" y="60" width="90" height="170" rx="10"/><rect class="fill" id="rawFill" x="24" y="226" width="82" height="0" rx="6"/>
  <text class="lbl" x="22" y="52">Raw water</text><text class="lbl" id="rawPct" x="65" y="150" text-anchor="middle"></text>
  <g class="pump" id="pFeed"><circle cx="150" cy="220" r="19"/><path d="M143 210L161 220L143 230Z"/></g><text class="lbs" x="150" y="256" text-anchor="middle">Feed pump</text>
  <rect class="ves" x="190" y="78" width="34" height="138" rx="14"/><rect class="ves" x="236" y="78" width="34" height="138" rx="14"/><rect class="ves" x="282" y="78" width="34" height="138" rx="14"/>
  <text class="lbs" x="207" y="70" text-anchor="middle">Sand</text><text class="lbs" x="253" y="70" text-anchor="middle">Carbon</text><text class="lbs" x="299" y="70" text-anchor="middle">Carbon</text>
  <rect class="ves" x="346" y="128" width="30" height="88" rx="6"/><text class="lbs" x="361" y="120" text-anchor="middle">Cartridge</text>
  <path class="pipe" style="stroke-width:3" d="M213 268V224M253 268V224M293 268V224"/>
  <rect class="ves" x="199" y="268" width="28" height="20" rx="4"/><rect class="ves" x="239" y="268" width="28" height="20" rx="4"/><rect class="ves" x="279" y="268" width="28" height="20" rx="4"/>
  <circle class="lamp" id="lD1" cx="213" cy="278" r="5"/><circle class="lamp" id="lD2" cx="253" cy="278" r="5"/><circle class="lamp" id="lD3" cx="293" cy="278" r="5"/>
  <text class="lbs" x="253" y="305" text-anchor="middle">Dosing 1 · 2 · 3</text>
  <g class="pump" id="pRO"><circle cx="430" cy="220" r="21"/><path d="M422 209L442 220L422 231Z"/></g><text class="lbs" x="430" y="258" text-anchor="middle">High-pressure</text>
  <rect class="ves" x="490" y="105" width="170" height="26" rx="13"/><rect class="ves" x="490" y="155" width="170" height="26" rx="13"/>
  <text class="lbl" x="575" y="96" text-anchor="middle">RO membranes</text><text class="lbs" x="575" y="205" text-anchor="middle" id="hpTxt"></text>
  <rect class="ves" x="706" y="208" width="56" height="24" rx="12"/><circle class="lamp" id="lUV" cx="734" cy="220" r="5"/><text class="lbs" x="734" y="200" text-anchor="middle">UV</text>
  <rect class="ves" x="776" y="198" width="44" height="44" rx="6"/><circle class="lamp" id="lOz" cx="798" cy="220" r="5"/><text class="lbs" x="798" y="190" text-anchor="middle">Ozone</text>
  <rect class="ves" x="840" y="60" width="100" height="170" rx="10"/><rect class="fill" id="pureFill" x="844" y="226" width="92" height="0" rx="6"/>
  <text class="lbl" x="842" y="52">Pure water</text><text class="lbl" id="purePct" x="890" y="150" text-anchor="middle"></text>
  <g id="flushG"><path class="pipe" style="stroke-width:4" d="M520 131V146"/><path class="flow" style="stroke-width:3" d="M520 131V146"/></g><text class="lbs" x="528" y="148" id="flushTxt"></text>
</svg></div>`;
const VIEW = {
  live: () => `<div class="demo" id="demoNote">Demo: the plant is simulated on the server. When the 4G gateway is connected, the same screens show the real plant.</div>${diagram}
    <div class="grid2"><div class="card"><h2>Plant mode</h2><div class="modes" role="group" aria-label="Plant mode">
      <button id="mAuto" onclick="cmd({action:'mode',mode:'auto'})">Auto</button><button id="mOff" onclick="cmd({action:'mode',mode:'off'})">Off</button><button id="mMan" onclick="cmd({action:'mode',mode:'manual'})">Manual</button></div>
      <button class="estop" id="estop" onclick="cmd({action:'estop'})">Emergency stop</button>
      <p style="font-weight:600;margin:12px 0 0" id="stateTxt"></p><p class="mute" style="margin:2px 0 10px" id="stateSub"></p>
      <button id="flushBtn" onclick="cmd({action:'flush'})">Flush membranes now</button></div>
      <div class="card"><h2>Live readings</h2><div class="rd" id="readings"></div></div></div>
    <div class="card"><h2>Today and maintenance</h2><div class="rd" id="maint" style="grid-template-columns:repeat(auto-fill,minmax(200px,1fr))"></div></div>
    <div class="grid2"><div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline"><h2>Latest alerts</h2><button style="min-height:36px" onclick="go('alerts')">See all</button></div><ul class="alerts" id="miniLog"></ul></div>
    ${isOwner() ? `<div class="card"><h2>Demo tools</h2><p class="mute" style="margin-top:0">Make a fault happen, as it would at the plant, and watch the app react and send the alert.</p>
      <div class="chips"><button onclick="cmd({action:'fault',f:'raw'})">Raw tank empty</button><button onclick="cmd({action:'fault',f:'tds'})">High TDS</button><button onclick="cmd({action:'fault',f:'phase'})">Phase failure</button><button onclick="cmd({action:'fault',f:'hp'})">Membrane pressure high</button></div></div>` : ''}</div>`,
  machines: () => `<div class="card"><div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px;align-items:baseline"><h2>Machines</h2><span class="mute" id="swNote"></span></div>
    <div class="sw" id="switches"></div></div>
    <div class="card"><h2>Safety cut-offs</h2><p class="mute" style="margin:0">These always apply, from the phone or at the panel: the high-pressure pump runs only with the feed pump; pumps stop when the raw tank is low; the RO pump stops if membrane pressure or TDS goes above the limit; dosing runs only with water flowing. The panel's own switches and emergency stop still work without internet.</p></div>`,
  alerts: () => `<div class="card"><h2>Alerts and activity</h2><p class="mute" style="margin-top:0">Every alarm, command and login, with who did it.</p><ul class="alerts" id="fullLog"><li class="mute">Loading…</li></ul></div>`,
  reports: () => `<div class="chips"><button id="h24" onclick="setHrs(24)">Last 24 hours</button><button id="h168" onclick="setHrs(168)">Last 7 days</button></div>
    <div class="card"><h2>Water produced per day</h2><div class="bars" id="prodBars"></div></div>
    <div class="grid2"><div class="card"><h2>Product TDS</h2><div class="mute">µS/cm · red line is the alarm limit</div><div class="fig"><svg id="cTds"></svg></div></div>
    <div class="card"><h2>Tank levels</h2><div class="mute"><span style="color:var(--steel)">■</span> raw water &nbsp; <span style="color:var(--water)">■</span> pure water (%)</div><div class="fig"><svg id="cTank"></svg></div></div></div>
    <div class="card"><h2>Summary</h2><div class="rd" id="sumBox" style="grid-template-columns:repeat(auto-fill,minmax(190px,1fr))"></div></div>`,
  settings: () => {
    const s = ui.data ? ui.data.set : {};
    const num = (k, l, u) => `<div><label for="s_${k}">${l}${u ? ` (${u})` : ''}</label><input id="s_${k}" type="number" inputmode="decimal" value="${esc(s[k])}"></div>`;
    return `${isOwner() ? `<div class="card"><h2>Plant settings</h2><p class="mute" style="margin-top:0">Auto mode uses these levels. In live mode they are sent to the PLC.</p>
      <label for="s_plantName">Plant name</label><input id="s_plantName" value="${esc(s.plantName)}">
      <div class="f2">${num('rawStop', 'Raw tank: stop pumps below', '%')}${num('rawStart', 'Raw tank: allow start above', '%')}${num('pureStart', 'Pure tank: start RO below', '%')}${num('pureFull', 'Pure tank: full, stop RO at', '%')}
      ${num('tdsAlarm', 'TDS alarm above', 'µS/cm')}${num('hpLimit', 'Membrane pressure limit', 'bar')}${num('flushSec', 'Flush time', 'seconds')}${num('cartridgeDays', 'Change cartridge every', 'days')}</div>
      <div class="f2"><div><label for="s_cartridgeChanged">Cartridge last changed</label><input id="s_cartridgeChanged" type="date" value="${esc(s.cartridgeChanged)}"></div><div><label for="s_cleaningDue">Membrane cleaning due</label><input id="s_cleaningDue" type="date" value="${esc(s.cleaningDue)}"></div></div>
      <label for="s_alertPhones">WhatsApp numbers for alerts</label><input id="s_alertPhones" value="${esc(s.alertPhones)}" placeholder="0300-1234567, 0321-7654321">
      <button class="pri" style="margin-top:14px" onclick="saveSet()">Save settings</button></div>
      <div class="card"><h2>Logins</h2><div id="users" class="mute">Loading…</div>
      <h2 style="margin-top:16px;font-size:19px">Add a login</h2><div class="f2"><div><label for="nu_n">Name</label><input id="nu_n" placeholder="e.g. Night operator"></div><div><label for="nu_u">Username</label><input id="nu_u" autocapitalize="none" placeholder="e.g. night"></div>
      <div><label for="nu_p">PIN</label><input id="nu_p" inputmode="numeric" placeholder="4–8 digits"></div><div><label for="nu_r">Role</label><select id="nu_r"><option value="operator">Operator: can control the plant</option><option value="viewer">View only</option><option value="owner">Owner: everything</option></select></div></div>
      <button style="margin-top:12px" onclick="addUser()">Add login</button></div>` : ''}
      <div class="card"><h2>My account</h2><p style="margin-top:0">${esc(sess.user.name)} · <b>${ROLE[sess.user.role]}</b></p>
      <div class="f2"><div><label for="pin0">Current PIN</label><input id="pin0" type="password" inputmode="numeric"></div><div><label for="pin1">New PIN</label><input id="pin1" type="password" inputmode="numeric"></div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button onclick="changePin()">Change PIN</button><button onclick="logout()">Log out</button>${ui.inst ? '<button onclick="install()">Install app on this phone</button>' : ''}</div></div>
      <p class="credit mute">Developed by <img src="/pokitbio.png" alt="PokitBio"> · <a href="https://pokitbio.com" style="color:var(--blue)">pokitbio.com</a></p>`;
  },
};
const AFTER = {
  alerts: loadLogs,
  reports: loadReports,
  settings: () => { if (isOwner()) loadUsers(); },
};

/* ---------------- actions ---------------- */
window.cmd = async c => { if (!can()) { toast('Your login is view only', true); return; }
  try { await api('/api/cmd', c); await poll(); } catch (e) { toast(e.message, true); } };
window.setHrs = h => { ui.hrs = h; loadReports(); };
window.saveSet = async () => { const b = {}; document.querySelectorAll('[id^=s_]').forEach(i => b[i.id.slice(2)] = i.value);
  try { const j = await api('/api/settings', b); ui.data.set = j.set; toast('Settings saved'); } catch (e) { toast(e.message, true); } };
window.changePin = async () => { try { const j = await api('/api/pin', { old: $('pin0').value, pin: $('pin1').value }); sess.token = j.token; saveSess(); $('pin0').value = $('pin1').value = ''; toast('PIN changed'); } catch (e) { toast(e.message, true); } };
window.logout = logout;
window.addUser = async () => { try { await api('/api/users', { name: $('nu_n').value, username: $('nu_u').value, pin: $('nu_p').value, role: $('nu_r').value }); ['nu_n', 'nu_u', 'nu_p'].forEach(i => $(i).value = ''); toast('Login added'); loadUsers(); } catch (e) { toast(e.message, true); } };
window.setActive = async (id, a) => { try { await api(`/api/users/${id}/active`, { active: a }); loadUsers(); } catch (e) { toast(e.message, true); } };
async function loadUsers() { try { const us = await api('/api/users'); if (!$('users')) return;
  $('users').innerHTML = us.map(u => `<div class="eq" style="margin-bottom:8px"><span class="nm"><b>${esc(u.name)}</b><span class="mute">${esc(u.username)} · ${ROLE[u.role]}${u.active ? '' : ' · disabled'}</span></span>${u.id === sess.user.id ? '<span class="mute">You</span>' : `<button onclick="setActive('${esc(u.id)}',${!u.active})">${u.active ? 'Disable' : 'Enable'}</button>`}</div>`).join(''); } catch (e) {} }
const logLi = l => `<li><time>${fmtT(l.ts)}</time><span><span class="${l.kind === 'bad' ? 'al-bad' : l.kind === 'ok' ? 'al-ok' : ''}">${esc(l.text)}</span>${l.by && l.by !== 'Plant' ? `<span class="by"> · ${esc(l.by)}</span>` : ''}</span></li>`;
async function loadLogs() { try { const ls = await api('/api/logs'); if (!$('fullLog')) return; let day = '';
  $('fullLog').innerHTML = ls.map(l => { const d = new Date(l.ts).toLocaleDateString('en-PK', { weekday: 'short', day: 'numeric', month: 'short' }); const h = d !== day ? `<li style="font-weight:700;padding-top:14px">${d}</li>` : ''; day = d; return h + logLi(l); }).join('') || '<li class="mute">Nothing yet</li>'; } catch (e) {} }

/* ---------------- charts ---------------- */
function lineChart(svg, series, lo, hi, refs, t0, t1) {
  if (!svg) return; const W = svg.clientWidth, H = svg.clientHeight; if (!W) return;
  const L = 36, B = 22, x = t => L + (t - t0) / (t1 - t0) * (W - L - 8), y = v => (H - B) - (v - lo) / (hi - lo) * (H - B - 8);
  const grid = refs.map(([v, bad]) => `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="${bad ? 'var(--bad)' : 'var(--line)'}" ${bad ? 'stroke-dasharray="6 5"' : ''}/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="lbs">${v}</text>`).join('');
  const paths = series.map(s => { let d = '', pen = false, last = 0; s.pts.forEach(([t, v]) => { if (v == null || t - last > 3 * 36e5 / (ui.hrs > 24 ? 1 : 6)) pen = false; if (v == null) return; d += (pen ? 'L' : 'M') + x(t).toFixed(1) + ' ' + y(v).toFixed(1); pen = true; last = t; });
    return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="round"/>`; }).join('');
  const lab = W > 380 ? `<text x="${L}" y="${H - 4}" class="lbs">${ui.hrs > 24 ? '7 days ago' : '24 h ago'}</text><text x="${W - 6}" y="${H - 4}" text-anchor="end" class="lbs">now</text>` : '';
  svg.innerHTML = grid + paths + lab;
}
let HIST = [];
function drawCharts() { const t1 = Date.now(), t0 = t1 - ui.hrs * 36e5; const lim = ui.data ? ui.data.set.tdsAlarm : 300;
  lineChart($('cTds'), [{ color: 'var(--blue)', pts: HIST.map(h => [h.ts, h.ro ? h.tds : null]) }], 100, 380, [[150], [200], [lim, 1]], t0, t1);
  lineChart($('cTank'), [{ color: 'var(--steel)', pts: HIST.map(h => [h.ts, h.raw]) }, { color: 'var(--water)', pts: HIST.map(h => [h.ts, h.pure]) }], 0, 100, [[0], [50], [100]], t0, t1); }
const chartsRO = new ResizeObserver(drawCharts);
async function loadReports() {
  ['h24', 'h168'].forEach(i => $(i) && $(i).classList.toggle('act', i === 'h' + ui.hrs));
  try { HIST = await api('/api/history?hours=' + ui.hrs); } catch (e) { return; }
  if (!$('cTds')) return; chartsRO.observe($('cTds')); chartsRO.observe($('cTank')); drawCharts();
  const d = ui.data; if (!d) return;
  const days = Object.entries({ ...d.days, [new Date(Date.now() + 5 * 36e5).toISOString().slice(0, 10)]: d.today }).sort().slice(-8); const mx = Math.max(...days.map(x => x[1]), 1);
  $('prodBars').innerHTML = days.map(([k, v], i) => `<div class="row"><span>${i === days.length - 1 ? 'Today' : new Date(k + 'T12:00:00').toLocaleDateString('en-PK', { weekday: 'short', day: 'numeric' })}</span><span class="tr"><i style="width:${v / mx * 100}%"></i></span><b>${n0(v)} L</b></div>`).join('');
  const on = HIST.filter(h => h.ro), avgT = on.length ? on.reduce((a, h) => a + h.tds, 0) / on.length : 0, maxT = on.length ? Math.max(...on.map(h => h.tds)) : 0;
  const week = days.slice(0, -1).reduce((a, x) => a + x[1], 0);
  $('sumBox').innerHTML = [['RO running', HIST.length ? Math.round(on.length / HIST.length * 100) : 0, '% of time'], ['Average TDS', Math.round(avgT), 'µS/cm'], ['Highest TDS', Math.round(maxT), 'µS/cm'], ['Last 7 days', n0(week), 'litres']]
    .map(([l, v, u]) => `<div class="r"><div class="mute">${l}</div><div class="v">${v}<small>${u}</small></div></div>`).join('');
}

/* ---------------- live update ---------------- */
const rdg = (n, v, u, cls) => `<div class="r ${cls || ''}"><div class="mute">${n}</div><div class="v">${v}<small>${u}</small></div></div>`;
function update() {
  const d = ui.data; if (!d || !$('main')) return; const s = d.s, on = s.on, set = d.set;
  $('pname').textContent = set.plantName;
  const fresh = Date.now() - s.updated < 15e3; $('netDot').style.background = !fresh ? '#ff6b6b' : s.phase ? '#5ff08a' : '#ffb020';
  $('netTxt').textContent = !fresh ? 'No signal' : s.source === 'device' ? 'Live · 4G gateway' : s.phase ? 'Live · demo plant' : 'Gateway on battery';
  if (ui.tab === 'live') {
    $('demoNote').style.display = s.source === 'device' ? 'none' : '';
    ['mAuto', 'mOff', 'mMan'].forEach((id, i) => { $(id).classList.toggle('act', !s.estop && s.mode === ['auto', 'off', 'manual'][i]); $(id).disabled = !can(); });
    $('estop').textContent = s.estop ? 'Reset emergency stop' : 'Emergency stop'; $('estop').classList.toggle('reset', s.estop); $('estop').disabled = !can(); $('flushBtn').disabled = !can() || on.flush;
    const run = on.ro ? 'Producing water' : on.flush ? 'Flushing membranes' : on.feed ? 'Feed pump running' : 'Standby';
    $('stateTxt').textContent = s.estop ? 'Stopped by emergency stop' : !s.phase ? 'No power: phase failure' : `${s.mode === 'auto' ? 'Auto' : s.mode === 'off' ? 'Off' : 'Manual'} · ${run}`;
    $('stateSub').textContent = !can() ? 'Your login can view the plant but not control it.' : s.mode === 'auto' ? `Runs itself: RO starts below ${set.pureStart}% and stops at ${set.pureFull}% pure tank.` : s.mode === 'manual' ? 'You run each machine from the Machines tab. Safety cut-offs still apply.' : 'All machines are off.';
    $('readings').innerHTML = [rdg('Product TDS', Math.round(s.tds), 'µS/cm', s.tds > set.tdsAlarm ? 'bad' : ''), rdg('pH', s.ph.toFixed(2), ''), rdg('Feed pressure', s.feedP.toFixed(1), 'bar'),
      rdg('High pressure', s.hp.toFixed(1), 'bar', s.hp > set.hpLimit ? 'bad' : ''), rdg('Waste pressure', s.wp.toFixed(1), 'bar'), rdg('Product flow', Math.round(s.pf), 'L/min'),
      rdg('Waste flow', Math.round(s.wf), 'L/min'), rdg('Voltage', s.volt, 'V', s.volt ? '' : 'bad'), rdg('Current', s.amp.toFixed(1), 'A')].join('');
    const T = (id, c) => { const el = $(id); if (el) el.classList.toggle('run', !!c); };
    T('gIn', s.inflow && s.raw < 100); T('g1', on.feed); T('g2', on.ro); T('g3', on.ro); T('gW', on.ro || on.flush); T('gOut', s.pure > 2); T('flushG', on.flush);
    $('flushTxt').textContent = on.flush ? `flushing ${s.flushLeft}s` : '';
    $('pFeed').classList.toggle('on', on.feed); $('pRO').classList.toggle('on', on.ro);
    [['lD1', 'd1'], ['lD2', 'd2'], ['lD3', 'd3'], ['lUV', 'uv'], ['lOz', 'oz']].forEach(([l, k]) => $(l).classList.toggle('on', on[k]));
    const lvl = (id, p) => { const h = 162 * p / 100; $(id).setAttribute('height', h.toFixed(1)); $(id).setAttribute('y', (226 - h).toFixed(1)); };
    lvl('rawFill', s.raw); lvl('pureFill', s.pure); $('rawPct').textContent = Math.round(s.raw) + '%'; $('purePct').textContent = Math.round(s.pure) + '%'; $('hpTxt').textContent = s.hp.toFixed(1) + ' bar';
    const sinceFlush = Math.round((Date.now() - s.lastFlush) / 60e3);
    const cartLeft = Math.round((new Date(set.cartridgeChanged + 'T00:00:00').getTime() + set.cartridgeDays * 864e5 - Date.now()) / 864e5);
    const cleanLeft = Math.round((new Date(set.cleaningDue + 'T00:00:00').getTime() - Date.now()) / 864e5);
    $('maint').innerHTML = [rdg('Water made today', n0(d.today), 'litres'), rdg('RO pump hours', s.runH.toFixed(1), 'h'), rdg('Last membrane flush', sinceFlush < 60 ? sinceFlush : Math.round(sinceFlush / 60), sinceFlush < 60 ? 'min ago' : 'h ago'),
      `<div class="r ${cartLeft < 5 ? 'warn' : ''}"><div class="mute">Cartridge filter</div><div class="v">${Math.max(0, cartLeft)}<small>days left</small></div><div class="bar"><i style="width:${Math.max(0, Math.min(100, cartLeft / set.cartridgeDays * 100))}%"></i></div></div>`,
      `<div class="r ${cleanLeft < 7 ? 'warn' : ''}"><div class="mute">Membrane cleaning</div><div class="v">${Math.max(0, cleanLeft)}<small>days left</small></div></div>`].join('');
    $('miniLog').innerHTML = d.logs.slice(0, 6).map(logLi).join('');
  }
  if (ui.tab === 'machines') {
    const dis = !can() || s.mode !== 'manual' || s.estop || !s.phase;
    $('switches').innerHTML = EQ.map(([k, n, ds]) => `<div class="eq ${on[k] ? 'on' : ''}"><span class="lmp"></span><span class="nm"><b>${n}</b><span class="mute">${ds}</span></span><button class="tg" role="switch" aria-label="${n}" aria-checked="${!!on[k]}" ${dis ? 'disabled' : ''} onclick="cmd({action:'toggle',key:'${k}'})"></button></div>`).join('');
    $('swNote').textContent = !can() ? 'View only' : s.estop ? 'Locked by emergency stop' : !s.phase ? 'No power' : s.mode === 'manual' ? 'Tap a switch to start or stop' : 'Set the plant to Manual on the Live tab to switch machines by hand';
  }
  if (ui.tab === 'alerts' && d.logs[0] && d.logs[0].ts + d.logs[0].text !== ui.logSeen) { ui.logSeen = d.logs[0].ts + d.logs[0].text; loadLogs(); }
}
let lastBad = '';
async function poll() {
  if (!sess) return;
  try { ui.data = await api('/api/state'); const b = ui.data.logs.find(l => l.kind === 'bad'); const key = b ? b.ts + b.text : '';
    if (lastBad && key && key !== lastBad && Date.now() - b.ts < 10e3) toast('⚠ ' + b.text, true); if (key) lastBad = key; update(); }
  catch (e) { if ($('netTxt')) { $('netTxt').textContent = 'No internet'; $('netDot').style.background = '#ff6b6b'; } }
}
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); ui.inst = e; });
window.install = async () => { if (ui.inst) { ui.inst.prompt(); ui.inst = null; } };
let timer;
function start() { shell(); go('live'); poll(); clearInterval(timer); timer = setInterval(poll, 2000); }
setInterval(() => { const c = $('clock'); if (c) c.textContent = new Date().toLocaleTimeString('en-PK'); }, 1000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
if (sess) start(); else loginView();
}
