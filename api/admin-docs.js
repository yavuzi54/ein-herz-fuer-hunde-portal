import { rpc, onlyPost, sendBatch, lang2, brake, visitorKey } from './_lib.js';
import crypto from 'node:crypto';
import { givingTemplates, GIVING_FROM, TEAM_EMAIL } from './_giving.js';
import { gameSeed } from './_gameseed.js';

// Private documents (TRACES, Verträge …) in the private "admin-docs" bucket.
// The browser never gets the secret key: it asks this function for short-lived links.
const URL_ = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SECRET_KEY;
const BUCKET = 'admin-docs';
const MAX_BYTES = 25 * 1024 * 1024;
const KAST_BUCKET = 'kastration-belege';

async function storage(path, method, body) {
  const r = await fetch(`${URL_}/storage/v1${path}`, {
    method,
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await r.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
  if (!r.ok) throw new Error((data && (data.message || data.error)) || `Storage HTTP ${r.status}`);
  return data;
}

const safeName = n => String(n || 'datei')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/ä/gi, 'ae').replace(/ö/gi, 'oe').replace(/ü/gi, 'ue').replace(/ß/g, 'ss')
  .replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(-80) || 'datei';

// Office login (SQL 79): the password is checked once here, with a lockout per visitor, and becomes a session token that
// the portal and the app send instead of the password. 503 'no-sessions' = SQL 79 is not there yet, the caller then goes
// on with the plain password as before.
async function adminLogin(req, res) {
  const { password, device } = req.body || {};
  if (typeof password !== 'string' || !password || password.length > 200) return res.status(400).json({ error: 'Falsches Passwort', code: 'wrong' });
  res.setHeader('Cache-Control', 'no-store');
  try {
    const r = await rpc('server_admin_login', { p_password: password, p_device: device === 'app' ? 'app' : 'web', p_ip_hash: visitorKey(req) });
    if (r && r.token) return res.status(200).json(r);
    const code = r && r.error;
    if (code === 'locked' || code === 'busy') return res.status(429).json({ error: 'Zu viele Versuche', code });
    if (code === 'wrong') return res.status(401).json({ error: 'Falsches Passwort', code });
    throw new Error('Unerwartete Antwort');
  } catch (e) {
    if (e.status === 404) return res.status(503).json({ error: 'Noch nicht verfügbar', code: 'no-sessions' });
    console.error('admin-login', e.message);
    return res.status(500).json({ error: 'Serverfehler', code: 'server' });
  }
}

export default async function handler(req, res) {
  if (!onlyPost(req, res)) return;
  const { adminPassword, staffToken, action, fileName, size, id } = req.body || {};
  if (action === 'admin-login') return adminLogin(req, res);
  if (action === 'media-upload-url') return mediaUpload(req, res);
  if (action === 'game-art-seed') return gameSeed(req, res);   // (game dogs starter packs, SQL 80: full admins only, checked in there)
  if (staffToken && action) return staffDocs(req, res);
  if (!adminPassword || !action) return res.status(400).json({ error: 'Missing fields' });
  try {
    const ok = await rpc('check_admin', { p_password: adminPassword });
    if (ok !== true) return res.status(401).json({ error: 'Falsches Passwort' });

    if (action === 'upload-url') {
      if (size && Number(size) > MAX_BYTES) return res.status(400).json({ error: 'Datei zu groß (max. 25 MB)' });
      const path = `docs/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName(fileName)}`;
      const r = await storage(`/object/upload/sign/${BUCKET}/${path}`, 'POST', {});
      const token = new URLSearchParams(String(r.url || '').split('?')[1] || '').get('token');
      if (!token) throw new Error('Kein Upload-Token');
      return res.status(200).json({ path, token });
    }
    if (action === 'download-url') {
      const path = await rpc('admin_document_path', { p_password: adminPassword, p_id: id });
      if (!path) return res.status(404).json({ error: 'Dokument nicht gefunden' });
      const r = await storage(`/object/sign/${BUCKET}/${path}`, 'POST', { expiresIn: 300 });
      return res.status(200).json({ url: `${URL_}/storage/v1${r.signedURL}` });
    }
    if (action === 'delete') {
      const path = await rpc('admin_delete_document', { p_password: adminPassword, p_id: id });
      if (path) { try { await storage(`/object/${BUCKET}`, 'DELETE', { prefixes: [path] }); } catch (_) {} }
      return res.status(200).json({ ok: true });
    }
    // Jerry hilft! (SQL 44): vet invoices + payment proofs go into the PUBLIC bucket "kastration-belege" (max 10 MB, PDF/JPG/PNG)
    if (action === 'kast-upload-url') {
      if (size && Number(size) > 10 * 1024 * 1024) return res.status(400).json({ error: 'Datei zu groß (max. 10 MB)' });
      if (!/\.(pdf|jpe?g|png)$/i.test(String(fileName || ''))) return res.status(400).json({ error: 'Nur PDF, JPG oder PNG' });
      const path = `r/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName(fileName)}`;
      const r = await storage(`/object/upload/sign/${KAST_BUCKET}/${path}`, 'POST', {});
      const token = new URLSearchParams(String(r.url || '').split('?')[1] || '').get('token');
      if (!token) throw new Error('Kein Upload-Token');
      return res.status(200).json({ bucket: KAST_BUCKET, path, token, url: `${URL_}/storage/v1/object/public/${KAST_BUCKET}/${path}` });
    }
    if (action === 'kast-delete') {
      const u = await rpc('admin_kast_delete_doc', { p_password: adminPassword, p_id: id });
      const m = String(u || '').match(new RegExp(`/object/public/${KAST_BUCKET}/(r/[A-Za-z0-9._-]+)$`));
      if (m) { try { await storage(`/object/${KAST_BUCKET}`, 'DELETE', { prefixes: [m[1]] }); } catch (_) {} }
      return res.status(200).json({ ok: true });
    }
    // Jerry hilft! round mail (SQL 53): Michael's "Schau, was wir gemeinsam geschafft haben!" to everyone whose online donation went
    // into this round. The database checks the round (completed, invoice online, animals in the gallery) and marks it before
    // anything goes out, so it is sent only once; if not a single mail went out, the mark is taken off again so the team can retry.
    if (action === 'kast-round-mail') {
      if (!UUID.test(String(id || ''))) return res.status(400).json({ error: 'Promise fehlt' });
      const m = await rpc('server_kast_round_mail', { p_round: id });
      const people = Array.isArray(m && m.recipients) ? m.recipients : [];
      let sent = 0;
      try {
        for (let k = 0; k < people.length; k += 100) {   // Resend: at most 100 per batch
          const part = people.slice(k, k + 100);
          await sendBatch(part.map(p => ({ to: p.email, from: GIVING_FROM(), replyTo: TEAM_EMAIL(), ...givingTemplates.kastRoundDone({ ...m, lang: lang2(p.lang), token: p.token }) })));
          sent += part.length;
          if (k + 100 < people.length) await new Promise(r => setTimeout(r, 600));
        }
      } catch (e) {
        console.error('kast-round-mail', e.message);
        if (!sent) { try { await rpc('server_kast_round_mail_reset', { p_round: id }); } catch (_) {} }
        return res.status(502).json({ error: (sent ? `Nur ${sent} von ${people.length} Mails verschickt: ` : 'Mail ging nicht raus: ') + e.message, sent });
      }
      return res.status(200).json({ ok: true, sent });
    }
    if (action === 'discard') { // upload finished but saving the entry failed: remove the file again
      const p = String(req.body.path || '');
      if (/^docs\/[A-Za-z0-9._-]+$/.test(p)) { try { await storage(`/object/${BUCKET}`, 'DELETE', { prefixes: [p] }); } catch (_) {} }
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'Unknown action' });
  } catch (e) {
    const wrongPw = /Falsches Passwort/.test(e.message);
    return res.status(wrongPw ? 401 : 500).json({ error: wrongPw ? 'Falsches Passwort' : e.message });
  }
}

// Team in Bosnia (SQL 42, native app): own session token instead of the admin password. They only reach documents of
// their own dogs that are shared with them (staff_visible), can add new ones, never delete.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function staffDocs(req, res) {
  const { staffToken, action, fileName, size, id, dogId, path, docType } = req.body || {};
  const tok = String(staffToken || '');
  try {
    if (action === 'upload-url') {
      if (!UUID.test(String(dogId || ''))) return res.status(400).json({ error: 'Hund fehlt' });
      if (size && Number(size) > MAX_BYTES) return res.status(400).json({ error: 'Datei zu groß (max. 25 MB)' });
      await rpc('server_field_doc_access', { p_token: tok, p_dog: dogId });
      const p = `docs/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName(fileName)}`;
      const r = await storage(`/object/upload/sign/${BUCKET}/${p}`, 'POST', {});
      const token = new URLSearchParams(String(r.url || '').split('?')[1] || '').get('token');
      if (!token) throw new Error('Kein Upload-Token');
      return res.status(200).json({ path: p, token });
    }
    if (action === 'add') {
      if (!UUID.test(String(dogId || ''))) return res.status(400).json({ error: 'Hund fehlt' });
      const p = String(path || '');
      try {
        const newId = await rpc('server_field_add_document', { p_token: tok, p_dog: dogId, p_path: p, p_name: String(fileName || 'Datei'),
          p_type: String(docType || 'health'), p_size: Number(size) || null });
        return res.status(200).json({ id: newId });
      } catch (e) {
        // Remove the uploaded file again, but only a stray one: never for a caller without access, and never a file that
        // belongs to a document. (Before, anybody who knew a file's path could delete it with a wrong token. Review 22 Dec 2026.)
        try {
          await rpc('server_field_doc_access', { p_token: tok, p_dog: dogId });
          if (/^docs\/[A-Za-z0-9._-]+$/.test(p) && (await rpc('server_document_path_free', { p_path: p })) === true)
            await storage(`/object/${BUCKET}`, 'DELETE', { prefixes: [p] });
        } catch (_) {}   // no access, or SQL 78 not run yet: the file stays (private bucket)
        throw e;
      }
    }
    if (action === 'download-url') {
      if (!UUID.test(String(id || ''))) return res.status(400).json({ error: 'Dokument fehlt' });
      const p = await rpc('server_field_document_path', { p_token: tok, p_id: id });
      if (!p) return res.status(404).json({ error: 'Dokument nicht gefunden' });
      const r = await storage(`/object/sign/${BUCKET}/${p}`, 'POST', { expiresIn: 300 });
      return res.status(200).json({ url: `${URL_}/storage/v1${r.signedURL}` });
    }
    return res.status(400).json({ error: 'Unknown action' });
  } catch (e) {
    const denied = /Sitzung|Kein Zugriff/.test(e.message);
    return res.status(denied ? 401 : 500).json({ error: denied ? e.message : 'Fehler beim Dokument' });
  }
}

// ---------- Upload links for the public buckets (security review 20 Dec 2026, #3 + #6) ----------
// Until now the portal and the app uploaded photos with the public key, so anyone could put any file into dog-photos,
// happy-tails-media, site-documents or team-media. Now they ask here for one-time upload links, for names chosen here
// (the same shapes as before, so every URL check in the database still matches). Team buckets need the admin password
// (staff logins count) or a Bosnia team login; dog-photos also takes a cooperation partner's login (partner area: they
// add and edit their own dogs, SQL 22). The Happy-End bucket also takes visitors (public Happy End form, family
// and partner updates in the app), with a brake per visitor and an hourly cap for everyone. SQL 72 then removes the old
// "anyone may upload / list" rules, so it runs only after the new index.html is live.
//   photo = opt/<id>.jpg + opt/<id>-t.jpg (1600 + 640 px JPG)   plain = <id>.jpg|png (photo the browser could not shrink)
//   video = <id>.mp4|mov|webm (team-media: v/<id>.mp4|mov)       doc = <id>.pdf|png|jpg (site documents)
const MEDIA = {
  'dog-photos':        { admin: true, partner: true, kinds: ['photo', 'plain'] },
  'happy-tails-media': { admin: true, visitor: true, kinds: ['photo', 'plain', 'video'] },
  'site-documents':    { admin: true, kinds: ['doc'] },
  'team-media':        { admin: true, staff: true, kinds: ['photo', 'video'] },
};
const MEDIA_EXT = { plain: ['jpg', 'jpeg', 'png'], video: ['mp4', 'mov', 'webm'], doc: ['pdf', 'png', 'jpg', 'jpeg'] };
const MEDIA_MB = { photo: 10, plain: 5, video: 20, doc: 10 };  // what the portal and the app check before uploading; team videos 60 MB
const BUSY = 'Gerade kommen sehr viele Fotos an. Bitte versuch es in einer Stunde noch einmal.';

// admin (main password or a staff login), partner (cooperation login), staff (Bosnia team), visitor, or null = not allowed here
async function mediaWho(body, rules) {
  const pw = String(body.adminPassword || ''), tok = String(body.staffToken || '');
  if (rules.admin && pw) {
    try { if ((await rpc('check_admin', { p_password: pw })) === true) return 'admin'; }
    catch (e) { if (!/Passwort/.test(e.message)) throw e; }
  }
  if (rules.partner && body.partnerSlug && body.partnerPassword) {
    try { await rpc('partner_login', { p_slug: String(body.partnerSlug), p_password: String(body.partnerPassword) }); return 'partner'; }
    catch (e) { if (!/Passwort/.test(e.message)) throw e; }
  }
  if (rules.staff && tok) {
    try { await rpc('field_me', { p_token: tok }); return 'staff'; }
    catch (e) { if (!/Sitzung/.test(e.message)) throw e; }
  }
  return rules.visitor ? 'visitor' : null;
}

export async function mediaUpload(req, res) {
  const body = req.body || {};
  const bucket = String(body.bucket || ''), kind = String(body.kind || '');
  const rules = Object.prototype.hasOwnProperty.call(MEDIA, bucket) ? MEDIA[bucket] : null;
  if (!rules || !rules.kinds.includes(kind)) return res.status(400).json({ error: 'Unbekannter Speicherort' });
  const ext = kind === 'photo' ? 'jpg' : String(body.ext || '').toLowerCase().replace(/^\./, '');
  if ((kind !== 'photo' && !MEDIA_EXT[kind].includes(ext)) || (bucket === 'team-media' && ext === 'webm'))
    return res.status(400).json({ error: 'Dateityp nicht erlaubt' });
  const maxMb = bucket === 'team-media' && kind === 'video' ? 60 : MEDIA_MB[kind];
  if (Number(body.size) > maxMb * 1024 * 1024) return res.status(400).json({ error: `Datei zu groß (max. ${maxMb} MB)` });
  try {
    const who = await mediaWho(body, rules);
    if (!who) {
      const staffOnly = rules.staff && body.staffToken && !body.adminPassword;
      return res.status(401).json({ error: staffOnly ? 'Sitzung abgelaufen, bitte neu anmelden' : 'Falsches Passwort' });
    }
    if (who === 'visitor') {
      if (!(await brake(req, 'upload', 40, 3600))) return res.status(429).json({ error: BUSY, code: 'busy' });
      let all = true;   // hourly cap for all visitors together; like brake(), it stays off until SQL 69 is run
      try { all = (await rpc('server_rate_hit', { p_bucket: 'upload-all', p_key: 'all', p_max: 400, p_window_seconds: 3600 })) !== false; } catch (_) {}
      if (!all) return res.status(429).json({ error: BUSY, code: 'busy' });
    }
    const id = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    const paths = kind === 'photo' ? [`opt/${id}.jpg`, `opt/${id}-t.jpg`]
      : kind === 'video' && bucket === 'team-media' ? [`v/${id}.${ext}`]
      : [`${id}.${ext}`];
    const uploads = await Promise.all(paths.map(async p => {
      const r = await storage(`/object/upload/sign/${bucket}/${p}`, 'POST', {});
      const token = new URLSearchParams(String(r.url || '').split('?')[1] || '').get('token');
      if (!token) throw new Error('Kein Upload-Token');
      return { path: p, token };
    }));
    return res.status(200).json({ bucket, uploads, url: `${URL_}/storage/v1/object/public/${bucket}/${paths[0]}` });
  } catch (e) {
    console.error('media-upload-url', bucket, e.message);
    return res.status(500).json({ error: 'Hochladen geht gerade nicht. Bitte versuch es gleich noch einmal.' });
  }
}
