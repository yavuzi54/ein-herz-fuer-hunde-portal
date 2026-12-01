// Emails and Stripe helpers for api/pay.js (Patenschaft + gift wishes, SQL 21).
// Files starting with "_" are not public endpoints on Vercel.
import crypto from 'node:crypto';
import { PORTAL_PAGE, thumbOf } from './_lib.js';

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const brand = { ink: '#24322B', clay: '#A6512E', paper: '#EFE7D8', soft: '#4C5A50' };

export const TEAM_EMAIL = () => process.env.GIVING_TEAM_EMAIL || process.env.CONTRACT_COPY_TO || 'vermittlung@einherzfuerhunde.com';
// Where Stripe sends people back to: the page that shows the portal (website iframe), overridable for tests
export const PORTAL_URL = () => process.env.PORTAL_PAGE_URL || PORTAL_PAGE;

export const eur = (cents, lang) => {
  const n = (Number(cents) || 0) / 100;
  return lang === 'en' ? '€' + n.toFixed(2) : '€ ' + n.toFixed(2).replace('.', ',');
};
const fmtDay = (v, lang) => {
  const d = new Date(v || Date.now());
  return d.toLocaleDateString(lang === 'en' ? 'en-GB' : 'de-AT', { timeZone: 'Europe/Vienna', day: 'numeric', month: 'long', year: 'numeric' });
};
const L = (i, k, lang) => (lang === 'en' ? i[k + '_en'] : i[k + '_de']) || i[k + '_de'] || '';
export const thanksLink = token => `${PORTAL_URL()}?view=danke&t=${encodeURIComponent(token)}`;
export const manageLink = (origin, token) => `${origin}/api/pay?action=manage&t=${encodeURIComponent(token)}`;

const btn = (href, text) => `<a href="${esc(href)}" style="display:inline-block;background:${brand.clay};color:#fff;text-decoration:none;padding:11px 20px;border-radius:6px;font-weight:bold;margin:4px 6px 4px 0;">${esc(text)}</a>`;
const ghost = (href, text) => `<a href="${esc(href)}" style="display:inline-block;color:${brand.clay};text-decoration:underline;padding:11px 4px;margin:4px 0;">${esc(text)}</a>`;
const archImg = (src, alt, w = 260) => src
  ? `<div style="text-align:center;margin:6px 0 18px;"><img src="${esc(src)}" alt="${esc(alt)}" width="${w}" style="width:${w}px;max-width:80%;border-radius:${w / 2}px ${w / 2}px 10px 10px;border:3px solid ${brand.clay};display:inline-block;"></div>` : '';
const quote = (text, who) => `<p style="font-family:Georgia,serif;font-size:1.35rem;line-height:1.4;color:${brand.ink};text-align:center;margin:0 0 6px;">„${esc(text)}“</p>
  <p style="text-align:center;color:${brand.clay};font-weight:bold;margin:0 0 20px;">${esc(who)}</p>`;

// Same frame as the portal emails, but the footer talks about donations
const wrap = (title, body, lang) => `
  <div style="background:${brand.paper};padding:32px 16px;font-family:Georgia,serif;">
    <div style="max-width:640px;margin:0 auto;background:#FBF8F2;border-radius:10px;padding:32px 28px;">
      <div style="font-size:1.3rem;font-weight:bold;color:${brand.ink};margin-bottom:4px;">Ein Herz <em>für Hunde</em></div>
      <div style="height:1px;background:#ddd6c4;margin:16px 0 24px;"></div>
      ${title ? `<h2 style="color:${brand.ink};font-size:1.2rem;margin:0 0 16px;">${title}</h2>` : ''}
      <div style="color:${brand.soft};font-size:0.95rem;line-height:1.6;">${body}</div>
      <div style="height:1px;background:#ddd6c4;margin:28px 0 16px;"></div>
      <p style="color:${brand.soft};font-size:0.78rem;margin:0;line-height:1.5;">Ein Herz für Hunde · Muttendorf 18d, 8143 Dobl-Zwaring, Österreich · ZVR 1111221788<br>
      ${lang === 'en' ? 'You get this email because you donated through our website. Questions? Simply reply to this email.'
                      : 'Sie erhalten diese E-Mail, weil Sie über unsere Website gespendet haben. Fragen? Antworten Sie einfach auf diese E-Mail.'}<br>
      <a href="https://einherzfuerhunde.com" style="color:${brand.soft};">einherzfuerhunde.com</a></p>
    </div>
  </div>`;

// Confirmation of receipt (only if the donor asked). The Verein is not on the Austrian BMF list
// (Michael, 24 Nov 2026) and most donors live in Germany: we never promise a tax deduction, the donor's tax office decides.
function receiptBlock(i) {
  if (!i.receipt) return '';
  const en = i.lang === 'en';
  const row = (a, b) => `<tr><td style="padding:3px 12px 3px 0;color:#6b7068;vertical-align:top;">${a}</td><td style="padding:3px 0;color:${brand.ink};"><b>${esc(b)}</b></td></tr>`;
  const note = L(i, 'receipt_note', i.lang);
  return `<div style="margin:24px 0 0;padding:16px 18px;background:#fff;border:1px solid #ddd6c4;border-radius:8px;font-family:Arial,Helvetica,sans-serif;font-size:13px;">
    <div style="font-weight:bold;color:${brand.ink};font-size:14px;margin-bottom:8px;">${en ? 'Confirmation of your donation' : 'Bestätigung über den Erhalt Ihrer Spende'}</div>
    <table style="border-collapse:collapse;">
      ${row(en ? 'Received by' : 'Empfänger', 'Ein Herz für Hunde, Muttendorf 18d, 8143 Dobl-Zwaring, ZVR 1111221788')}
      ${row(en ? 'Donor' : 'Spender:in', [i.tax_first, i.tax_last].filter(Boolean).join(' '))}
      ${row(en ? 'Amount' : 'Betrag', eur(i.amount_cents, i.lang) + (i.recurring ? (en ? ' (first monthly payment)' : ' (erste Monatszahlung)') : ''))}
      ${row(en ? 'Date' : 'Datum', fmtDay(i.paid_at, i.lang))}
      ${row(en ? 'Purpose' : 'Zweck', `${L(i, 'label', i.lang)}: ${i.dog_name || ''}`)}
    </table>
    <p style="margin:10px 0 0;color:#6b7068;">${en
      ? 'Ein Herz für Hunde is not on the list of donation-privileged organisations of the Austrian Ministry of Finance. Whether your donation is taken into account for tax is decided by your tax office.'
      : 'Ein Herz für Hunde ist nicht in der Liste der spendenbegünstigten Einrichtungen des österreichischen Finanzministeriums. Ob Ihre Spende steuerlich berücksichtigt wird, entscheidet Ihr Finanzamt.'}</p>
    ${note ? `<p style="margin:10px 0 0;color:#6b7068;white-space:pre-line;">${esc(note)}</p>` : ''}
  </div>`;
}

export const givingTemplates = {
  // To the donor right after the payment
  donorThanks(i, origin) {
    const en = i.lang === 'en', dog = i.dog_name || '', label = L(i, 'label', i.lang), amount = eur(i.amount_cents, i.lang);
    const first = String(i.donor_name || '').split(' ')[0];
    const photo = archImg(thumbOf(i.dog_photo), dog);
    let text;
    if (i.kind === 'sponsor') {
      text = en
        ? `<p>Dear ${esc(first)},</p><p>your <b>${esc(label)}</b> for ${esc(dog)} (${amount} per month) is active. Thank you so much! You walk with ${esc(dog)} all the way to a new home.</p>
           <p>Your sponsorship certificate is ready on your thank-you page. You can change or end your sponsorship at any time with the link below.</p>`
        : `<p>Liebe:r ${esc(first)},</p><p>Ihre <b>${esc(label)}</b> für ${esc(dog)} (${amount} im Monat) ist aktiv. Von Herzen danke! Sie begleiten ${esc(dog)} jetzt auf dem Weg in ein neues Zuhause.</p>
           <p>Ihre Paten-Urkunde wartet auf Ihrer Dankeschön-Seite. Ändern oder beenden können Sie die Patenschaft jederzeit über den Link unten.</p>`;
    } else if (i.status === 'fallback') {
      text = en
        ? `<p>Dear ${esc(first)},</p><p>your donation of ${amount} has arrived, thank you! ${esc(dog)}'s wish "<b>${esc(label)}</b>" was fulfilled by someone else just before you. So we will use your donation for food for all our dogs in Bihać.</p>
           <p>If you would rather have your money back, simply reply to this email and we will refund it.</p>`
        : `<p>Liebe:r ${esc(first)},</p><p>Ihre Spende von ${amount} ist angekommen, danke! ${esc(dog)}s Wunsch „<b>${esc(label)}</b>“ wurde allerdings kurz vor Ihnen schon erfüllt. Darum verwenden wir Ihre Spende für Futter für alle unsere Hunde in Bihać.</p>
           <p>Wenn Sie das nicht möchten, antworten Sie einfach auf diese E-Mail, dann erstatten wir Ihnen den Betrag.</p>`;
    } else {
      text = en
        ? `<p>Dear ${esc(first)},</p><p>your donation of ${amount} for <b>${esc(label)}</b> has arrived. Thank you! Our team in Bosnia will now get it for ${esc(dog)}.</p>
           <p>As soon as ${esc(dog)} has it, we will send you a real photo.</p>`
        : `<p>Liebe:r ${esc(first)},</p><p>Ihre Spende von ${amount} für <b>${esc(label)}</b> ist angekommen. Danke! Unser Team in Bosnien besorgt es jetzt für ${esc(dog)}.</p>
           <p>Sobald ${esc(dog)} es hat, schicken wir Ihnen ein echtes Foto.</p>`;
    }
    const buttons = btn(thanksLink(i.token), i.kind === 'sponsor' ? (en ? 'Thank-you page and certificate' : 'Dankeschön und Urkunde') : (en ? 'Open your thank-you' : 'Ihr Dankeschön ansehen'))
      + (i.kind === 'sponsor' && i.recurring ? ghost(manageLink(origin, i.token), en ? 'Manage sponsorship' : 'Patenschaft verwalten') : '');
    return {
      subject: i.kind === 'sponsor'
        ? (en ? `${dog} says thank you for your sponsorship!` : `${dog} sagt Danke für Ihre Patenschaft!`)
        : (en ? `${dog} says thank you!` : `${dog} sagt Danke!`),
      html: wrap('', `${photo}${i.status === 'fallback' ? '' : quote(L(i, 'thanks', i.lang), dog)}${text}<p>${buttons}</p>
        ${!i.linked_account && i.kind === 'sponsor' ? `<p style="font-size:0.85rem;">${en
          ? `Tip: create a free account with this email address to see ${esc(dog)} under "My area" and get the news first.`
          : `Tipp: Mit einem kostenlosen Konto unter dieser E-Mail-Adresse sehen Sie ${esc(dog)} unter „Mein Bereich“ und bekommen Neuigkeiten als Erste:r.`}
          ${ghost(PORTAL_URL() + '?view=unterstuetzen', en ? 'Create account' : 'Konto anlegen')}</p>` : ''}
        ${receiptBlock(i)}`, i.lang)
    };
  },

  // To the team (always German)
  team(i) {
    const dog = i.dog_name || '?', label = i.label_de || i.gift_key, amount = eur(i.amount_cents, 'de');
    const who = `<p><b>${esc(i.donor_name)}</b> (${esc(i.email)})${i.message ? `<br>Nachricht: „${esc(i.message)}“` : ''}</p>`;
    const tax = i.receipt ? `<p>Wollte eine Bestätigung auf den Namen <b>${esc([i.tax_first, i.tax_last].filter(Boolean).join(' '))}</b>. Sie ging automatisch mit der Dankes-E-Mail mit.</p>` : '<p>Keine Bestätigung gewünscht.</p>';
    if (i.event === 'cancelled') return {
      subject: `Patenschaft beendet: ${dog} / ${i.donor_name}`,
      html: wrap('Eine Patenschaft wurde beendet', `${who}<p>${esc(label)} für <b>${esc(dog)}</b> (${amount} im Monat) wurde in Stripe beendet, nach ${Number(i.months_paid) || 0} bezahlten Monat(en).</p>`, 'de')
    };
    if (i.kind === 'sponsor') return {
      subject: `Neue Patenschaft: ${dog} (${label}, ${amount} im Monat)`,
      html: wrap(`Tolle Nachricht! ${esc(dog)} hat eine neue Patenschaft!`, `${who}<p>${esc(label)}: <b>${amount} im Monat</b> per Stripe.${i.linked_account ? ' Die Person hat ein Konto, der Hund steht jetzt unter „Mein Patenhund“.' : ''}</p>${tax}
        <p>Alles im Überblick: Interner Zugang → Spenden &amp; Wünsche.</p>`, 'de')
    };
    if (i.status === 'fallback') return {
      subject: `Spende für ${dog}: Wunsch war schon erfüllt (${amount})`,
      html: wrap('Spende für einen schon erfüllten Wunsch', `${who}<p>${amount} für „${esc(label)}“ (${esc(dog)}). Der Wunsch war kurz vorher schon bezahlt. Die Person hat erfahren, dass das Geld in die Futterkasse geht, und kann eine Erstattung verlangen (Stripe → Zahlung → Erstatten).</p>${tax}`, 'de')
    };
    return {
      subject: `Tolle Nachricht! ${dog} hat eine Spende für „${label}“ bekommen!`,
      html: wrap(`${esc(i.emoji || '')} ${esc(dog)} bekommt „${esc(label)}“!`, `${who}<p>Betrag: <b>${amount}</b> per Stripe.</p>${tax}
        <p><b>Nächster Schritt:</b> Bitte für ${esc(dog)} besorgen und ein Foto machen. Dann im Portal: Interner Zugang → Spenden &amp; Wünsche → „Foto hochladen“. Die Person bekommt das Foto automatisch.</p>`, 'de')
    };
  },

  // The real photo, once the team uploaded it
  photo({ dog_name, label_de, label_en, photo, note }, donor) {
    const en = donor.lang === 'en', label = en ? label_en : label_de, first = String(donor.name || '').split(' ')[0];
    return {
      subject: en ? `Look! ${dog_name} got the gift you gave` : `Schauen Sie mal: ${dog_name} hat Ihr Geschenk bekommen!`,
      html: wrap('', `<div style="text-align:center;margin:0 0 18px;"><img src="${esc(photo)}" alt="${esc(dog_name)}" width="560" style="width:100%;max-width:560px;border-radius:140px 140px 10px 10px;display:block;"></div>
        <p>${en ? `Dear ${esc(first)},` : `Liebe:r ${esc(first)},`}</p>
        <p>${en ? `here it is: <b>${esc(label)}</b> for ${esc(dog_name)}, made possible by you.` : `hier ist es: <b>${esc(label)}</b> für ${esc(dog_name)}, möglich gemacht von Ihnen.`}</p>
        ${note ? `<p style="white-space:pre-line;font-style:italic;">${esc(note)}</p>` : ''}
        <p>${en ? 'Thank you from all of us in Bihać!' : 'Danke von uns allen aus Bihać!'}</p>
        <p>${btn(thanksLink(donor.token), en ? 'Open your thank-you page' : 'Zu Ihrer Dankeschön-Seite')}</p>`, donor.lang)
    };
  }
};

// ---------- Stripe REST (no SDK: one fewer dependency) ----------
function formEncode(obj, prefix, out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') formEncode(v, key, out);
    else out.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(v)));
  }
  return out.join('&');
}
export async function stripe(path, params, idempotencyKey) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) { const e = new Error('STRIPE_SECRET_KEY missing'); e.status = 503; throw e; }
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const r = await fetch('https://api.stripe.com/v1/' + path, { method: 'POST', headers, body: formEncode(params || {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error('Stripe: ' + ((data.error && data.error.message) || r.status)); e.status = 502; throw e; }
  return data;
}

// Stripe-Signature: t=TIMESTAMP,v1=HMAC(secret, "t.rawBody"). 5-minute tolerance against replays.
export function verifyStripeSignature(raw, header, secret, now = Date.now()) {
  if (!header || !secret) return false;
  const parts = {};
  const v1 = [];
  for (const p of String(header).split(',')) {
    const [k, v] = p.split('=');
    if (k === 't') parts.t = v; else if (k === 'v1') v1.push(v);
  }
  if (!parts.t || !v1.length || Math.abs(now / 1000 - Number(parts.t)) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${parts.t}.${raw}`).digest('hex');
  return v1.some(sig => sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)));
}
