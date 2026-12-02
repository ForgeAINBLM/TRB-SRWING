{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm = s => s.trim().replace(/\s+/g, ' ');
const key = s => norm(s).toLowerCase().replace(/\./g, '');
const S = {items: [], loaded: false, failed: false, admin: false, token: null,
  q: '', teacher: '', sort: 'new', editing: null, confirming: null, banning: null, fresh: null,
  bans: [], banned: false, device: null};
try { S.device = localStorage.getItem('rb_device'); } catch {}
if (!S.device || !/^[A-Za-z0-9-]{8,64}$/.test(S.device)) {
  S.device = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));
  try { localStorage.setItem('rb_device', S.device); } catch {}
}
let toastTimer = null, lastRemoved = null, polling = null;

async function call(method, path, body) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (S.token) headers.authorization = 'Bearer ' + S.token;
  let r;
  try { r = await fetch(path, {method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store'}); }
  catch { throw {status: 0, error: 'Couldn’t reach the book — check your connection and try again.'}; }
  let data = {};
  try { data = await r.json(); } catch {}
  if (!r.ok) {
    if (r.status === 401 && S.admin && path !== '/api/admin/login') {
      S.admin = false; S.token = null; S.editing = S.confirming = null; renderRole();
      showToast('Admin session ended — sign in again.', false);
    }
    throw {status: r.status, error: data.error || 'Something went wrong. Try again.'};
  }
  return data;
}

async function load() {
  try {
    const d = await call('GET', '/api/entries?device=' + encodeURIComponent(S.device));
    S.items = Array.isArray(d.entries) ? d.entries.filter(e => e && typeof e.t === 'string' && typeof e.q === 'string') : [];
    S.loaded = true; S.failed = false;
  } catch (err) { if (err && err.status === 403) { setBanned(true); render(); return; } if (!S.loaded) S.failed = true; }
  if (S.banned) setBanned(false);
  if (S.admin) { try { const b = await call('GET', '/api/bans'); S.bans = Array.isArray(b.bans) ? b.bans : []; } catch {} }
  render();
}

function fmtDate(ms) { if (!ms) return ''; return new Date(ms).toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'}); }

function render() {
  renderBans();
  const items = S.items;
  const teachers = new Map();
  for (const it of items) { const k = key(it.t); const e = teachers.get(k) || {name: norm(it.t), n: 0}; e.n++; teachers.set(k, e); }
  $('tally').textContent = S.failed ? 'Can’t reach the book right now' : !S.loaded ? 'Opening the book…' :
    items.length ? `${items.length} ${items.length === 1 ? 'line' : 'lines'} from ${teachers.size} ${teachers.size === 1 ? 'teacher' : 'teachers'}` : 'The first page is still blank';
  $('teacherList').innerHTML = [...teachers.values()].map(t => `<option value="${esc(t.name)}">`).join('');
  if (S.teacher && !teachers.has(S.teacher)) S.teacher = '';
  const tl = [...teachers.entries()].sort((a, b) => b[1].n - a[1].n || a[1].name.localeCompare(b[1].name));
  $('chips').innerHTML = tl.length > 1 ? `<button class="chip" data-t="" aria-pressed="${!S.teacher}">All<span>${items.length}</span></button>` +
    tl.map(([k, t]) => `<button class="chip" data-t="${esc(k)}" aria-pressed="${S.teacher === k}">${esc(t.name)}<span>${t.n}</span></button>`).join('') : '';
  const q = S.q.toLowerCase();
  const view = items.filter(it => (!S.teacher || key(it.t) === S.teacher) && (!q || it.t.toLowerCase().includes(q) || it.q.toLowerCase().includes(q)));
  view.sort(S.sort === 'az' ? (a, b) => norm(a.t).localeCompare(norm(b.t)) || (b.at || 0) - (a.at || 0) :
    S.sort === 'old' ? (a, b) => (a.at || 0) - (b.at || 0) : (a, b) => (b.at || 0) - (a.at || 0));
  const L = $('list');
  if (S.banned) { L.innerHTML = ''; $('chips').innerHTML = ''; return; }
  if (S.failed) { L.innerHTML = '<div class="empty"><strong>Still connecting…</strong>The entries can’t be reached yet. They’ll appear as soon as the connection returns.</div>'; return; }
  if (!S.loaded) { L.innerHTML = '<div class="empty"><strong>Opening the book…</strong>Fetching the latest entries.</div>'; return; }
  if (!items.length) { L.innerHTML = '<div class="empty"><strong>No entries yet</strong>Be the first to write down a teacher’s famous line.</div>'; return; }
  if (!view.length) { L.innerHTML = '<div class="empty"><strong>Nothing matches</strong>Try a different search or teacher.</div>'; return; }
  if (S.editing && document.activeElement?.closest?.('.entry')) return; // don't wipe an edit in progress
  L.innerHTML = view.map(it => {
    const id = it.id;
    if (S.editing === id) return `<article class="entry" data-id="${esc(id)}">
      <label for="eT">Name of teacher</label><input id="eT" maxlength="80" value="${esc(it.t)}">
      <label for="eQ">Famous line</label><textarea id="eQ" maxlength="400">${esc(it.q)}</textarea>
      <div class="acts" style="margin-top:12px"><button class="danger" data-a="save">Save changes</button><button class="ghost" data-a="cancel">Cancel</button></div>
      <p class="msg err" id="eMsg"></p></article>`;
    return `<article class="entry${S.fresh === id ? ' new' : ''}" data-id="${esc(id)}">
      <p class="q">${esc(it.q)}</p>
      <p class="who">— ${esc(norm(it.t))}</p>
      <div class="meta"><span>${esc(fmtDate(it.at))}${it.ed ? ' · edited' : ''}${S.admin ? ` · added by ${esc(it.by || 'unknown')}` : ''}</span>
      ${S.admin ? `<div class="acts"><button class="ghost" data-a="edit">Edit</button><button class="ghost" data-a="del">Remove</button>${it.traceable && !it.mine ? '<button class="ghost" data-a="ban">Ban</button>' : ''}</div>` : ''}</div>
      ${S.confirming === id ? '<div class="confirm"><p>Remove this entry from the book?</p><button class="danger" data-a="yes">Remove</button><button class="ghost" data-a="no">Keep</button></div>' : ''}
      ${S.banning === id ? `<div class="confirm"><p>Ban ${esc(it.by || 'this person')}? They won’t be able to add entries.</p><button class="danger" data-a="banall">Ban &amp; remove their entries</button><button class="ghost" data-a="banonly">Ban only</button><button class="ghost" data-a="no">Cancel</button></div>` : ''}
    </article>`;
  }).join('');
  S.fresh = null;
  if (S.editing) $('eQ')?.focus();
}

function setBanned(v) {
  S.banned = v; $('banScreen').hidden = !v;
  if (v) { $('gate').hidden = true; S.admin = false; S.token = null; S.editing = S.confirming = S.banning = null; S.items = []; }
  renderRole();
}
function renderBans() {
  $('banBox').hidden = !S.admin; if (!S.admin) return;
  $('banList').innerHTML = S.bans.length ? S.bans.map(b => `<div class="banrow"><span>${esc(b.name || 'Unknown')} <small>· ${esc(fmtDate(b.at))}</small></span><button class="ghost" data-unban="${esc(b.id)}">Unban</button></div>`).join('') : '<p class="hint" style="margin:6px 0 0">Nobody is banned.</p>';
}
$('banList').addEventListener('click', async e => {
  const b = e.target.closest('button[data-unban]'); if (!b || !S.admin) return;
  const id = b.dataset.unban; const who = S.bans.find(x => x.id === id)?.name || 'They';
  b.disabled = true;
  try { await call('DELETE', '/api/bans/' + encodeURIComponent(id)); S.bans = S.bans.filter(x => x.id !== id); renderBans(); showToast(`${who} can add entries again.`, false); }
  catch (err) { b.disabled = false; showToast(err.error, false); }
});

function renderRole() {
  const r = $('role'); r.hidden = false;
  r.innerHTML = (S.admin ? '<b>Admin</b> · add, edit &amp; remove' : '<b>Member</b> · view &amp; add') +
    ` <button type="button" id="roleSw">${S.admin ? 'Leave admin' : 'Admin sign-in'}</button>`;
  const can = !S.banned;
  $('addBtn').disabled = !can; $('fBy').disabled = $('fTeacher').disabled = $('fLine').disabled = !can;
  $('permNote').textContent = S.banned ? 'An admin has banned you from adding entries.' :
    S.admin ? 'As an admin you can add entries, see who added each one, edit or remove entries, and ban people who add wrong details.' : '';
}

$('fBy').addEventListener('input', e => { if (e.target.value.trim()) e.target.classList.remove('bad'); });
$('fLine').addEventListener('input', e => { $('fCount').textContent = `${e.target.value.length} / 400`; });
$('addForm').addEventListener('submit', async e => {
  e.preventDefault();
  const by = norm($('fBy').value), t = norm($('fTeacher').value), q = $('fLine').value.trim(), m = $('addMsg');
  m.className = 'msg';
  if (!by) { m.className = 'msg err'; m.textContent = 'Add your name — it can’t be left empty.'; $('fBy').classList.add('bad'); $('fBy').focus(); return; }
  $('fBy').classList.remove('bad');
  try { localStorage.setItem('rb_name', by); } catch {}
  if (!t || !q) { m.className = 'msg err'; m.textContent = !t ? 'Add the teacher’s name.' : 'Add the famous line.'; (!t ? $('fTeacher') : $('fLine')).focus(); return; }
  $('addBtn').disabled = true; m.textContent = 'Saving…';
  try {
    const d = await call('POST', '/api/entries', {by, t, q, device: S.device});
    if (d.entry) { S.items = [d.entry, ...S.items.filter(x => x.id !== d.entry.id)]; S.fresh = d.entry.id; S.loaded = true; S.failed = false; }
    $('fLine').value = ''; $('fCount').textContent = '0 / 400';
    m.className = 'msg ok'; m.textContent = 'Added to the book.'; render();
  } catch (err) {
    m.className = 'msg err'; m.textContent = err.error;
    if (err.status === 403) { setBanned(true); render(); }
  }
  finally { renderRole(); }
});

$('search').addEventListener('input', e => { S.q = e.target.value; render(); });
$('sort').addEventListener('change', e => { S.sort = e.target.value; render(); });
$('chips').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; S.teacher = b.dataset.t; render(); });

function showToast(text, undo) {
  $('toastMsg').textContent = text; $('undoBtn').hidden = !undo; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; lastRemoved = null; }, 7000);
}
$('undoBtn').addEventListener('click', async () => {
  const it = lastRemoved; if (!it) return; lastRemoved = null; $('toast').hidden = true;
  try { await call('PUT', '/api/entries/' + encodeURIComponent(it.id), {...it, restore: true}); S.items = [it, ...S.items]; S.fresh = it.id; render(); }
  catch (err) { showToast(err.error, false); }
});

$('list').addEventListener('click', async e => {
  const b = e.target.closest('button[data-a]'); if (!b || !S.admin) return;
  const id = b.closest('.entry').dataset.id; const a = b.dataset.a;
  const it = S.items.find(x => x.id === id);
  if (a === 'edit') { S.editing = id; S.confirming = null; render(); return; }
  if (a === 'cancel') { S.editing = null; $('list').innerHTML = ''; render(); return; }
  if (a === 'del') { S.confirming = id; S.banning = null; render(); return; }
  if (a === 'ban') { S.banning = id; S.confirming = null; render(); return; }
  if (a === 'no') { S.confirming = S.banning = null; render(); return; }
  if (a === 'banall' || a === 'banonly') {
    b.disabled = true;
    try {
      const r = await call('POST', '/api/bans', {entryId: id, removeEntries: a === 'banall'});
      S.banning = null; showToast(`${it?.by || 'They'} can no longer add entries${r.removed ? ` · ${r.removed} removed` : ''}.`, false);
      await load();
    } catch (err) { b.disabled = false; showToast(err.error, false); }
    return;
  }
  if (!it) return;
  if (a === 'save') {
    const t = norm($('eT').value), q = $('eQ').value.trim();
    if (!t || !q) { $('eMsg').textContent = 'Both the teacher’s name and the line are needed.'; return; }
    b.disabled = true;
    try {
      await call('PUT', '/api/entries/' + encodeURIComponent(id), {t, q, at: it.at});
      Object.assign(it, {t, q, ed: Date.now()}); S.editing = null; $('list').innerHTML = ''; render(); showToast('Entry updated.', false);
    } catch (err) { b.disabled = false; const m = $('eMsg'); if (m) m.textContent = err.error; }
    return;
  }
  if (a === 'yes') {
    b.disabled = true;
    try {
      await call('DELETE', '/api/entries/' + encodeURIComponent(id));
      S.items = S.items.filter(x => x.id !== id); S.confirming = null; lastRemoved = it; render(); showToast('Entry removed.', true);
    } catch (err) { b.disabled = false; showToast(err.error, false); }
  }
});

/* ---- "Are you an admin?" gate ---- */
const gm = t => { $('gMsg').textContent = t; };
function showGate() { $('gate').hidden = false; $('gAsk').hidden = false; $('gPw').hidden = true; gm(''); setTimeout(() => $('gYes').focus(), 30); }
function closeGate() { $('gate').hidden = true; renderRole(); render(); }
$('gYes').addEventListener('click', () => {
  if (S.banned) return;
  $('gAsk').hidden = true; $('gPw').hidden = false; gm(''); $('gPass').value = '';
  $('gPwHint').textContent = 'Enter the admin password.'; setTimeout(() => $('gPass').focus(), 30);
});
$('gNo').addEventListener('click', () => { S.admin = false; S.token = null; closeGate(); });
$('gBack').addEventListener('click', showGate);
$('gPw').addEventListener('submit', async e => {
  e.preventDefault(); const pw = $('gPass').value, go = $('gGo');
  if (!pw) { gm('Enter the password.'); return; }
  go.disabled = true; gm('Checking…');
  try {
    const d = await call('POST', '/api/admin/login', {password: pw});
    S.token = d.token; S.admin = true; closeGate(); showToast('Welcome, admin.', false); load();
  } catch (err) { gm(err.error); $('gPass').value = ''; $('gPass').focus(); }
  finally { go.disabled = false; }
});
$('role').addEventListener('click', e => {
  if (!e.target.closest('#roleSw')) return;
  if (S.admin) { S.admin = false; S.token = null; S.editing = S.confirming = null; renderRole(); render(); showToast('Admin mode off.', false); }
  else showGate();
});

try { $('fBy').value = localStorage.getItem('rb_name') || ''; } catch {}
renderRole(); render(); load();
polling = setInterval(() => { if (!document.hidden) load(); }, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
setTimeout(() => $('gYes').focus(), 30);
}
