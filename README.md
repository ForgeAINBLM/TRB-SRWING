# The Red Book — Senior Wing

A shared book of teachers' famous lines. Anyone can view and add entries; admins (password) can also edit and remove them.

Runs on Cloudflare Workers with a D1 database (`red-book-senior-wing`, already created with its table).

## One-time setup in Cloudflare
1. Workers & Pages → Create → Import a repository → pick this repo. Build command: leave empty. Deploy command: `npx wrangler deploy`.
2. After the first deploy: open the Worker → Settings → Variables and Secrets → Add → type **Secret**, name `ADMIN_PASSWORD`, value = your admin password. Deploy.

Change the admin password any time by editing that secret.

## Files
- `public/` — the app (index.html, app.js)
- `src/index.js` — API: list/add entries (everyone), edit/remove (admin), admin sign-in
- `schema.sql` — database table (already applied)
