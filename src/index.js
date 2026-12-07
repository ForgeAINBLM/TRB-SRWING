// The Red Book — Senior Wing: API + static site on Cloudflare Workers with D1.
// Admin password: stored only as a PBKDF2 hash in the D1 `settings` table (key admin_pw).
// An ADMIN_PASSWORD secret, if set in Cloudflare, takes priority.

const te = new TextEncoder();
const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_T = 80, MAX_Q = 400;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hmac(key, msg) {
  const k = await crypto.subtle.importKey("raw", te.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, te.encode(msg)));
}

// Constant-time compare of two strings via their hashes.
async function same(a, b) {
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", te.encode(a)), crypto.subtle.digest("SHA-256", te.encode(b))]);
  const ux = new Uint8Array(x), uy = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < ux.length; i++) d |= ux[i] ^ uy[i];
  return d === 0;
}

const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64e = (u) => btoa(String.fromCharCode(...new Uint8Array(u)));

async function setting(env, k) {
  const r = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(k).first();
  return r ? r.v : null;
}

// Key used to sign admin sessions.
async function signKey(env) {
  if (env.ADMIN_PASSWORD) return env.ADMIN_PASSWORD;
  return setting(env, "sign_key");
}

// null = no password configured; true/false = match.
async function checkPassword(env, pw) {
  if (env.ADMIN_PASSWORD) return same(pw, env.ADMIN_PASSWORD);
  const raw = await setting(env, "admin_pw");
  if (!raw) return null;
  let cfg; try { cfg = JSON.parse(raw); } catch { return null; }
  const k = await crypto.subtle.importKey("raw", te.encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: b64d(cfg.salt), iterations: Math.min(cfg.iter || 100000, 100000), hash: "SHA-256" }, k, 256);
  return same(b64e(bits), cfg.hash);
}

async function makeToken(env) {
  const exp = Date.now() + SESSION_MS;
  return `${exp}.${await hmac(await signKey(env), "admin." + exp)}`;
}

async function isAdmin(request, env) {
  const key = await signKey(env);
  if (!key) return false;
  const h = request.headers.get("authorization") || "";
  const tok = h.startsWith("Bearer ") ? h.slice(7) : "";
  const [exp, sig] = tok.split(".");
  if (!exp || !sig || !(Number(exp) > Date.now())) return false;
  return same(sig, await hmac(key, "admin." + exp));
}

const clean = (s) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "");
const cleanLine = (s) => (typeof s === "string" ? s.replace(/\r\n?/g, "\n").trim() : "");

async function readBody(request) {
  try { return await request.json(); } catch { return null; }
}

function validate(b) {
  const t = clean(b?.t), q = cleanLine(b?.q);
  if (!t) return { error: "Add the teacher’s name." };
  if (!q) return { error: "Add the famous line." };
  if (t.length > MAX_T) return { error: `Teacher’s name must be ${MAX_T} characters or fewer.` };
  if (q.length > MAX_Q) return { error: `The line must be ${MAX_Q} characters or fewer.` };
  return { t, q };
}

// Same bad-word list as the app (checked again here so it can't be skipped).
const BAD_WORDS=new Set(['ass','arse','asshole','bastard','dick','dicks','piss','slut','sluts','whore','wtf','stfu','fuk','fck','fuc','tits','boobs','porn','nude','bsdk','bkl','mkc','lund','randi','randwa','harami','haramzada','kutti','kamini','saali','chut','gaand','gand','jhaat','jhant']);
const BAD_ROOTS=['fuck','shit','bitch','cunt','motherf','madarchod','maderchod','madharchod','behenchod','bhenchod','benchod','bahenchod','bhosd','bhosad','chutiy','chutia','chutya','gaandu','gandu','lavda','lawda','lauda','laude','lodu','chodu','chod','चूत','चोद','भोसड','गांड','रंडी','लौड','लवड','हरामी','कुत्ती'];
const LEET={'0':'o','1':'i','3':'e','4':'a','5':'s','7':'t','@':'a','$':'s','!':'i'};
function badWord(...texts){
  for(const t of texts){
    for(const raw of String(t||'').toLowerCase().split(/\s+/)){
      const w=raw.replace(/[013457@$!]/g,c=>LEET[c]).replace(/[^a-zऀ-ॿ]/g,'');
      if(!w)continue;
      if(BAD_WORDS.has(w)||BAD_ROOTS.some(r=>w.includes(r)))return true;
    }
  }
  return false;
}
const BAD_MSG = "Please keep it clean — that contains a word that isn’t allowed in the book.";

// Names whose lines don't need approval (compared ignoring capitals and extra spaces).
const TRUSTED_NAMES = new Set(["vyom gujarwasia", "daiwik pandya"]);
const trustedName = (s) => TRUSTED_NAMES.has(clean(s).toLowerCase());

const tkey = (s) => clean(s).toLowerCase().replace(/\./g, "");
const row = (r, admin) => {
  const e = { id: r.id, t: r.teacher, q: r.line, at: r.created_at, ed: r.edited_at || null };
  if (r.status === "pending") e.st = "p"; else e.ok = r.approved_at || r.created_at;
  if (admin) { e.by = r.author || ""; e.traceable = !!r.device; }
  return e;
};
const deviceOk = (d) => typeof d === "string" && /^[A-Za-z0-9-]{8,64}$/.test(d);
async function isBanned(env, device) {
  return !!(await env.DB.prepare("SELECT 1 FROM bans WHERE device = ?").bind(device).first());
}

async function sendReportEmail(env, report) {
  const key = env.RESEND_API_KEY;
  if (!key) return false;
  const body = [
    `New report from The Red Book — Senior Wing`,
    ``,
    `Message:`,
    report.message,
    ``,
    report.name ? `From: ${report.name}` : "From: (not given)",
    `Device: ${report.device || "(unknown)"}`,
    `Time: ${new Date(report.created_at).toISOString()}`,
    `Report ID: ${report.id}`,
  ].join("\n");
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "The Red Book <onboarding@resend.dev>",
        to: ["vg.strikes@gmail.com"],
        subject: "Red Book report: " + (report.message.slice(0, 60).replace(/\n/g, " ") + (report.message.length > 60 ? "…" : "")),
        text: body,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function api(request, env, url) {
  const path = url.pathname.replace(/\/+$/, "");
  const m = request.method;

  if (path === "/api/entries" && m === "GET") {
    const dev = url.searchParams.get("device");
    if (deviceOk(dev) && (await isBanned(env, dev))) return json({ error: "You are banned.", banned: true }, 403);
    const admin = await isAdmin(request, env);
    const { results } = await env.DB.prepare(
      "SELECT id, teacher, line, created_at, edited_at, author, device, status, approved_at FROM entries ORDER BY created_at DESC LIMIT 5000"
    ).all();
    // Pending lines are seen only by admins and by the device that sent them.
    const visible = results.filter((r) => r.status !== "pending" || admin || (dev && r.device === dev));
    const { results: counts } = await env.DB.prepare("SELECT entry_id, kind, COUNT(*) AS n FROM reactions GROUP BY entry_id, kind").all();
    const mineR = deviceOk(dev) ? (await env.DB.prepare("SELECT entry_id, kind FROM reactions WHERE device = ?").bind(dev).all()).results : [];
    const rc = {}, my = {};
    for (const c of counts) (rc[c.entry_id] ||= { l: 0, h: 0 })[c.kind] = c.n;
    for (const c of mineR) (my[c.entry_id] ||= {})[c.kind] = 1;
    return json({ entries: visible.map((r) => ({ ...row(r, admin), r: rc[r.id] || { l: 0, h: 0 }, my: my[r.id] || {}, ...(dev && r.device === dev ? { mine: true } : {}) })) });
  }

  if (path === "/api/react" && m === "POST") {
    const b = await readBody(request);
    if (!deviceOk(b?.device)) return json({ error: "Reload the page and try again." }, 400);
    if (b?.kind !== "l" && b?.kind !== "h") return json({ error: "Unknown reaction." }, 400);
    if (await isBanned(env, b.device)) return json({ error: "You are banned.", banned: true }, 403);
    const ent = typeof b?.id === "string" ? await env.DB.prepare("SELECT status FROM entries WHERE id = ?").bind(b.id).first() : null;
    if (!ent || ent.status === "pending") return json({ error: "That line isn’t in the book any more." }, 404);
    const del = await env.DB.prepare("DELETE FROM reactions WHERE entry_id = ? AND device = ? AND kind = ?").bind(b.id, b.device, b.kind).run();
    let on = false;
    if (!del.meta?.changes) {
      await env.DB.prepare("INSERT INTO reactions (entry_id, device, kind, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
        .bind(b.id, b.device, b.kind, Date.now()).run();
      on = true;
    }
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM reactions WHERE entry_id = ? AND kind = ?").bind(b.id, b.kind).first();
    return json({ on, n: n?.n || 0 });
  }

  if (path === "/api/merge" && m === "POST") {
    if (!(await isAdmin(request, env))) return json({ error: "Admin sign-in needed." }, 401);
    const b = await readBody(request);
    const from = typeof b?.from === "string" ? b.from : "";
    const to = clean(b?.to);
    if (!from || !to) return json({ error: "Type the teacher’s name." }, 400);
    if (to.length > MAX_T) return json({ error: `Teacher’s name must be ${MAX_T} characters or fewer.` }, 400);
    if (badWord(to)) return json({ error: BAD_MSG }, 400);
    const { results } = await env.DB.prepare("SELECT id, teacher FROM entries").all();
    const ids = results.filter((r) => tkey(r.teacher) === from).map((r) => r.id);
    if (!ids.length) return json({ error: "That teacher’s box no longer exists." }, 404);
    await env.DB.batch(ids.map((id) => env.DB.prepare("UPDATE entries SET teacher = ? WHERE id = ?").bind(to, id)));
    return json({ ok: true, moved: ids.length });
  }

  if (path === "/api/status" && m === "GET") {
    const d = url.searchParams.get("device");
    return json({ banned: deviceOk(d) ? await isBanned(env, d) : false });
  }

  if (path === "/api/entries" && m === "POST") {
    const body = await readBody(request);
    const by = clean(body?.by);
    if (!by) return json({ error: "Add your name." }, 400);
    if (by.length > 60) return json({ error: "Your name must be 60 characters or fewer." }, 400);
    if (!deviceOk(body?.device)) return json({ error: "Reload the page and try again." }, 400);
    if (await isBanned(env, body.device)) return json({ error: "An admin has banned you from adding entries.", banned: true }, 403);
    const v = validate(body);
    if (v.error) return json({ error: v.error }, 400);
    if (badWord(by, v.t, v.q)) return json({ error: BAD_MSG }, 400);
    // Only lines entered as Vyom Gujarwasia or Daiwik Pandya (or by a signed-in admin) go straight in;
    // every other new line waits for an admin's approval.
    const admin = await isAdmin(request, env);
    const { results: okNames } = await env.DB.prepare("SELECT DISTINCT teacher FROM entries WHERE status = 'ok'").all();
    const match = okNames.find((r) => tkey(r.teacher) === tkey(v.t));
    const pending = !admin && !trustedName(by);
    const now = Date.now();
    const e = { id: crypto.randomUUID(), t: v.t, q: v.q, at: now, ed: null, mine: true };
    if (pending) e.st = "p"; else e.ok = now;
    await env.DB.prepare("INSERT INTO entries (id, teacher, line, created_at, author, device, status, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(e.id, e.t, e.q, now, by, body.device, pending ? "pending" : "ok", pending ? null : now).run();
    return json({ entry: e, pending, box: match ? match.teacher : null }, 201);
  }

  // Report a problem (anyone who is not banned)
  if (path === "/api/report" && m === "POST") {
    const b = await readBody(request);
    const message = cleanLine(b?.message);
    const name = clean(b?.name).slice(0, 80);
    if (!message) return json({ error: "Please describe the problem." }, 400);
    if (message.length > 1200) return json({ error: "Please keep the report under 1200 characters." }, 400);
    if (!deviceOk(b?.device)) return json({ error: "Reload the page and try again." }, 400);
    if (await isBanned(env, b.device)) return json({ error: "You are banned.", banned: true }, 403);
    // Light rate limit: max 5 reports per device in the last hour
    const hourAgo = Date.now() - 60 * 60 * 1000;
    const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE device = ? AND created_at > ?").bind(b.device, hourAgo).first();
    if ((recent?.n || 0) >= 5) return json({ error: "You’ve sent several reports recently. Please wait a bit before sending another." }, 429);
    const id = crypto.randomUUID();
    const now = Date.now();
    await env.DB.prepare("INSERT INTO reports (id, message, name, device, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(id, message, name || null, b.device, now).run();
    // Fire-and-forget email (doesn’t block the response)
    const report = { id, message, name, device: b.device, created_at: now };
    // Don’t await — we still return success even if email fails
    sendReportEmail(env, report).catch(() => {});
    return json({ ok: true });
  }

  const appr = path.match(/^\/api\/entries\/([A-Za-z0-9-]{1,64})\/approve$/);
  if (appr && m === "POST") {
    if (!(await isAdmin(request, env))) return json({ error: "Admin sign-in needed." }, 401);
    const r = await env.DB.prepare("UPDATE entries SET status = 'ok', approved_at = ? WHERE id = ? AND status = 'pending'")
      .bind(Date.now(), appr[1]).run();
    if (!r.meta?.changes) return json({ error: "That line was already approved or removed." }, 404);
    return json({ ok: true });
  }

  if (path === "/api/bans" && (m === "GET" || m === "POST")) {
    if (!(await isAdmin(request, env))) return json({ error: "Admin sign-in needed." }, 401);
    if (m === "GET") {
      const { results } = await env.DB.prepare("SELECT device, name, created_at FROM bans ORDER BY created_at DESC").all();
      return json({ bans: results.map((b) => ({ id: b.device, name: b.name || "", at: b.created_at })) });
    }
    const b = await readBody(request);
    const ent = typeof b?.entryId === "string"
      ? await env.DB.prepare("SELECT author, device FROM entries WHERE id = ?").bind(b.entryId).first() : null;
    if (!ent) return json({ error: "That entry no longer exists." }, 404);
    if (!ent.device) return json({ error: "This entry was added before banning existed, so it can’t be traced to a person." }, 400);
    await env.DB.prepare("INSERT INTO bans (device, name, created_at) VALUES (?, ?, ?) ON CONFLICT(device) DO NOTHING")
      .bind(ent.device, ent.author || "", Date.now()).run();
    let removed = 0;
    if (b.removeEntries === true) {
      const r = await env.DB.prepare("DELETE FROM entries WHERE device = ?").bind(ent.device).run();
      removed = r.meta?.changes || 0;
    }
    return json({ ok: true, removed });
  }

  const ban = path.match(/^\/api\/bans\/([A-Za-z0-9-]{8,64})$/);
  if (ban && m === "DELETE") {
    if (!(await isAdmin(request, env))) return json({ error: "Admin sign-in needed." }, 401);
    await env.DB.prepare("DELETE FROM bans WHERE device = ?").bind(ban[1]).run();
    return json({ ok: true });
  }

  const one = path.match(/^\/api\/entries\/([A-Za-z0-9-]{1,64})$/);
  if (one && (m === "PUT" || m === "DELETE")) {
    if (!(await isAdmin(request, env))) return json({ error: "Admin sign-in needed." }, 401);
    const id = one[1];
    if (m === "DELETE") {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM entries WHERE id = ?").bind(id),
        env.DB.prepare("DELETE FROM reactions WHERE entry_id = ?").bind(id),
      ]);
      return json({ ok: true });
    }
    const b = await readBody(request);
    const v = validate(b);
    if (v.error) return json({ error: v.error }, 400);
    if (badWord(v.t, v.q)) return json({ error: BAD_MSG }, 400);
    const now = Date.now();
    const restore = b?.restore === true; // undo of a removal: put it back as it was
    const at = Number.isFinite(b?.at) && b.at > 0 && b.at <= now ? Math.floor(b.at) : now;
    const ed = restore ? (Number.isFinite(b?.ed) ? Math.floor(b.ed) : null) : now;
    await env.DB.prepare(
      `INSERT INTO entries (id, teacher, line, created_at, edited_at, author, device, status, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET teacher = excluded.teacher, line = excluded.line, edited_at = excluded.edited_at`
    ).bind(id, v.t, v.q, at, ed, clean(b?.by).slice(0, 60) || null, typeof b?.dev === "string" && deviceOk(b.dev) ? b.dev : null,
      b?.st === "p" ? "pending" : "ok", b?.st === "p" ? null : (Number.isFinite(b?.ok) ? Math.floor(b.ok) : at)).run();
    return json({ ok: true });
  }

  if (path === "/api/admin/login" && m === "POST") {
    const b = await readBody(request);
    const pw = typeof b?.password === "string" ? b.password.slice(0, 200) : "";
    const ok = pw ? await checkPassword(env, pw) : false;
    if (ok === null) return json({ error: "No admin password has been set yet. Ask the book’s owner." }, 503);
    if (!ok) {
      await new Promise((r) => setTimeout(r, 700)); // slow down guessing
      return json({ error: "That password isn’t right." }, 401);
    }
    return json({ token: await makeToken(env), expires: Date.now() + SESSION_MS });
  }

  return json({ error: "Not found" }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await api(request, env, url); }
      catch (err) { console.error(err); return json({ error: "Something went wrong on the server." }, 500); }
    }
    return env.ASSETS.fetch(request);
  },
};
