import { rpc, onlyPost, sendBatch, lang2 } from './_lib.js';
import { givingTemplates, GIVING_FROM, TEAM_EMAIL } from './_giving.js';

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

export default async function handler(req, res) {
  if (!onlyPost(req, res)) return;
  const { adminPassword, staffToken, action, fileName, size, id } = req.body || {};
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
      if (!UUID.test(String(id || ''))) return res.status(400).json({ error: 'Versprechen fehlt' });
      const m = await rpc('server_kast_round_mail', { p_round: id });
      const people = Array.isArray(m && m.recipients) ? m.recipients : [];
      let sent = 0;
      try {
        for (let k = 0; k < people.length; k += 100) {   // Resend: at most 100 per batch
          const part = people.slice(k, k + 100);
          await sendBatch(part.map(p => ({ to: p.email, from: GIVING_FROM(), replyTo: TEAM_EMAIL(), ...givingTemplates.kastRoundDone({ ...m, lang: lang2(p.lang) }) })));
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
        if (/^docs\/[A-Za-z0-9._-]+$/.test(p)) { try { await storage(`/object/${BUCKET}`, 'DELETE', { prefixes: [p] }); } catch (_) {} }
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
