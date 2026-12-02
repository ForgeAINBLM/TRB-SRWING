# The Red Book — Senior Wing

A shared book of teachers' famous lines. Anyone can view and add entries; admins (password) can also edit and remove them.

Runs on Cloudflare Workers with a D1 database (`red-book-senior-wing`, already created with its table).

## One-time setup in Cloudflare
1. Workers & Pages → Create → Import a repository → pick this repo. Build command: leave empty. Deploy command: `npx wrangler deploy`.
2. The admin password is already set (stored scrambled in the database). Optional: add a Secret `ADMIN_PASSWORD` under Settings → Variables and Secrets to override it.



## Files
- `public/` — the app (index.html, app.js)
- `src/index.js` — API: list/add entries (everyone), edit/remove (admin), admin sign-in
- `schema.sql` — database table (already applied)
