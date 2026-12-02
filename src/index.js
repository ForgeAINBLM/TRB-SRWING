// The Red Book — Senior Wing: API + static site on Cloudflare Workers with D1.
// Admin password lives in the ADMIN_PASSWORD secret (never in the code or the page).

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

async function makeToken(env) {
  const exp = Date.now() + SESSION_MS;
  return `${exp}.${await hmac(env.ADMIN_PASSWORD, "admin." + exp)}`;
}

async function isAdmin(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const h = request.headers.get("authorization") || "";
  const tok = h.startsWith("Bearer ") ? h.slice(7) : "";
  const [exp, sig] = tok.split(".");
  if (!exp || !sig || !(Number(exp) > Date.now())) return false;
  return same(sig, await hmac(env.ADMIN_PASSWORD, "admin." + exp));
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

const row = (r) => ({ id: r.id, t: r.teacher, q: r.line, at: r.created_at, ed: r.edited_at || null });

async function api(request, env, url) {
  const path = url.pathname.replace(/\/+$/, "");
  const m = request.method;

  if (path === "/api/entries" && m === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT id, teacher, line, created_at, edited_at FROM entries ORDER BY created_at DESC LIMIT 5000"
    ).all();
    return json({ entries: results.map(row) });
  }

  if (path === "/api/entries" && m === "POST") {
    const v = validate(await readBody(request));
    if (v.error) return json({ error: v.error }, 400);
    const e = { id: crypto.randomUUID(), t: v.t, q: v.q, at: Date.now(), ed: null };
    await env.DB.prepare("INSERT INTO entries (id, teacher, line, created_at) VALUES (?, ?, ?, ?)")
      .bind(e.id, e.t, e.q, e.at).run();
    return json({ entry: e }, 201);
  }

  const one = path.match(/^\/api\/entries\/([A-Za-z0-9-]{1,64})$/);
  if (one && (m === "PUT" || m === "DELETE")) {
    if (!(await isAdmin(request, env))) return json({ error: "Admin sign-in needed." }, 401);
    const id = one[1];
    if (m === "DELETE") {
      await env.DB.prepare("DELETE FROM entries WHERE id = ?").bind(id).run();
      return json({ ok: true });
    }
    const b = await readBody(request);
    const v = validate(b);
    if (v.error) return json({ error: v.error }, 400);
    const now = Date.now();
    const restore = b?.restore === true; // undo of a removal: put it back as it was
    const at = Number.isFinite(b?.at) && b.at > 0 && b.at <= now ? Math.floor(b.at) : now;
    const ed = restore ? (Number.isFinite(b?.ed) ? Math.floor(b.ed) : null) : now;
    await env.DB.prepare(
      `INSERT INTO entries (id, teacher, line, created_at, edited_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET teacher = excluded.teacher, line = excluded.line, edited_at = excluded.edited_at`
    ).bind(id, v.t, v.q, at, ed).run();
    return json({ ok: true });
  }

  if (path === "/api/admin/login" && m === "POST") {
    if (!env.ADMIN_PASSWORD) return json({ error: "No admin password has been set yet. Ask the book’s owner." }, 503);
    const b = await readBody(request);
    const pw = typeof b?.password === "string" ? b.password : "";
    if (!pw || !(await same(pw, env.ADMIN_PASSWORD))) {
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
