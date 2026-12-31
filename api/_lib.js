// Shared helpers for the server functions. Files starting with "_" are not public endpoints on Vercel.
import crypto from 'node:crypto';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET = process.env.SUPABASE_SECRET_KEY; // secret/service_role key, NEVER in index.html

// Calls a Supabase database function with the secret key (server only)
export async function rpc(fn, args) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_SECRET,
      Authorization: `Bearer ${SUPABASE_SECRET}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(args)
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
  if (!r.ok) {
    const msg = (data && data.message) || text || `HTTP ${r.status}`;
    const err = new Error(msg);
    err.status = r.status;
    err.code = data && typeof data === 'object' ? data.code : undefined;   // Postgres error code, e.g. P0001 = a plain "raise exception"
    throw err;
  }
  return data;
}

// ---------- Brake per visitor (SQL 69, security review 20 Dec 2026) ----------
// Counts requests per visitor and form in Supabase (rate_hits), so it holds across all server instances.
// The visitor is an HMAC of the IP made with a server secret: the IP itself is never stored.
// Vercel sets x-real-ip / x-forwarded-for itself (a browser can't fake them).
// Returns true = go ahead. Fails open: before SQL 69 is run, or if Supabase hiccups, nobody is blocked.
export function visitorKey(req) {
  const h = (req && req.headers) || {};
  const ip = String(h['x-real-ip'] || String(h['x-forwarded-for'] || '').split(',')[0] || '').trim();
  if (!ip) return '';
  return crypto.createHmac('sha256', String(process.env.RATE_SALT || SUPABASE_SECRET || 'ehfh')).update(ip).digest('hex');
}
export async function brake(req, bucket, max, windowSeconds) {
  const key = visitorKey(req);
  if (!key) return true;
  try { return (await rpc('server_rate_hit', { p_bucket: bucket, p_key: key, p_max: max, p_window_seconds: windowSeconds })) !== false; }
  catch (e) { console.warn('brake', bucket, e.message); return true; }
}

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

import { mailShell, mailBtn, MAIL } from './_mail.js';
const brand = { ink: MAIL.ink, clay: MAIL.red, paper: MAIL.paper, soft: MAIL.soft };
const PORTAL_NOTE = 'Fragen? Einfach auf diese E-Mail antworten.';
const wrap = (title, bodyHtml, note = PORTAL_NOTE) => mailShell({ title, body: bodyHtml, note });

const credBox = (email, password) => `
  <p style="background:#F2F2F2;padding:14px 18px;border-radius:16px;">
    <b>E-Mail:</b> ${esc(email)}<br>
    <b>Passwort:</b> <span style="font-family:monospace;font-size:1.05rem;">${esc(password)}</span>
  </p>`;

// ---------- Schutzvertrag ----------
// The dog's Urkunde photo (SQL 23: cert_photo, null = main photo), so emails show the same picture as the certificate.
export async function withCertPhoto(i) {
  if (!i || !i.dog_id || !/^[0-9a-f-]{36}$/.test(String(i.dog_id))) return i;
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/dogs?id=eq.${i.dog_id}&select=cert_photo,cert_focus,photos`, {
      headers: { apikey: SUPABASE_SECRET, Authorization: `Bearer ${SUPABASE_SECRET}` } });
    const row = r.ok ? (await r.json())[0] : null;
    if (!row) return i;
    const photos = (row.photos || []).filter(Boolean), own = row.cert_photo && photos.includes(row.cert_photo);
    const src = own ? row.cert_photo : photos[0];
    // same rule as certPhotoFor() in index.html: the focus belongs to the chosen photo
    const focus = own || !row.cert_photo ? (row.cert_focus || '') : '';
    return src ? { ...i, dog_photo: src, cert_focus: focus } : i;
  } catch (e) { console.error('cert photo', e.message); return i; }
}

export const SHELTER = {
  name: 'Ein Herz für Hunde', street: 'Muttendorf 18d', city: '8143 Dobl-Zwaring',
  web: 'www.einherzfuerhunde.com', email: 'vermittlung@einherzfuerhunde.com',
  bank: 'Volksbank Steiermark', iban: 'AT49 4477 0166 7220 0000', bic: 'VBOEATWWGRA', paypal: 'spende@einherzfuerhunde.com'
};
const MONTHS = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
const fmtBirth = v => {
  const m = String(v || '').match(/^(\d{4})-(\d{1,2})/);
  if (m) return `${MONTHS[+m[2] - 1]} ${m[1]}`;
  return String(v || '');
};
const fmtDate = v => {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : String(v || '');
};
const fmtSex = v => v === 'f' ? 'weiblich (Hündin)' : v === 'm' ? 'männlich (Rüde)' : '';
export const money = v => {
  const n = Number(v);
  return isFinite(n) ? '€ ' + n.toFixed(2).replace('.', ',') : '';
};
const bold = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

// The full signed contract as email-safe HTML
export function contractHTML(c) {
  const h = c.holder || {}, d = c.dog || {}, f = c.fees || {};
  const rest = (Number(f.total) || 0) - (Number(f.deposit) || 0);
  const row = (a, b) => `<tr><td style="font-size:13px;padding:4px 10px 4px 0;color:#555555;white-space:nowrap;vertical-align:top;">${a}</td><td style="font-size:13px;padding:4px 0;color:#111111;"><b>${esc(b) || '-'}</b></td></tr>`;
  const signed = new Date(c.signedAt);
  const signedTxt = isNaN(signed) ? '' : signed.toLocaleString('de-AT', { timeZone: 'Europe/Vienna', dateStyle: 'long', timeStyle: 'short' });
  return `
  <div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.55;color:#111111;">
    <div style="font-size:11px;color:#555555;">${SHELTER.name} · ${SHELTER.street} · ${SHELTER.city} · ${SHELTER.web} · ${SHELTER.email}</div>
    <h2 style="text-align:center;letter-spacing:4px;margin:18px 0 2px;font-size:20px;">SCHUTZVERTRAG</h2>
    <div style="text-align:center;color:#555555;margin-bottom:18px;">Verbindliche Erklärung zur Übernahme eines Tieres · Fassung ${esc(c.version)}</div>
    <h3 style="font-size:14px;margin:14px 0 6px;">Angaben zum neuen Halter des Tieres</h3>
    <table style="border-collapse:collapse;">
      ${row('Zuname', h.lastName)}${row('Vorname', h.firstName)}${row('PLZ/Ort', h.zipCity)}${row('Straße/Nr.', h.street)}
      ${row('Telefonnummer', h.phone)}${row('E-Mail-Adresse', h.email)}${row('Geburtsdatum', fmtDate(h.birthdate))}
      ${row('Identitätsnachweis', [h.idType, h.idNumber].filter(Boolean).join(', '))}${row('Ausstellende Behörde', h.idAuthority)}${row('Ausgestellt am', fmtDate(h.idDate))}
    </table>
    <h3 style="font-size:14px;margin:18px 0 6px;">Folgendes Tier wird übergeben</h3>
    <table style="border-collapse:collapse;">
      ${row('Tierart', d.species)}${row('Name', d.name)}${row('Rasse', d.breed)}${row('Geburtsdatum', fmtBirth(d.birth))}
      ${row('Geschlecht', fmtSex(d.sex))}${row('Farbzeichnung', d.color)}${row('Kastriert', d.neutered)}${row('Chip-Nummer', d.chip)}
      ${row('Impfungen', d.vaccinations)}${row('Besondere Kennzeichen', d.marks)}
    </table>
    <p style="margin:18px 0 8px;"><b><u>Zwischen dem Verein „Ein Herz für Hunde“ und dem oben genannten neuen Tierhalter wird folgender, rechtsverbindlicher Vertrag zur Übernahme des angeführten Tieres geschlossen:</u></b></p>
    <ol style="padding-left:22px;margin:0;">
      ${(c.clauses || []).map(t => `<li style="margin-bottom:6px;">${bold(t)}</li>`).join('')}
      <li style="margin-bottom:6px;">Der Übernehmer entrichtet eine Schutzgebühr von insgesamt <b>${money(f.total)}</b>.<br>Anzahlung: <b>${money(f.deposit)}</b><br>Restbetrag bei Übergabe: <b>${money(rest)}</b></li>
    </ol>
    <p style="margin:14px 0;">Anzahlung auf das Vereinskonto: ${SHELTER.name}, ${SHELTER.bank}<br>IBAN: <b>${SHELTER.iban}</b> · BIC: ${SHELTER.bic}<br>PayPal: ${SHELTER.paypal}</p>
    <p style="font-size:12px;color:#555555;">Unsere Kooperation mit der Tierpension Schandl erlaubt uns nach §31a des österreichischen Tierschutzgesetzes Hunde anzubieten und zu vermitteln.</p>
    <div style="border-top:1px solid #E6E6E6;margin-top:14px;padding-top:10px;">
      Elektronisch unterschrieben von <b>${esc(c.signature)}</b>${c.place ? ` in ${esc(c.place)}` : ''} am ${esc(signedTxt)}
    </div>
  </div>`;
}

export const templates = {
  approved: ({ name, email, password }) => ({
    subject: 'Deine Zugangsdaten zum Vermittlungsportal',
    html: wrap('Deine Selbstauskunft wurde freigegeben!', `
      <p>Hallo ${esc(name)},</p>
      <p>gute Nachrichten: Deine Selbstauskunft wurde geprüft und freigegeben. Du kannst dich jetzt auf unserer Vermittlungsseite unter „Ich habe Zugang“ anmelden:</p>
      ${credBox(email, password)}
      <p>Nach der Anmeldung siehst du die Hunde, die zu deiner Situation passen.</p>`)
  }),
  reset: ({ name, email, password }) => ({
    subject: 'Deine neuen Zugangsdaten',
    html: wrap('Neues Passwort angefordert', `
      <p>Hallo ${esc(name)},</p>
      <p>für dein Konto wurde ein neues Passwort angefordert. Deine neuen Zugangsdaten:</p>
      ${credBox(email, password)}
      <p>Falls du diese Anfrage nicht gestellt hast, melde dich bitte bei uns.</p>`)
  }),
  // SQL 70 (security review 20 Dec 2026): a one-time link instead of a new password, the old password keeps working
  resetLink: ({ name, link, lang }) => lang === 'en' ? {
    subject: 'Set a new password',
    html: wrap('Forgot your password?', `
      <p>Hello ${esc(name)},</p>
      <p>someone asked for a new password for your account at Ein Herz für Hunde. Choose your new password here:</p>
      <p>${mailBtn(link, 'Set a new password')}</p>
      <p style="font-size:0.85rem;">The link works once and for 2 hours. If you did not ask for it, simply ignore this email: your current password stays as it is.</p>`,
      'Questions? Just reply to this email.')
  } : {
    subject: 'Neues Passwort festlegen',
    html: wrap('Passwort vergessen?', `
      <p>Hallo ${esc(name)},</p>
      <p>für dein Konto bei Ein Herz für Hunde wurde ein neues Passwort angefordert. Hier kannst du es festlegen:</p>
      <p>${mailBtn(link, 'Neues Passwort festlegen')}</p>
      <p style="font-size:0.85rem;">Der Link funktioniert einmal und 2 Stunden lang. Falls du das nicht angefordert hast, ignoriere diese E-Mail einfach: dein bisheriges Passwort bleibt, wie es ist.</p>`)
  },
  contractSigned: ({ name, contract }, forShelter) => {
    const c = contract, d = c.dog || {}, h = c.holder || {};
    const ref = `Anzahlung ${d.name || ''}, ${[h.firstName, h.lastName].filter(Boolean).join(' ')}`;
    const intro = forShelter
      ? `<p><b>${esc(name)}</b> hat soeben den Schutzvertrag für <b>${esc(d.name)}</b> im Portal unterschrieben. Hier die vollständige Kopie für eure Unterlagen.</p>`
      : `<p>Hallo ${esc(name)},</p>
         <p>vielen Dank, dein Schutzvertrag für <b>${esc(d.name)}</b> ist bei uns eingegangen. Diese E-Mail ist deine Kopie, bitte bewahre sie auf.</p>
         <p><b>Die nächsten Schritte:</b></p>
         <ol style="padding-left:20px;">
           <li>Bitte überweise die Anzahlung von <b>${money(c.fees && c.fees.deposit)}</b> an:<br>
             ${SHELTER.name}, ${SHELTER.bank}<br>IBAN: <b>${SHELTER.iban}</b> · BIC: ${SHELTER.bic}<br>
             Verwendungszweck: <b>${esc(ref)}</b><br>(oder per PayPal an ${SHELTER.paypal})</li>
           <li>Bitte sende uns eine Kopie deines Ausweises: Antworte einfach auf diese E-Mail und hänge ein Foto oder einen Scan an.</li>
           <li>Sobald beides da ist, organisieren wir die Reise von ${esc(d.name)} und melden uns mit dem Abholtermin.</li>
         </ol>`;
    return {
      subject: forShelter ? `Schutzvertrag unterschrieben: ${d.name} / ${name}` : `Dein Schutzvertrag für ${d.name}`,
      html: wrap(forShelter ? 'Neuer Schutzvertrag' : 'Schutzvertrag erhalten', `${intro}
        <div style="margin-top:22px;padding:18px;background:#fff;border:1px solid #E6E6E6;border-radius:8px;">${contractHTML(c)}</div>`)
    };
  },
  messageToApplicant: ({ name }) => ({
    subject: 'Neue Nachricht vom Vermittlungsteam',
    html: wrap('Du hast eine neue Nachricht', `
      <p>Hallo ${esc(name)},</p>
      <p>unser Vermittlungsteam hat dir im Vermittlungsportal eine Nachricht geschrieben.</p>
      <p><a href="https://einherzfuerhunde.com/vermittlung/?view=nachrichten" style="display:inline-block;background:${brand.clay};color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:bold;">Nachricht lesen</a></p>
      <p style="font-size:0.85rem;">Bitte melde dich unter „Ich habe Zugang“ an und antworte dort, damit alles an einem Ort bleibt.</p>`)
  }),
  messageToTeam: ({ name, email }) => ({
    subject: `Neue Nachricht von ${name || email}`,
    html: wrap('Neue Nachricht im Portal', `
      <p><b>${esc(name)}</b> (${esc(email)}) hat im Vermittlungsportal eine Nachricht geschrieben.</p>
      <p>Zum Lesen und Antworten: Interner Zugang → Interessenten → ${esc(name)} → Nachrichten.</p>`)
  }),
  accountDeleted: ({ name, mode }) => ({
    subject: 'Dein Konto wurde gelöscht',
    html: wrap('Dein Konto wurde gelöscht', `
      <p>Hallo ${esc(name)},</p>
      <p>wie gewünscht haben wir dein Konto im Vermittlungsportal gelöscht. Du kannst dich nicht mehr anmelden.</p>
      ${mode === 'retained'
        ? '<p>Deinen unterschriebenen Schutzvertrag und die dazugehörige Selbstauskunft müssen wir aus rechtlichen Gründen noch aufbewahren. Sie werden nach Ablauf der Aufbewahrungsfrist gelöscht.</p>'
        : '<p>Deine Selbstauskunft und deine Nachrichten wurden gelöscht.</p>'}
      <p>Falls du das nicht selbst veranlasst hast, melde dich bitte sofort bei uns.</p>`)
  }),
  accountDeletedTeam: ({ name, email, mode }) => ({
    subject: `Konto gelöscht: ${name || email}`,
    html: wrap('Eine Person hat ihr Konto gelöscht', `
      <p><b>${esc(name)}</b> (${esc(email)}) hat das Konto im Portal (App oder Website) selbst gelöscht.</p>
      <p>${mode === 'retained'
        ? 'Es gibt einen unterschriebenen Schutzvertrag, darum bleiben Vertrag und Selbstauskunft gespeichert (Anmeldung ist gesperrt).'
        : 'Selbstauskunft, Nachrichten und Notizen sind vollständig gelöscht.'}</p>`)
  }),
  contract: ({ name, dogName }) => ({
    subject: `Schutzvertrag für ${dogName || 'deinen Wunschhund'} freigeschaltet`,
    html: wrap('Dein Schutzvertrag ist bereit', `
      <p>Hallo ${esc(name)},</p>
      <p>der Schutzvertrag für <b>${esc(dogName || 'deinen Wunschhund')}</b> wurde für dich freigeschaltet. Bitte melde dich im Portal an und fülle ihn dort aus, um die Vermittlung verbindlich abzuschließen.</p>`)
  })
};

// Plain-text copy of the HTML email. Spam filters trust emails that include both.
function toText(html) {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h2|div)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .split('\n').map(l => l.trim()).join('\n')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

export async function sendEmail(to, { subject, html, replyTo, from }) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: from || process.env.RESEND_FROM || 'onboarding@resend.dev',
      to,
      subject,
      html,
      text: toText(html),
      reply_to: replyTo || process.env.RESEND_REPLY_TO || 'vermittlung@einherzfuerhunde.com'
    })
  });
  if (!r.ok) throw new Error(`Resend: ${await r.text()}`);
  return true;
}

// The store app runs the portal from inside the phone (origin capacitor://localhost on iOS,
// https://localhost on Android) and calls these functions with absolute URLs.
// Only these origins get CORS headers; the website itself is same-origin and needs none.
// (http://localhost is not here on purpose: any web page running on a visitor's own computer has that origin. Security review 20 Dec 2026.)
const APP_ORIGINS = ['capacitor://localhost', 'https://localhost'];
// The public website (Stripe donation form on Spenden + Helfen, SQL 28) and its Vercel previews
const SITE_ORIGIN = /^https:\/\/((www\.)?einherzfuerhunde\.com|website-yavuz16\.vercel\.app|website-[a-z0-9-]+-yavuz16\.vercel\.app)$/;

export function cors(req, res) {
  const origin = req.headers && req.headers.origin;
  if (origin && (APP_ORIGINS.includes(origin) || SITE_ORIGIN.test(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return true;
  }
  return false;
}

export function onlyPost(req, res) {
  if (cors(req, res)) return false;   // preflight answered
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return false;
  }
  return true;
}

// ======================================================================
// Supporter area (SQL 16): sign-up, Herzensbrief, Instagram import, feed
// ======================================================================

// Where the confirm/unsubscribe links point (this Vercel project) and where people log in
export const API_ORIGIN = () => process.env.PUBLIC_API_ORIGIN || 'https://ein-herz-fuer-hunde-portal.vercel.app';
export const PORTAL_PAGE = 'https://einherzfuerhunde.com/vermittlung/';
export const SPENDEN_PAGE = 'https://einherzfuerhunde.com/spenden/';   // donation screens: /spenden/aktion/<slug>/, /spenden/danke/ (Michael, 28 Dec 2026)

export const isEmail = e => typeof e === 'string' && e.length <= 200 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);
// A name or title that is mailed to an address someone typed in must not carry a link or an email address
// (spammers put "Hallo www.cheap-pills.example" into sign-up forms). Security review 20 Dec 2026.
// Short links too (bit.ly/x, t.me/x, is.gd/x): any word.word/ counts, and one letter before the dot is enough (security pass 31 Dec 2026).
export const hasLink = v => /(https?:\/\/|www\.|@|\b[a-z0-9-]+\.[a-z]{2,6}\/|\b[a-z0-9-]+\.(com|net|org|info|biz|ru|cn|xyz|top|io|co|me|ly|gd|to|eu|gl|gg|cc|tk|uk|nl|fr|it|es|pl|link|click|shop|site|online|app|de|at|ch|ba)\b)/i.test(String(v || ''));
export const lang2 = l => (l === 'en' ? 'en' : 'de');
const btn = (href, text) => `<p>${mailBtn(href, text)}</p>`;

// Small photo version made by uploadPhoto() ("…/opt/x.jpg" -> "…/opt/x-t.jpg")
export const thumbOf = u => (/\/opt\/[^/?]+\.jpg$/.test(String(u || '')) ? String(u).replace(/\.jpg$/, '-t.jpg') : u);

// Footer for supporter emails (the portal footer talks about applications)
const wrapSupporter = (title, bodyHtml, lang, unsubscribeUrl) => wrap(title, bodyHtml,
  lang === 'en'
    ? `You get this email because you signed up at Ein Herz für Hunde.${unsubscribeUrl ? ` <a href="${esc(unsubscribeUrl)}" style="color:${brand.soft};">Unsubscribe from the Herzensbrief</a>.` : ''}`
    : `Du erhältst diese E-Mail, weil du dich bei Ein Herz für Hunde angemeldet hast.${unsubscribeUrl ? ` <a href="${esc(unsubscribeUrl)}" style="color:${brand.soft};">Herzensbrief abbestellen</a>.` : ''}`);

export const supporterTemplates = {
  signupConfirm: ({ name, lang, link, newsletter }) => lang === 'en' ? {
    subject: 'Please confirm your email',
    html: wrapSupporter('Welcome to Ein Herz für Hunde!', `
      <p>Hello ${esc(name)},</p>
      <p>thank you for supporting our dogs from Bihać / Bosnia. Please confirm your email address so your account is switched on${newsletter ? ' and the monthly Herzensbrief can reach you' : ''}:</p>
      ${btn(link, 'Confirm email')}
      <p style="font-size:0.85rem;">The link is valid for 7 days. If you did not sign up, simply ignore this email.</p>`, 'en')
  } : {
    subject: 'Bitte bestätige deine E-Mail-Adresse',
    html: wrapSupporter('Willkommen bei Ein Herz für Hunde!', `
      <p>Hallo ${esc(name)},</p>
      <p>danke, dass du unsere Hunde aus Bihać / Bosnien unterstützt. Bitte bestätige deine E-Mail-Adresse, damit dein Konto aktiv wird${newsletter ? ' und der monatliche Herzensbrief dich erreicht' : ''}:</p>
      ${btn(link, 'E-Mail bestätigen')}
      <p style="font-size:0.85rem;">Der Link gilt 7 Tage. Falls du dich nicht angemeldet hast, ignoriere diese E-Mail einfach.</p>`, 'de')
  },
  signupExists: ({ name, lang }) => lang === 'en' ? {
    subject: 'You already have an account',
    html: wrapSupporter('You already have an account', `
      <p>Hello ${esc(name)},</p>
      <p>someone (probably you) tried to sign up again with this email address. You already have an account, so you can simply log in:</p>
      ${btn(PORTAL_PAGE + '?view=zugang', 'Log in')}
      <p style="font-size:0.85rem;">Forgot your password? Use "Forgot password" on the login page.</p>`, 'en')
  } : {
    subject: 'Du hast schon ein Konto',
    html: wrapSupporter('Du hast schon ein Konto', `
      <p>Hallo ${esc(name)},</p>
      <p>mit dieser E-Mail-Adresse wurde gerade erneut eine Anmeldung versucht (wahrscheinlich von dir). Du hast bereits ein Konto und kannst dich einfach anmelden:</p>
      ${btn(PORTAL_PAGE + '?view=zugang', 'Anmelden')}
      <p style="font-size:0.85rem;">Passwort vergessen? Auf der Anmeldeseite unter „Passwort vergessen“.</p>`, 'de')
  },
  newsletterConfirm: ({ lang, link }) => lang === 'en' ? {
    subject: 'Please confirm: Herzensbrief',
    html: wrapSupporter('One click and you are in', `
      <p>Hello,</p>
      <p>please confirm that you would like to receive the Herzensbrief: once a month, news from our dogs in Bihać / Bosnia.</p>
      ${btn(link, 'Yes, send me the Herzensbrief')}
      <p style="font-size:0.85rem;">If you did not ask for this, ignore this email and nothing will be sent.</p>`, 'en')
  } : {
    subject: 'Bitte bestätigen: Herzensbrief',
    html: wrapSupporter('Ein Klick, und du bist dabei', `
      <p>Hallo,</p>
      <p>bitte bestätige, dass du den Herzensbrief erhalten möchtest: einmal im Monat Neuigkeiten von unseren Hunden aus Bihać / Bosnien.</p>
      ${btn(link, 'Ja, Herzensbrief erhalten')}
      <p style="font-size:0.85rem;">Falls du das nicht angefordert hast, ignoriere diese E-Mail. Es wird dann nichts verschickt.</p>`, 'de')
  },
  // The monthly letter. Posts are written by the team (German); intro/subject come in both languages.
  herzensbrief: ({ lang, subject, intro, posts, unsubscribeUrl }) => {
    const en = lang === 'en';
    const more = PORTAL_PAGE + '?view=aus-bihac';
    const postHtml = (posts || []).map(p => {
      const photo = (p.photos || [])[0];
      const text = String(p.body || '').length > 600 ? String(p.body).slice(0, 600).replace(/\s+\S*$/, '') + ' …' : String(p.body || '');
      return `<div style="margin:0 0 22px;padding:0 0 18px;border-bottom:1px solid #e6dfd0;">
        ${photo ? `<img src="${esc(thumbOf(photo))}" alt="" width="560" style="width:100%;max-width:560px;border-radius:120px 120px 8px 8px;display:block;margin:0 0 12px;">` : ''}
        ${p.title ? `<div style="font-weight:bold;color:${brand.ink};font-size:1.05rem;margin:0 0 6px;">${esc(p.title)}</div>` : ''}
        <div style="white-space:pre-line;">${esc(text)}</div></div>`;
    }).join('');
    return {
      subject: subject || (en ? 'Herzensbrief from Bihać / Bosnia' : 'Herzensbrief aus Bihać / Bosnien'),
      html: wrapSupporter(esc(subject || 'Herzensbrief'), `
        <p style="white-space:pre-line;">${esc(intro || '')}</p>
        ${postHtml}
        ${btn(more, en ? 'More news from Bihać / Bosnia' : 'Mehr aus Bihać / Bosnien')}`, lang, unsubscribeUrl)
    };
  }
};

// Several emails in one Resend call (max 100). Each item: { to, subject, html, headers }
export async function sendBatch(items) {
  const r = await fetch('https://api.resend.com/emails/batch', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(items.map(it => ({
      from: it.from || process.env.RESEND_NEWSLETTER_FROM || process.env.RESEND_FROM || 'onboarding@resend.dev',   // it.from / it.replyTo: Jerry hilft! round mail (spende@)
      to: it.to, subject: it.subject, html: it.html, text: toText(it.html),
      reply_to: it.replyTo || process.env.RESEND_REPLY_TO || 'info@einherzfuerhunde.com',
      headers: it.headers
    })))
  });
  if (!r.ok) throw new Error(`Resend batch: ${await r.text()}`);
  return true;
}

// A small branded page for links opened from emails (confirm, unsubscribe)
// form: { action, fields (hidden), button, inputs?: [{ name, label, type, autocomplete, minlength }], error? }
// link: { href, label } replaces the "Zum Portal" button under a page without a form.
export function page(res, status, { title, text, form, lang, link }) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.status(status).send(`<!doctype html><html lang="${lang === 'en' ? 'en' : 'de'}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{margin:0;background:${brand.paper};font-family:${MAIL.font};color:${brand.ink};}
.h{max-width:520px;margin:48px auto 0;background:#111;border-radius:22px 22px 0 0;padding:18px 26px;color:#fff;font-weight:700;font-size:18px;}
.h img{width:44px;height:42px;vertical-align:middle;margin-right:12px;}
.c{max-width:520px;margin:0 auto 60px;background:#fff;border-radius:0 0 22px 22px;padding:30px 26px;}
h1{font-size:1.6rem;letter-spacing:-.02em;margin:0 0 12px;}p{color:${brand.soft};line-height:1.6;}
button,a.b{display:inline-block;background:${brand.clay};color:#fff;border:0;border-radius:999px;padding:13px 24px;font:700 1rem ${MAIL.font};text-decoration:none;cursor:pointer;}
label{display:block;font-weight:700;margin:0 0 6px;}input.i{display:block;box-sizing:border-box;width:100%;padding:12px 14px;margin:0 0 16px;border:1px solid #cfc7b8;border-radius:12px;font:1rem ${MAIL.font};}
p.e{color:#b3261e;font-weight:700;}</style></head>
<body><div class="h"><img src="${MAIL.logo()}" alt="">Ein Herz für Hunde</div><div class="c"><h1>${esc(title)}</h1><p>${esc(text)}</p>
${form ? `<form method="post" action="${esc(form.action)}">${form.error ? `<p class="e" role="alert">${esc(form.error)}</p>` : ''}${Object.entries(form.fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('')}${(form.inputs || []).map(f => `<label for="f-${esc(f.name)}">${esc(f.label)}</label><input class="i" id="f-${esc(f.name)}" name="${esc(f.name)}" type="${esc(f.type || 'text')}"${f.autocomplete ? ` autocomplete="${esc(f.autocomplete)}"` : ''}${f.minlength ? ` minlength="${Number(f.minlength)}"` : ''} required>`).join('')}<button type="submit">${esc(form.button)}</button></form>`
       : `<p><a class="b" href="${esc(link ? link.href : PORTAL_PAGE)}">${esc(link ? link.label : (lang === 'en' ? 'To the portal' : 'Zum Portal'))}</a></p>`}
</div></body></html>`);
}

// Uploads a file to Supabase Storage with the secret key (server only). Returns the public URL.
export async function storageUpload(bucket, path, body, contentType) {
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${path}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_SECRET, Authorization: `Bearer ${SUPABASE_SECRET}`, 'Content-Type': contentType,
               'Cache-Control': 'max-age=31536000', 'x-upsert': 'true' },
    body
  });
  if (!r.ok) throw new Error(`Storage ${r.status}: ${await r.text()}`);
  return `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${path}`;
}

// The admin password is checked in the database (check_admin). Throws if wrong.
export async function requireAdmin(password) {
  if (!password) { const e = new Error('Falsches Passwort'); e.status = 401; throw e; }
  try { return await rpc('admin_instagram_status', { p_password: String(password), p_auto_publish: null }); }
  catch (e) { if (/Passwort/.test(e.message)) e.status = 401; throw e; }
}
