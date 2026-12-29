import { rpc, brake, API_ORIGIN } from './_lib.js';

// Realistic game dogs, starter packs (SQL 80). One-time copy of the drawn pictures of the first 87 dogs from this site's
// folder /game-dogs-seed/ into the public storage bucket "game-dogs", then the dog is marked approved with its pack
// version, so the game (game_world -> "pk") loads game-dogs/<dog id>/<pk>/. Started from /game-dogs-seed/start.html
// through admin-docs.js (action 'game-art-seed', the same name round 4 uses): the Hobby plan allows 12 api functions, so this is a helper, not a function of its own.
// Full admins only (check_admin_full; a session token from admin-login works too). Needs SQL 80 first.
// Stops after about 4.5 s (admin-docs has the default time limit) and answers `next`: the page calls again from there. Safe to run again (files are overwritten).

const URL_ = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SECRET_KEY;
const BUCKET = 'game-dogs';
const DOG_RE = /^[0-9a-f-]{36}$/, PK_RE = /^[A-Za-z0-9_-]{1,40}$/;
const FILES = ['yard.webp', 'yard-hd.webp', ...['sit', 'happy', 'pet', 'eat', 'stand', 'run', 'jump', 'shake'].map(p => `care-${p}.webp`), 'pack.json'];

async function upload(path, body, type) {
  const r = await fetch(`${URL_}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': type, 'Cache-Control': 'max-age=31536000', 'x-upsert': 'true' },
    body
  });
  if (!r.ok) throw new Error(`Speicher ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

export async function gameSeed(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const { adminPassword, from } = req.body || {};
  if (typeof adminPassword !== 'string' || !adminPassword) return res.status(400).json({ error: 'Passwort fehlt' });
  // (each password guess counts: 60 calls an hour per visitor are plenty for 87 dogs at about 4 per call)
  if (!(await brake(req, 'game-seed', 60, 3600))) return res.status(429).json({ error: 'Zu viele Versuche, bitte später' });
  try {
    if ((await rpc('check_admin_full', { p_password: adminPassword })) !== true) return res.status(401).json({ error: 'Falsches Passwort oder kein Haupt-Admin' });
    const base = API_ORIGIN();
    const list = await (await fetch(`${base}/game-dogs-seed/index.json`)).json().catch(() => null);
    if (!Array.isArray(list)) return res.status(404).json({ error: 'Keine Startpakete gefunden' });
    const out = { done: 0, next: null, total: list.length, skipped: [] }, t0 = Date.now();
    for (let i = Math.max(0, Number(from) || 0); i < list.length; i++) {
      if (Date.now() - t0 > 4500) { out.next = i; break; }
      const { dog, v } = list[i] || {};
      if (!DOG_RE.test(String(dog || '')) || !PK_RE.test(String(v || ''))) continue;
      for (const f of FILES) {
        const r = await fetch(`${base}/game-dogs-seed/${dog}/${f}`);
        if (!r.ok) throw new Error(`Startpaket ${dog} ${f}: ${r.status}`);
        await upload(`${dog}/${v}/${f}`, Buffer.from(await r.arrayBuffer()), f.endsWith('.json') ? 'application/json' : 'image/webp');
      }
      try { await rpc('server_game_art_seed', { p_dog: dog, p_pk: v }); out.done++; }
      catch (e) { out.skipped.push(dog); }   // (a dog that is not in the portal any more)
    }
    return res.status(200).json(out);
  } catch (e) {
    console.error('game-dogs-seed', e.message);
    return res.status(500).json({ error: e.message || 'Serverfehler' });
  }
}
