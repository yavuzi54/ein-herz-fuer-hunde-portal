// Sends the waiting push notifications (push_outbox, SQL 16 + 40) to the app: Android via Firebase Cloud Messaging
// (HTTP v1), iOS via Apple Push Notification service (token key .p8). Setup: docs/PUSH-SETUP.md.
// Not its own endpoint (Vercel Hobby: max 12 functions): reached as POST /api/feed?action=push, called by Supabase pg_cron every 5 minutes with "Authorization: Bearer CRON_SECRET".
// Env: CRON_SECRET, FCM_SERVICE_ACCOUNT (the Firebase service-account JSON, one line),
//      APNS_KEY (.p8 file content), APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID (default com.einherzfuerhunde.app),
//      APNS_SANDBOX=1 only for Xcode debug builds.
// Without keys for a platform, its pushes simply wait (not marked as sent). Push texts never contain message text.
import crypto from 'node:crypto';
import http2 from 'node:http2';
import { rpc, sendEmail, thumbOf } from './_lib.js';
import { givingTemplates, thanksLink, TEAM_EMAIL } from './_giving.js';
import { mailShell, mailBtn } from './_mail.js';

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
    news: (title) => ['Neues aus Bosnien', title || 'Es gibt Neuigkeiten.'],
    task: d => ['Neue Aufgabe', d ? `Es gibt eine neue Aufgabe für ${d}.` : 'Es gibt eine neue Aufgabe für dich.'],
    approval: d => ['Bitte prüfen', d ? `Fotos für ${d} warten auf deine Freigabe.` : 'Eine erledigte Aufgabe wartet auf deine Freigabe.'],
    team_chat: ['Team-Chat', 'Neue Nachricht im Team-Chat.'],
    // SQL 46 + 48: dog updates (adopters, partners, team), comments, moderation, found dogs
    story: d => [d ? `Neues von ${d}` : 'Neues von einem Hund', d ? `Es gibt ein neues Update zu ${d}.` : 'Es gibt ein neues Update.'],
    story_ok: d => ['Dein Update ist online', d ? `Danke! Alle können jetzt sehen, wie es ${d} geht.` : 'Danke! Alle können es jetzt sehen.'],
    comment: d => ['Neuer Kommentar', d ? `Jemand hat dein Update zu ${d} kommentiert.` : 'Jemand hat dein Update kommentiert.'],
    update_review: d => ['Bitte prüfen', d ? `Ein Update zu ${d} wartet auf Freigabe.` : 'Ein Update wartet auf Freigabe.'],
    report: () => ['Meldung', 'Ein Beitrag oder Kommentar wurde gemeldet.'],
    found: d => ['Fundhund gemeldet', d ? `${d} hat einen gefundenen Hund gemeldet.` : 'Ein gefundener Hund wurde gemeldet.'],
    newdog: d => ['Neuer Hund vom Team', d ? `${d} (privat, noch nicht in der Vermittlung)` : 'Das Team in Bosnien hat einen neuen Hund eingetragen.'],   // SQL 63
    match: d => ['Neuer Hund für dich', d ? `${d} sucht ein Zuhause und passt zu deiner Suche.` : 'Ein neuer Hund passt zu deiner Suche.'],   // SQL 71
    // SQL 75: Zuhause-Jubiläum (detail "year|2|Oskar"), same titles as the app's card
    homeday: (k, n, name) => { const d = name || 'Dein Hund'; return [({ week: `${d} ist seit einer Woche bei dir!`, month1: `${d} ist seit einem Monat bei dir!`,
      days100: `100 Tage zuhause: ${d}!`, month6: `${d} ist seit einem halben Jahr bei dir!`, year: n > 1 ? `${d} ist seit ${n} Jahren bei dir!` : `${d} ist seit einem Jahr bei dir!` })[k]
      || `${d} ist bei dir zuhause!`, name ? `Wie geht es ${name}? Teil ein Foto mit allen, die ${name} kennen.` : 'Wie geht es deinem Hund? Teil ein Foto mit der Community.']; },
    // SQL 51: transport day live (detail "abfahrt|Luna"), lost dogs, foster homes
    transport_step: (s, d) => ({
      abfahrt: [`${d || 'Dein Hund'} ist losgefahren`, 'Der Transport aus Bihać ist jetzt unterwegs.'],
      grenze: [`${d || 'Dein Hund'} ist an der Grenze`, 'Der Transport ist gerade an der Grenze.'],
      ankunft: [`${d || 'Dein Hund'} ist angekommen`, 'Der Transport ist angekommen.']
    })[s],
    lost: d => ['Hund entlaufen', d ? `${d}: Eine Familie meldet ihren Hund als entlaufen.` : 'Eine Familie meldet ihren Hund als entlaufen.'],
    lost_found: d => ['Wieder da', d ? `${d} ist wieder zu Hause.` : 'Ein entlaufener Hund ist wieder zu Hause.'],
    foster: () => ['Neue Pflegestelle', 'Jemand möchte Pflegestelle werden.']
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
    news: (title) => ['News from Bosnia', title || 'There is news.'],
    task: d => ['New task', d ? `There is a new task for ${d}.` : 'There is a new task for you.'],
    approval: d => ['Please check', d ? `Photos of ${d} are waiting for your approval.` : 'A finished task is waiting for your approval.'],
    team_chat: ['Team chat', 'New message in the team chat.'],
    story: d => [d ? `News from ${d}` : 'News from a dog', d ? `There is a new update about ${d}.` : 'There is a new update.'],
    story_ok: d => ['Your update is online', d ? `Thank you! Everyone can now see how ${d} is doing.` : 'Thank you! Everyone can see it now.'],
    comment: d => ['New comment', d ? `Someone commented on your update about ${d}.` : 'Someone commented on your update.'],
    update_review: d => ['Please check', d ? `An update about ${d} is waiting for approval.` : 'An update is waiting for approval.'],
    report: () => ['Report', 'A post or comment was reported.'],
    found: d => ['Found dog reported', d ? `${d} reported a found dog.` : 'A found dog was reported.'],
    newdog: d => ['New dog from the team', d ? `${d} (private, not up for adoption yet)` : 'The team in Bosnia added a new dog.'],
    match: d => ['A new dog for you', d ? `${d} is looking for a home and fits your search.` : 'A new dog fits your search.'],
    homeday: (k, n, name) => { const d = name || 'Your dog'; return [({ week: `${d} has been with you for a week!`, month1: `${d} has been with you for a month!`,
      days100: `100 days at home: ${d}!`, month6: `${d} has been with you for half a year!`, year: n > 1 ? `${d} has been with you for ${n} years!` : `${d} has been with you for a year!` })[k]
      || `${d} is at home with you!`, name ? `How is ${name} doing? Share a photo with everyone who knows ${name}.` : 'How is your dog doing? Share a photo with the community.']; },
    transport_step: (s, d) => ({
      abfahrt: [`${d || 'Your dog'} is on the road`, 'The transport from Bihać has left.'],
      grenze: [`${d || 'Your dog'} is at the border`, 'The transport is at the border right now.'],
      ankunft: [`${d || 'Your dog'} has arrived`, 'The transport has arrived.']
    })[s],
    lost: d => ['Dog lost', d ? `${d}: a family reports their dog as lost.` : 'A family reports their dog as lost.'],
    lost_found: d => ['Back home', d ? `${d} is back home.` : 'A lost dog is back home.'],
    foster: () => ['New foster home', 'Someone wants to become a foster home.']
  },
  // Bosnian: only staff pushes (field staff phones get nothing else). To be checked by a native speaker.
  bs: {
    task: d => ['Novi zadatak', d ? `Imaš novi zadatak. Pas: ${d}.` : 'Imaš novi zadatak.'],
    team_chat: ['Timski chat', 'Nova poruka u timskom chatu.']
  }
};

export function textFor(row, lang) {
  if (lang === 'bs' && TEXTS.bs[row.kind]) { const b = TEXTS.bs[row.kind]; return typeof b === 'function' ? b(String(row.detail || '').slice(0, 40)) : b; }
  const T = TEXTS[lang === 'en' ? 'en' : 'de'];
  // SQL 59: the main admin's own push ("Mitteilung senden" in the app): their title + text as written
  if (row.kind === 'custom') return [String(row.title || 'Ein Herz für Hunde').slice(0, 60), String(row.detail || '').slice(0, 180)];
  if (row.kind === 'task' || row.kind === 'approval') return T[row.kind](String(row.detail || '').slice(0, 40));
  if (row.kind === 'team_chat') return T.team_chat;
  if (row.kind === 'message') return row.view === 'admin' ? T.message_admin : T.message_user;
  if (row.kind === 'application') return T.application;
  if (row.kind === 'stage') return T['stage_' + row.detail] || T.stage_approved;
  if (row.kind === 'transport') return T.transport(String(row.detail || 'Dein Hund').slice(0, 40));
  if (COMMUNITY_KINDS.includes(row.kind)) return T[row.kind](String(row.detail || '').slice(0, 40));
  if (row.kind === 'homeday') {
    const [k, n, ...name] = String(row.detail || '').split('|');
    return T.homeday(k, Number(n) || 1, name.join('|').trim().slice(0, 40));
  }
  if (row.kind === 'transport_step') {
    const [step, dog] = String(row.detail || '').split('|');
    const r = T.transport_step(step, String(dog || '').slice(0, 40));
    if (r) return r;
  }
  return T.news(row.title ? String(row.title).slice(0, 120) : '');
}
const COMMUNITY_KINDS = ['story', 'story_ok', 'comment', 'update_review', 'report', 'found', 'lost', 'lost_found', 'foster', 'newdog', 'match'];

// Quiet night (21 Dec 2026, rule of the app ideas doc: "no pushes at night"): pushes that can wait (news posts, dog updates, comments,
// "your update is online", a new dog that fits a saved search, the anniversary push) stay in the queue from 22:00 to 7:30 Vienna time and go
// out with the first run in the morning. Chat, adoption steps, transport day, lost dogs, the main admin's own push and
// everything for the team always go out at once. PUSH_QUIET_HOURS="22:00-07:30" (default) or "off".
export const pushClock = { now: () => new Date() };   // tests set another time
export function canWait(row) {
  return ['story', 'story_ok', 'comment', 'match', 'news', 'homeday'].includes(row.kind) || (!row.kind && row.view === 'news');
}
export function quietNow(now = pushClock.now(), spec = process.env.PUSH_QUIET_HOURS || '22:00-07:30') {
  const m = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(String(spec).trim());
  if (!m) return false;                                                     // "off" or anything else: no quiet hours
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(now);
  const t = Number(parts.find(x => x.type === 'hour').value) * 60 + Number(parts.find(x => x.type === 'minute').value);
  const from = +m[1] * 60 + +m[2], to = +m[3] * 60 + +m[4];
  return from > to ? (t >= from || t < to) : (t >= from && t < to);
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
    body: JSON.stringify({ message: { token, notification: { title, body }, data: { view }, android: { priority: 'high' } } }),
    signal: AbortSignal.timeout(PUSH_WAIT_MS)
  });
  if (r.ok) return 'ok';
  const j = await r.json().catch(() => ({}));
  const code = JSON.stringify(j);
  return /UNREGISTERED|INVALID_ARGUMENT|NOT_FOUND/.test(code) && r.status !== 401 ? 'bad' : 'fail';
}

// ---------- APNs (iOS) ----------
let apnsJwt = null;
let apnsLastError = '';   // Apple's reason of the last refused push, shown in the cron answer (no token or text in it)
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
    req.on('end', () => {
      const r = status === 200 ? 'ok' : (status === 410 || /BadDeviceToken|Unregistered|DeviceTokenNotForTopic/.test(data)) ? 'bad' : 'fail';
      if (r !== 'ok') { let why = ''; try { why = JSON.parse(data).reason || ''; } catch (_) { why = String(data).slice(0, 80); } apnsLastError = `${status} ${why}`.trim(); }
      resolve(r);
    });
    req.setTimeout(PUSH_WAIT_MS, () => { apnsLastError = 'timeout'; resolve('fail'); req.close(); });
    req.on('error', e => { apnsLastError = 'connect ' + String(e && e.code || e && e.message || e).slice(0, 80); resolve('fail'); });
    req.end(JSON.stringify({ aps: { alert: { title, body }, sound: 'default' }, view }));
  });
}

const PUSH_AT_ONCE = 20;          // phones at the same time (both services allow many more)
const PUSH_BUDGET_MS = 40000;      // counted from the start of the round
const PUSH_WAIT_MS = 6000;         // one phone may take this long

export async function pushHandler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'unauthorized' });
  const started = Date.now();
  const staff = await staffJobs();
  const extra = await extraJobs();
  const env = process.env;
  let sa = null;
  try { sa = env.FCM_SERVICE_ACCOUNT ? JSON.parse(env.FCM_SERVICE_ACCOUNT) : null; } catch (_) { sa = null; }
  const apnsOn = !!(env.APNS_KEY && env.APNS_KEY_ID && env.APNS_TEAM_ID);
  if (!sa && !apnsOn) return res.status(200).json({ skipped: 'no push keys yet', staff, extra });

  try { await rpc('server_push_transport_day', {}); } catch (e) { console.warn('transport day', e.message); }
  try { await rpc('server_push_homeday', {}); } catch (e) { console.warn('homeday', e.message); }   // SQL 75 (before: function missing)
  const quiet = quietNow();
  // at night the held rows stay at the front of the queue: look at more rows, so a chat message behind them still goes out
  const rows = await rpc('server_push_pending', { p_limit: quiet ? 200 : 50 });
  const sent = [], failed = [], bad = [], stats = { ok: 0, bad: 0, fail: 0, waiting: 0, double: 0, night: 0 };
  // Vercel stops the function at 60 s. Then nothing would be written down and every phone would get the same push again
  // 5 minutes later, so sending stops before that (review 22 Dec 2026).
  const until = Math.max(started + PUSH_BUDGET_MS, Date.now() + 10000);
  const seen = new Set();   // one post can come as several rows (dog topic + 'paten'): one push per phone (SQL 46 gives post_id)
  let session = null;
  apnsLastError = '';
  try {
    for (const row of rows || []) {
      if (quiet && canWait(row)) { stats.night++; continue; }   // neither sent nor failed: waits for the morning
      if (Date.now() > until) { stats.later = (stats.later || 0) + 1; continue; }   // next round (5 min) goes on here
      let rowFail = false, rowOk = false;   // a row that reached at least one phone counts as sent (no repeats on the others every 5 min)
      const one = async t => {
        if (row.post_id) { const k = row.post_id + '|' + t.token; if (seen.has(k)) { stats.double++; return; } seen.add(k); }
        const [title, body] = textFor(row, t.lang);
        let r;
        if (t.platform === 'android') { if (!sa) { stats.waiting++; return; } r = await sendFcm(sa, t.token, title, body, row.view).catch(() => 'fail'); }
        else {
          if (!apnsOn) { stats.waiting++; return; }
          if (!session || session.destroyed || session.closed) {   // Apple may hang up in the middle of a round
            session = http2.connect(env.APNS_SANDBOX === '1' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com');
            session.on('error', e => { apnsLastError = String((e && e.message) || e).slice(0, 100); });   // without this a lost connection ends the whole function
          }
          r = await sendApns(env, session, t.token, title, body, row.view).catch(() => 'fail');   // must never end the round, or every phone gets the same push again
        }
        stats[r]++;
        if (r === 'ok') rowOk = true;
        if (r === 'bad') bad.push(t.token);
        if (r === 'fail') rowFail = true;
      };
      const tokens = row.tokens || [];
      for (let k = 0; k < tokens.length; k += PUSH_AT_ONCE) {
        if (Date.now() > until) { stats.cut = (stats.cut || 0) + tokens.length - k; if (!rowOk) rowFail = true; break; }
        await Promise.all(tokens.slice(k, k + PUSH_AT_ONCE).map(one));
      }
      (rowFail && !rowOk ? failed : sent).push(row.id);
    }
  } finally { if (session) session.close(); }
  await rpc('server_push_done', { p_sent: sent, p_failed: failed, p_bad_tokens: bad });
  return res.status(200).json({ rows: (rows || []).length, ...stats, ...(apnsLastError ? { apns: apnsLastError } : {}), staff, extra });
}

// Money-related emails (wish donors, Paten) go out from spende@ and replies come back there, like api/pay.js
const sendGiving = (to, m) => sendEmail(to, { from: process.env.GIVING_FROM || 'Ein Herz für Hunde <spende@einherzfuerhunde.com>', ...m, replyTo: TEAM_EMAIL() });
const escHtml = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// New photos of a sponsored dog (monthly photo or "Neue Fotos wünschen", SQL 50) for a Stripe Pate
export function updateMail(u, donor) {
  const en = donor.lang === 'en', first = String(donor.name || '').trim().split(' ')[0], dog = escHtml(u.dog_name || '');
  const photo = u.photo ? `<div style="text-align:center;margin:0 0 18px;"><img src="${escHtml(thumbOf(u.photo))}" alt="${dog}" width="560" style="width:100%;max-width:560px;border-radius:140px 140px 10px 10px;display:block;"></div>` : '';
  return {
    subject: en ? `New photos of ${u.dog_name}` : `Neue Fotos von ${u.dog_name}`,
    html: mailShell({
      title: '',
      body: `${photo}<p>${en ? `Dear ${escHtml(first)},` : `Liebe:r ${escHtml(first)},`}</p>
        <p>${en ? `our team in Bihać has new pictures of <b>${dog}</b> for you.` : `unser Team in Bihać hat neue Bilder von <b>${dog}</b> für dich.`}</p>
        ${u.note ? `<p style="white-space:pre-line;font-style:italic;">${escHtml(u.note)}</p>` : ''}
        ${u.video ? `<p>${en ? 'There is also a short video.' : 'Es gibt auch ein kurzes Video.'}</p>` : ''}
        <p>${en ? 'Thank you for being there for us!' : 'Danke, dass du für uns da bist!'}</p>
        <p>${mailBtn(thanksLink(donor.token), en ? 'Open your thank-you page' : 'Zu deiner Dankeschön-Seite')}</p>
        <p style="font-size:13px;color:#555555;">${en ? `All news about ${dog} is also in the Ein Herz für Hunde app.` : `Alle Neuigkeiten zu ${dog} findest du auch in der App von Ein Herz für Hunde.`}</p>`,
      note: en ? `You get this email because you sponsor ${dog}. Questions? Simply reply to this email.`
               : `Du bekommst diese E-Mail, weil du Pate oder Patin von ${dog} bist. Fragen? Einfach auf diese E-Mail antworten.`
    })
  };
}

// Staff area (SQL 41 + 50), runs with every push round even before the push keys exist:
// reminder tasks from the dog records, the photo email for wishes the team finished in the app,
// and the new photos of a sponsored dog for its Stripe Paten.
export async function staffJobs() {
  const out = { reminders: 0, wishMails: 0, updateMails: 0 };
  try { out.reminders = await rpc('server_staff_reminders', {}); } catch (e) { console.warn('staff reminders', e.message); }
  let wishes = [];
  try { wishes = await rpc('server_staff_wish_mails', {}) || []; } catch (e) { console.warn('staff wish mails', e.message); }
  for (const w of wishes) {
    const sent = [];
    for (const d of w.donors || []) {
      try { await sendGiving(d.email, givingTemplates.photo(w, d)); sent.push(d.id); out.wishMails++; }
      catch (e) { console.error('wish photo email', e.message); }
    }
    try { await rpc('server_staff_wish_mailed', { p_wish: w.wish_id, p_donations: sent }); } catch (e) { console.warn('wish mailed', e.message); }
  }
  let updates = [];
  try { updates = await rpc('server_staff_update_mails', {}) || []; } catch (e) { console.warn('staff update mails', e.message); }   // before SQL 50: function missing
  for (const u of updates) {
    const sent = [];
    for (const d of u.donors || []) {
      try { await sendGiving(d.email, updateMail(u, d)); sent.push(d.id); out.updateMails++; }
      catch (e) { console.error('update photo email', e.message); }
    }
    try { await rpc('server_staff_update_mailed', { p_post: u.post_id, p_donations: sent }); } catch (e) { console.warn('update mailed', e.message); }
  }
  return out;
}

// SQL 51: a lost-dog alert from a family and a foster sign-up also go to the adoption team by email (with every push round,
// also before the push keys exist). Reply goes straight to the person.
const TEAM_TO = () => process.env.CONTRACT_COPY_TO || 'vermittlung@einherzfuerhunde.com';
const fmtWhen = v => { try { return new Date(v).toLocaleString('de-AT', { timeZone: 'Europe/Vienna', dateStyle: 'medium', timeStyle: 'short' }); } catch (_) { return String(v || ''); } };
const rowsTable = rows => `<table style="font-size:15px;border-collapse:collapse;margin:0 0 14px;">${rows.filter(r => r && r[1]).map(([k, v]) =>
  `<tr><td style="padding:4px 16px 4px 0;color:#555555;vertical-align:top;">${escHtml(k)}</td><td style="padding:4px 0;"><b>${escHtml(v)}</b></td></tr>`).join('')}</table>`;

export function lostMail(l) {
  const p = l.person || {};
  return {
    subject: `Hund entlaufen: ${l.dog_name}`,
    replyTo: p.email || undefined,
    html: mailShell({
      title: `${escHtml(l.dog_name)} ist entlaufen`,
      body: `<p>Eine Familie hat ihren Hund in der App als entlaufen gemeldet.</p>
        ${rowsTable([['Hund', l.dog_name], ['Familie', p.name], ['E-Mail', p.email], ['Telefon', l.phone], ['Wo', l.place], ['Seit', fmtWhen(l.lost_at)],
                     ['Gechippt', l.chipped === true ? 'ja' : l.chipped === false ? 'nein' : '']])}
        ${l.note ? `<p style="white-space:pre-line;background:#F6F1EA;padding:14px 16px;border-radius:14px;">${escHtml(l.note)}</p>` : ''}
        <p>In der App: Für das Team › Verwaltung › Entlaufene Hunde. Antworten auf diese E-Mail gehen direkt an die Familie.</p>`,
      note: 'Diese E-Mail kommt automatisch aus der App von Ein Herz für Hunde.'
    })
  };
}

const HOUSING = { house_garden: 'Haus mit Garten', house: 'Haus ohne Garten', flat_garden: 'Wohnung mit Garten', flat: 'Wohnung ohne Garten' };
const HOW_LONG = { weeks: 'ein paar Wochen', months: 'ein paar Monate', open: 'offen' };
export function fosterMail(f) {
  return {
    subject: `Neue Pflegestelle: ${f.name}, ${f.place}`,
    replyTo: f.email || undefined,
    html: mailShell({
      title: 'Jemand möchte Pflegestelle werden',
      body: `${rowsTable([['Name', f.name], ['E-Mail', f.email], ['Telefon', f.phone], ['PLZ / Ort', f.place],
                          ['Land', f.country === 'DE' ? 'Deutschland' : f.country === 'other' ? 'anderes Land' : 'Österreich'],
                          ['Wohnen', HOUSING[f.housing] || ''], ['Kinder im Haushalt', f.kids === true ? 'ja' : f.kids === false ? 'nein' : ''],
                          ['Andere Tiere', f.other_pets], ['Erfahrung', f.experience], ['Wie lange', HOW_LONG[f.how_long] || ''],
                          ['Sprache', f.lang === 'en' ? 'Englisch' : 'Deutsch']])}
        ${f.note ? `<p style="white-space:pre-line;background:#F6F1EA;padding:14px 16px;border-radius:14px;">${escHtml(f.note)}</p>` : ''}
        <p>In der App: Für das Team › Verwaltung › Pflegestellen. Antworten auf diese E-Mail gehen direkt an die Person.</p>`,
      note: 'Diese E-Mail kommt automatisch aus der App von Ein Herz für Hunde.'
    })
  };
}

export async function extraJobs() {
  const out = { lostMails: 0, fosterMails: 0 };
  let m;
  try { m = await rpc('server_extra_mails', {}); } catch (e) { console.warn('extra mails', e.message); return out; }   // before SQL 51: function missing
  const lost = [], foster = [];
  for (const l of (m && m.lost) || []) {
    try { await sendEmail(TEAM_TO(), lostMail(l)); lost.push(l.id); out.lostMails++; } catch (e) { console.error('lost email', e.message); }
  }
  for (const f of (m && m.foster) || []) {
    try { await sendEmail(TEAM_TO(), fosterMail(f)); foster.push(f.id); out.fosterMails++; } catch (e) { console.error('foster email', e.message); }
  }
  if (lost.length || foster.length) {
    try { await rpc('server_extra_mailed', { p_lost: lost, p_foster: foster }); } catch (e) { console.warn('extra mailed', e.message); }
  }
  return out;
}
