// Sends the waiting push notifications (push_outbox, SQL 16 + 40) to the app: Android via Firebase Cloud Messaging
// (HTTP v1), iOS via Apple Push Notification service (token key .p8). Setup: docs/PUSH-SETUP.md.
// Not its own endpoint (Vercel Hobby: max 12 functions): reached as POST /api/feed?action=push, called by Supabase pg_cron every 5 minutes with "Authorization: Bearer CRON_SECRET".
// Env: CRON_SECRET, FCM_SERVICE_ACCOUNT (the Firebase service-account JSON, one line),
//      APNS_KEY (.p8 file content), APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID (default com.einherzfuerhunde.app),
//      APNS_SANDBOX=1 only for Xcode debug builds.
// Without keys for a platform, its pushes simply wait (not marked as sent). Push texts never contain message text.
import crypto from 'node:crypto';
import http2 from 'node:http2';
import { rpc, sendEmail } from './_lib.js';
import { givingTemplates } from './_giving.js';

export const TEXTS = {
  de: {
    message_user: ['Neue Nachricht', 'Das Team von Ein Herz für Hunde hat dir geschrieben.'],
    message_admin: ['Neue Nachricht', 'Eine Interessentin oder ein Interessent hat geschrieben.'],
    application: ['Neue Selbstauskunft', 'Eine neue Selbstauskunft ist eingegangen.'],
    stage_approved: ['Du bist freigegeben', 'Du kannst jetzt alle Hunde im Detail ansehen.'],
    stage_homecheck: ['Nächster Schritt: Hausbesuch', 'Wir melden uns wegen des Hausbesuchs bei dir.'],
    stage_contract: ['Dein Schutzvertrag ist bereit', 'Du kannst ihn jetzt in der App ansehen und unterschreiben.'],
    stage_completed: ['Willkommen in der Familie', 'Die Vermittlung ist abgeschlossen. Danke!'],
    transport: d => [`${d} ist unterwegs zu dir`, `Heute ist Transporttag. ${d} ist auf dem Weg.`],
    news: (title) => ['Neues aus Bihać', title || 'Es gibt Neuigkeiten.'],
    task: d => ['Neue Aufgabe', d ? `Es gibt eine neue Aufgabe für ${d}.` : 'Es gibt eine neue Aufgabe für dich.'],
    approval: d => ['Bitte prüfen', d ? `Fotos für ${d} warten auf deine Freigabe.` : 'Eine erledigte Aufgabe wartet auf deine Freigabe.'],
    team_chat: ['Team-Chat', 'Neue Nachricht im Team-Chat.']
  },
  en: {
    message_user: ['New message', 'The Ein Herz für Hunde team wrote to you.'],
    message_admin: ['New message', 'An applicant has written.'],
    application: ['New application', 'A new application has arrived.'],
    stage_approved: ['You are approved', 'You can now see all dogs in detail.'],
    stage_homecheck: ['Next step: home visit', 'We will contact you about the home visit.'],
    stage_contract: ['Your adoption contract is ready', 'You can now view and sign it in the app.'],
    stage_completed: ['Welcome to the family', 'The adoption is complete. Thank you!'],
    transport: d => [`${d} is on the way to you`, `Today is transport day. ${d} is on the way.`],
    news: (title) => ['News from Bihać', title || 'There is news.'],
    task: d => ['New task', d ? `There is a new task for ${d}.` : 'There is a new task for you.'],
    approval: d => ['Please check', d ? `Photos of ${d} are waiting for your approval.` : 'A finished task is waiting for your approval.'],
    team_chat: ['Team chat', 'New message in the team chat.']
  },
  // Bosnian: only staff pushes (field staff phones get nothing else). To be checked by a native speaker.
  bs: {
    task: d => ['Novi zadatak', d ? `Imaš novi zadatak za ${d}.` : 'Imaš novi zadatak.'],
    team_chat: ['Timski chat', 'Nova poruka u timskom chatu.']
  }
};

export function textFor(row, lang) {
  if (lang === 'bs' && TEXTS.bs[row.kind]) { const b = TEXTS.bs[row.kind]; return typeof b === 'function' ? b(String(row.detail || '').slice(0, 40)) : b; }
  const T = TEXTS[lang === 'en' ? 'en' : 'de'];
  if (row.kind === 'task' || row.kind === 'approval') return T[row.kind](String(row.detail || '').slice(0, 40));
  if (row.kind === 'team_chat') return T.team_chat;
  if (row.kind === 'message') return row.view === 'admin' ? T.message_admin : T.message_user;
  if (row.kind === 'application') return T.application;
  if (row.kind === 'stage') return T['stage_' + row.detail] || T.stage_approved;
  if (row.kind === 'transport') return T.transport(String(row.detail || 'Dein Hund').slice(0, 40));
  return T.news(row.title ? String(row.title).slice(0, 120) : '');
}

const b64url = b => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

// ---------- Firebase (Android) ----------
let fcmCache = null;
async function fcmAccess(sa) {
  if (fcmCache && fcmCache.exp > Date.now() + 60000) return fcmCache.token;
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = crypto.createSign('RSA-SHA256').update(`${head}.${body}`).sign(sa.private_key);
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${body}.${b64url(sig)}` })
  });
  const j = await r.json();
  if (!r.ok) throw new Error('FCM auth ' + (j.error_description || r.status));
  fcmCache = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return fcmCache.token;
}
async function sendFcm(sa, token, title, body, view) {
  const access = await fcmAccess(sa);
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST', headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token, notification: { title, body }, data: { view }, android: { priority: 'high' } } })
  });
  if (r.ok) return 'ok';
  const j = await r.json().catch(() => ({}));
  const code = JSON.stringify(j);
  return /UNREGISTERED|INVALID_ARGUMENT|NOT_FOUND/.test(code) && r.status !== 401 ? 'bad' : 'fail';
}

// ---------- APNs (iOS) ----------
let apnsJwt = null;
function apnsToken(env) {
  if (apnsJwt && apnsJwt.at > Date.now() - 40 * 60000) return apnsJwt.token;   // Apple: renew every 20-60 min
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: env.APNS_KEY_ID }));
  const body = b64url(JSON.stringify({ iss: env.APNS_TEAM_ID, iat: now }));
  const key = String(env.APNS_KEY).replace(/\\n/g, '\n');
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
  apnsJwt = { token: `${head}.${body}.${b64url(sig)}`, at: Date.now() };
  return apnsJwt.token;
}
function sendApns(env, session, token, title, body, view) {
  return new Promise(resolve => {
    const req = session.request({
      ':method': 'POST', ':path': `/3/device/${token}`,
      authorization: `bearer ${apnsToken(env)}`, 'apns-topic': env.APNS_BUNDLE_ID || 'com.einherzfuerhunde.app',
      'apns-push-type': 'alert', 'apns-priority': '10', 'content-type': 'application/json'
    });
    let status = 0, data = '';
    req.on('response', h => { status = h[':status']; });
    req.on('data', c => { data += c; });
    req.on('end', () => resolve(status === 200 ? 'ok' : (status === 410 || /BadDeviceToken|Unregistered|DeviceTokenNotForTopic/.test(data)) ? 'bad' : 'fail'));
    req.on('error', () => resolve('fail'));
    req.end(JSON.stringify({ aps: { alert: { title, body }, sound: 'default' }, view }));
  });
}

export async function pushHandler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'unauthorized' });
  const staff = await staffJobs();
  const env = process.env;
  let sa = null;
  try { sa = env.FCM_SERVICE_ACCOUNT ? JSON.parse(env.FCM_SERVICE_ACCOUNT) : null; } catch (_) { sa = null; }
  const apnsOn = !!(env.APNS_KEY && env.APNS_KEY_ID && env.APNS_TEAM_ID);
  if (!sa && !apnsOn) return res.status(200).json({ skipped: 'no push keys yet', staff });

  try { await rpc('server_push_transport_day', {}); } catch (e) { console.warn('transport day', e.message); }
  const rows = await rpc('server_push_pending', { p_limit: 50 });
  const sent = [], failed = [], bad = [], stats = { ok: 0, bad: 0, fail: 0, waiting: 0 };
  let session = null;
  try {
    for (const row of rows || []) {
      let rowFail = false;
      for (const t of row.tokens || []) {
        const [title, body] = textFor(row, t.lang);
        let r;
        if (t.platform === 'android') { if (!sa) { stats.waiting++; continue; } r = await sendFcm(sa, t.token, title, body, row.view).catch(() => 'fail'); }
        else {
          if (!apnsOn) { stats.waiting++; continue; }
          if (!session) session = http2.connect(env.APNS_SANDBOX === '1' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com');
          r = await sendApns(env, session, t.token, title, body, row.view);
        }
        stats[r]++;
        if (r === 'bad') bad.push(t.token);
        if (r === 'fail') rowFail = true;
      }
      (rowFail ? failed : sent).push(row.id);
    }
  } finally { if (session) session.close(); }
  await rpc('server_push_done', { p_sent: sent, p_failed: failed, p_bad_tokens: bad });
  return res.status(200).json({ rows: (rows || []).length, ...stats, staff });
}

// Staff area (SQL 41), runs with every push round even before the push keys exist:
// reminder tasks from the dog records, and the photo email for wishes the team finished in the app.
export async function staffJobs() {
  const out = { reminders: 0, wishMails: 0 };
  try { out.reminders = await rpc('server_staff_reminders', {}); } catch (e) { console.warn('staff reminders', e.message); }
  let wishes = [];
  try { wishes = await rpc('server_staff_wish_mails', {}) || []; } catch (e) { console.warn('staff wish mails', e.message); }
  for (const w of wishes) {
    const sent = [];
    for (const d of w.donors || []) {
      try { await sendEmail(d.email, givingTemplates.photo(w, d)); sent.push(d.id); out.wishMails++; }
      catch (e) { console.error('wish photo email', e.message); }
    }
    try { await rpc('server_staff_wish_mailed', { p_wish: w.wish_id, p_donations: sent }); } catch (e) { console.warn('wish mailed', e.message); }
  }
  return out;
}
