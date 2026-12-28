// Emails and Stripe helpers for api/pay.js (Patenschaft + gift wishes, SQL 21).
// Files starting with "_" are not public endpoints on Vercel.
import crypto from 'node:crypto';
import { PORTAL_PAGE, SPENDEN_PAGE, thumbOf } from './_lib.js';
import { mailShell, mailBtn, mailLink, MAIL } from './_mail.js';

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const brand = { ink: MAIL.ink, clay: MAIL.red, paper: MAIL.paper, soft: MAIL.soft };

export const TEAM_EMAIL = () => process.env.GIVING_TEAM_EMAIL || 'spende@einherzfuerhunde.com';
// Where Stripe sends people back to: the page that shows the portal (website iframe), overridable for tests
export const PORTAL_URL = () => process.env.PORTAL_PAGE_URL || PORTAL_PAGE;
export const SPENDEN_URL = () => process.env.SPENDEN_PAGE_URL || SPENDEN_PAGE;
export const campaignLink = slug => `${SPENDEN_URL()}aktion/${encodeURIComponent(slug)}/`;

export const eur = (cents, lang) => {
  const n = (Number(cents) || 0) / 100;
  return lang === 'en' ? '€' + n.toFixed(2) : '€ ' + n.toFixed(2).replace('.', ',');
};
const fmtDay = (v, lang) => {
  const d = new Date(v || Date.now());
  return d.toLocaleDateString(lang === 'en' ? 'en-GB' : 'de-AT', { timeZone: 'Europe/Vienna', day: 'numeric', month: 'long', year: 'numeric' });
};
const L = (i, k, lang) => (lang === 'en' ? i[k + '_en'] : i[k + '_de']) || i[k + '_de'] || '';
export const thanksLink = token => `${SPENDEN_URL()}danke/?t=${encodeURIComponent(token)}`;
export const manageLink = (origin, token) => `${origin}/api/pay?action=manage&t=${encodeURIComponent(token)}`;

const WELPE = () => MAIL.logo().replace('logo-mail.png', 'spende-welpe.jpg');
// Jerry's Rescue Center donations (SQL 38) get their own picture (puppy in the Verein shirt) and text
const JERRY = () => MAIL.logo().replace('logo-mail.png', 'spende-jerry.jpg');
export const JERRY_SLUG = 'jerrys-rescue-center';
export const GIVING_FROM = () => process.env.GIVING_FROM || 'Ein Herz für Hunde <spende@einherzfuerhunde.com>';
export const KAST_FUND = 'kastration';     // "Jerry’s Promise" (was "Jerry hilft!") Kastrationsfonds (SQL 44)
export const KAST_FUNDS = [KAST_FUND, 'chip', 'einfangen', 'komplett'];   // + Chip, Heimtierausweis, Tollwut-Impfung & Registrierung 40 € (30 € before SQL 76) / Einfangen mit Sedierung 40 € (SQL 55)
// / Das ganze Promise 160 € (SQL 76: split 80 : 40 : 40; SQL 56 had 150 € = 80 : 30 : 40, still used for money given before 76 ran)
// the parts of a 'komplett' amount, as SQL 76 kast_share() splits new money (80 : 40 : 40, rest to Einfangen)
export function kastShares(cents) {
  const c = Math.round(Number(cents) || 0), k = Math.round(c * 80 / 160), ch = Math.round(c * 40 / 160);
  return { kastration: k, chip: ch, einfangen: c - k - ch };
}
const kastSplit = c => { const s = kastShares(c); return `${eur(s.kastration, 'de')} Kastration · ${eur(s.chip, 'de')} Chip, Impfung & Registrierung · ${eur(s.einfangen, 'de')} Einfangen`; };
export const KAST_POOL_FUNDS = [KAST_FUND, 'komplett'];   // these fill the Promise (rounds of 800 €)
const KAST_PAGE = () => (process.env.SITE_URL || 'https://www.einherzfuerhunde.com') + '/jerrys-promise/';
const btn = (href, text) => mailBtn(href, text);
const ghost = (href, text) => mailLink(href, text);
const archImg = (src, alt, w = 260) => src
  ? `<div style="text-align:center;margin:6px 0 18px;"><img src="${esc(src)}" alt="${esc(alt)}" width="${w}" style="width:${w}px;max-width:80%;border-radius:22px;border:3px solid ${brand.ink};display:inline-block;"></div>` : '';
// Urkunde look: title, the dog's Urkunde photo with the same crop + zoom as the certificate (cert_focus "x% y% [zoom]"), red dog name
const certCrop = v => {
  const m = /^(\d{1,3}% \d{1,3}%)(?: ([1-3](?:\.\d{1,2})?))?$/.exec(String(v || ''));
  return { pos: m ? m[1] : '50% 33%', zoom: Math.min(3, Math.max(1, m && m[2] ? parseFloat(m[2]) : 1)) };
};
// no photo -> the puppy picture
const hero = (src, title, who, focus) => { if (!src) { src = WELPE(); focus = '50% 50%'; } const c = certCrop(focus); return `<div style="text-align:center;margin:0 0 18px;">
  <div style="font-family:${MAIL.font};font-weight:700;font-size:30px;letter-spacing:-.02em;color:${MAIL.ink};margin:0 0 16px;">${esc(title)}</div>
  ${src ? `<div role="img" aria-label="${esc(who)}" style="width:100%;height:0;padding-top:48.8%;border-radius:22px;background-color:#EEE;background-image:url('${esc(src)}');background-size:${c.zoom > 1 ? `${Math.round(c.zoom * 100)}% auto` : 'cover'};background-position:${c.pos};background-repeat:no-repeat;box-shadow:0 8px 24px rgba(0,0,0,.16);"></div>` : ''}
  ${who ? `<div style="font-family:${MAIL.font};font-weight:700;font-size:22px;color:${MAIL.red};margin:12px 0 0;">${esc(who)}</div>` : ''}</div>`; };
const quote = (text, who) => `<p style="font-family:${MAIL.font};font-weight:700;font-size:24px;letter-spacing:-.02em;line-height:1.3;color:${brand.ink};text-align:center;margin:0 0 6px;">„${esc(text)}“</p>
  <p style="text-align:center;color:${brand.clay};font-weight:bold;margin:0 0 20px;">${esc(who)}</p>`;

// Same frame as every email (_mail.js); the footer talks about donations
const wrap = (title, body, lang, note) => mailShell({ title, body, note: note || (lang === 'en'
  ? 'Questions? Simply reply to this email.'
  : 'Fragen? Einfach auf diese E-Mail antworten.') });

// Confirmation of receipt (only if the donor asked). No tax note here: the Verein handles that itself (Patlican, 4 Dec 2026).
function receiptBlock(i) {
  if (!i.receipt) return '';
  const en = i.lang === 'en';
  const row = (a, b) => `<tr><td style="padding:3px 12px 3px 0;color:#555555;vertical-align:top;">${a}</td><td style="padding:3px 0;color:${brand.ink};"><b>${esc(b)}</b></td></tr>`;
  const note = L(i, 'receipt_note', i.lang);
  return `<div style="margin:24px 0 0;padding:16px 18px;background:#F2F2F2;border:0;border-radius:16px;font-family:${MAIL.font};font-size:13px;">
    <div style="font-weight:bold;color:${brand.ink};font-size:14px;margin-bottom:8px;">${en ? 'Confirmation of your donation' : 'Bestätigung über den Erhalt deiner Spende'}</div>
    <table style="border-collapse:collapse;">
      ${row(en ? 'Received by' : 'Empfänger', 'Ein Herz für Hunde, Muttendorf 18d, 8143 Dobl-Zwaring, ZVR 1111221788')}
      ${row(en ? 'Donor' : 'Spender:in', [i.tax_first, i.tax_last].filter(Boolean).join(' '))}
      ${row(en ? 'Amount' : 'Betrag', eur(i.amount_cents, i.lang) + (i.recurring ? (en ? ' (first monthly payment)' : ' (erste Monatszahlung)') : ''))}
      ${row(en ? 'Date' : 'Datum', fmtDay(i.paid_at, i.lang))}
      ${row(en ? 'Purpose' : 'Zweck', i.dog_name ? `${L(i, 'label', i.lang)}: ${i.dog_name}` : L(i, 'label', i.lang))}
    </table>
    ${note ? `<p style="margin:10px 0 0;color:#555555;white-space:pre-line;">${esc(note)}</p>` : ''}
  </div>`;
}

const HOPE = lang => `<p style="text-align:center;font-family:${MAIL.font};font-weight:700;font-size:18px;color:${MAIL.red};margin:18px 0 0;">${lang === 'en' ? 'Our greatest hope is<br>people with a heart like yours.' : 'Unsere größte Hoffnung sind<br>Menschen mit einem Herzen wie deinem.'}</p>`;
const STREET = lang => lang === 'en'
  ? 'We did not choose our life on the street. All the more wonderful that you decided to help us today.'
  : 'Wir haben uns unser Leben auf der Straße nicht ausgesucht. Umso schöner ist es, dass du dich heute entschieden hast, uns zu helfen.';

export const givingTemplates = {
  // SEPA-Lastschrift (Michael, 11 Dec 2026): 'pending' right after checkout, 'failed' if the bank refuses. No thanks/certificate before the money is really there.
  sepaDonor(i) {
    const en = i.lang === 'en', first = esc(String(i.name || '').split(' ')[0]), what = esc(i.what);
    const sum = i.amount ? eur(i.amount, i.lang) : '';
    if (i.state === 'failed') {
      const site = process.env.SITE_URL || 'https://www.einherzfuerhunde.com';
      return { subject: en ? 'Your direct debit did not go through' : 'Deine Lastschrift hat leider nicht geklappt',
        html: wrap('', `${hero(WELPE(), en ? 'Unfortunately it did not work' : 'Das hat leider nicht geklappt', '', '50% 50%')}
          <p style="text-align:center;">${first ? (en ? `Dear ${first}, ` : `Liebe:r ${first}, `) : ''}${en ? `your bank did not accept the direct debit${sum ? ` of ${sum}` : ''}${what ? ` (${what})` : ''}. Nothing was charged, and ${i.recurring ? 'the sponsorship was not started' : 'the donation was not booked'}.` : `deine Bank hat die Lastschrift${sum ? ` über ${sum}` : ''}${what ? ` (${what})` : ''} nicht angenommen. Es wurde nichts abgebucht und ${i.recurring ? 'die Patenschaft wurde nicht gestartet' : 'die Spende wurde nicht verbucht'}.`}</p>
          <p style="text-align:center;">${en ? 'Common reasons: a typo in the IBAN or not enough funds on the account. If you would like to try again, you can do it here, for example with card or PayPal:' : 'Häufige Gründe: ein Tippfehler in der IBAN oder zu wenig Deckung am Konto. Wenn du es noch einmal versuchen möchtest, geht das hier, zum Beispiel mit Karte oder PayPal:'}</p>
          <p style="text-align:center;">${btn(i.recurring ? PORTAL_URL() + '?view=hunde' : site + '/spenden/#formular', en ? 'Try again' : 'Noch einmal versuchen')}</p>`, i.lang) };
    }
    return { subject: en ? (i.recurring ? 'Your sponsorship is set up' : 'Your donation is on its way') : (i.recurring ? 'Deine Patenschaft ist eingerichtet' : 'Deine Spende ist unterwegs'),
      html: wrap('', `${hero(WELPE(), en ? 'Everything is set up!' : 'Alles ist eingerichtet!', '', '50% 50%')}
        <p style="text-align:center;">${first ? (en ? `Dear ${first}, ` : `Liebe:r ${first}, `) : ''}${en ? `thank you! ${what ? `<b>${what}</b>` : 'Your payment'}${sum ? ` (${sum})` : ''} is set up. Because you chose direct debit, the ${i.recurring ? 'first ' : ''}payment will be collected from your bank account within the next few business days.` : `danke! ${what ? `<b>${what}</b>` : 'Deine Zahlung'}${sum ? ` (${sum})` : ''} ist eingerichtet. Weil du per Lastschrift zahlst, wird die ${i.recurring ? 'erste ' : ''}Zahlung in den nächsten Werktagen von deinem Konto abgebucht.`}</p>
        <p style="text-align:center;">${en ? 'As soon as your bank confirms it, you will get another email from us.' : 'Sobald deine Bank sie bestätigt, bekommst du noch eine E-Mail von uns.'}</p>`, i.lang) };
  },
  sepaTeam(i) {
    if (i.kind === 'dispute') return { subject: `⚠️ Lastschrift zurückgebucht (${eur(i.amount, 'de')})`,
      html: wrap('', `<p>Eine Zahlung wurde von der Bank zurückgeholt (Rückbuchung / Dispute).</p><p>Betrag: <b>${eur(i.amount, 'de')}</b><br>Grund: ${esc(i.reason || '?')}<br>Stripe-Zahlung: ${esc(i.id || '')}</p><p>Bitte im Stripe-Dashboard unter Zahlungen → Disputes ansehen.</p>`, 'de') };
    const failed = i.state === 'failed';
    return { subject: failed ? `❌ Lastschrift fehlgeschlagen: ${i.what || ''}` : `⏳ Lastschrift unterwegs: ${i.what || ''}`,
      html: wrap('', `<p>${failed ? 'Die Bank hat die Lastschrift abgelehnt. Nichts verbucht, Spender:in hat eine E-Mail bekommen.' : 'Neue Zahlung per SEPA-Lastschrift. Sie zählt erst, wenn die Bank bestätigt (dann kommt die normale Spenden-E-Mail).'}</p>
        <p>${esc(i.name)} (${esc(i.email)})<br>${esc(i.what)}${i.amount ? ' · ' + eur(i.amount, 'de') : ''}</p>`, 'de') };
  },
  // To the donor right after the payment
  donorThanks(i, origin) {
    const en = i.lang === 'en', dog = i.dog_name || '', label = L(i, 'label', i.lang), amount = eur(i.amount_cents, i.lang);
    const first = String(i.donor_name || '').split(' ')[0];
    const photo = archImg(thumbOf(i.dog_photo), dog);
    // for a Spendenaktion "Im Gedenken": quiet words, no picture
    if (i.kind === 'donation' && i.memorial) return {
      subject: en ? 'Thank you for your donation in memory' : 'Danke für deine Spende im Gedenken',
      html: wrap(en ? 'Thank you for your donation' : 'Danke für deine Spende', `${en
        ? `<p>Dear ${esc(first)},</p><p>your donation of <b>${amount}</b> for <b>${esc(i.memorial)}</b> has arrived. It helps our dogs in Bihać / Bosnia.</p><p>Thank you.</p><p>Your team of Ein Herz für Hunde</p>`
        : `<p>Liebe:r ${esc(first)},</p><p>deine Spende von <b>${amount}</b> für <b>${esc(i.memorial)}</b> ist angekommen. Sie hilft unseren Hunden in Bihać / Bosnien.</p><p>Danke.</p><p>Dein Team von Ein Herz für Hunde</p>`}${receiptBlock(i)}`, i.lang)
    };
    // Jerry’s Promise (SQL 44): Michael's own text (14 Dec 2026, via Yavuz) as a letter; the page is the main button. EN = translation.
    if (i.kind === 'donation' && i.kast) {
      // chip / einfangen (SQL 55): the same letter, only the fund sentences differ (MY wording, not Michael's: flagged to Yavuz 15 Dec 2026)
      const fx = i.fund === 'chip' ? (en ? [
        'Your donation goes straight into our fund for chip, vaccination and registration. With every 40 euros, a dog or cat in Bihać gets a microchip, a pet passport, a rabies vaccination and is officially registered.',
        'The best part? You can follow what we achieve together at any time. We document every animal and publish the vet invoices and proofs of payment that go with them.',
        'And we carry on. Because our help has no final fundraising goal.'
      ] : [
        'Deine Spende fließt direkt in unseren Fonds für Chip, Impfung und Registrierung. Mit jeweils 40 Euro bekommt ein Hund oder eine Katze in Bihać einen Chip, einen Heimtierausweis, eine Tollwut-Impfung und wird offiziell registriert.',
        'Das Besondere daran? Du kannst jederzeit nachvollziehen, was wir gemeinsam bewirken. Wir dokumentieren jedes Tier und veröffentlichen die dazugehörigen Tierarztrechnungen und Zahlungsnachweise.',
        'Und es geht weiter. Denn unsere Hilfe hat kein endgültiges Spendenziel.'
      ]) : i.fund === 'einfangen' ? (en ? [
        'Your donation goes straight into our fund for catching street dogs. With every 40 euros, we can safely catch a shy street dog in Bihać with sedation, so that it can be neutered and cared for.',
        'The best part? You can follow what we achieve together at any time. We document every animal and publish the vet invoices and proofs of payment that go with them.',
        'And we carry on. Because our help has no final fundraising goal.'
      ] : [
        'Deine Spende fließt direkt in unseren Fonds für das Einfangen von Straßenhunden. Mit jeweils 40 Euro können wir einen scheuen Straßenhund in Bihać mit Sedierung sicher einfangen, damit er kastriert und versorgt werden kann.',
        'Das Besondere daran? Du kannst jederzeit nachvollziehen, was wir gemeinsam bewirken. Wir dokumentieren jedes Tier und veröffentlichen die dazugehörigen Tierarztrechnungen und Zahlungsnachweise.',
        'Und es geht weiter. Denn unsere Hilfe hat kein endgültiges Spendenziel.'
      ]) : i.fund === 'komplett' ? (en ? [
        'Your donation is our whole promise for a street dog in Bihać: safe catching with sedation, neutering, a microchip, a pet passport, a rabies vaccination and official registration. We split it over our three funds: 80 euros for neutering, 40 euros for chip, vaccination and registration and 40 euros for catching, for every 160 euros.',
        'The best part? You can follow what we achieve together at any time. We document every animal and publish the vet invoices and proofs of payment that go with them.',
        'And we carry on. Because our help has no final fundraising goal.'
      ] : [
        'Deine Spende ist unser ganzes Promise für einen Straßenhund in Bihać: sicheres Einfangen mit Sedierung, Kastration, Chip, Heimtierausweis, Tollwut-Impfung und offizielle Registrierung. Wir teilen sie auf unsere drei Fonds auf: von je 160 Euro gehen 80 Euro in die Kastration, 40 Euro in Chip, Impfung und Registrierung und 40 Euro in das Einfangen.',
        'Das Besondere daran? Du kannst jederzeit nachvollziehen, was wir gemeinsam bewirken. Wir dokumentieren jedes Tier und veröffentlichen die dazugehörigen Tierarztrechnungen und Zahlungsnachweise.',
        'Und es geht weiter. Denn unsere Hilfe hat kein endgültiges Spendenziel.'
      ]) : null;
      const n = (Number(i.amount_cents) || 0) / 100, two = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
      const sum = en ? '€' + n.toLocaleString('en-GB', two) : n.toLocaleString('de-DE', two) + ' €'; // Michael writes "80,00 €"
      const para = t => `<p style="text-align:left;margin:0 0 14px;">${t}</p>`;
      const letter = (en ? [
        `Hello ${esc(first)},`,
        `your ${i.recurring ? 'monthly ' : ''}donation of ${sum} for <b>Jerry’s Promise</b> has arrived. Thank you with all our hearts!`,
        'With your gift you help us prevent animal suffering before it even begins.',
        'Your donation goes straight into our shared neutering fund. Every time we reach 800 euros together, we give ten dogs and cats in Bihać a free neutering.',
        'The best part? You can follow what we achieve together at any time. We document the neuterings and publish the vet invoices and proofs of payment that go with them.',
        'And after every promise kept, we carry on. Because our help has no final fundraising goal.'
      ] : [
        `Hallo ${esc(first)},`,
        `deine ${i.recurring ? 'monatliche ' : ''}Spende von ${sum} für <b>Jerry’s Promise</b> ist angekommen. Von Herzen DANKE dafür!`,
        'Mit deinem Beitrag hilfst du uns, Tierleid zu verhindern, noch bevor es überhaupt entsteht.',
        'Deine Spende fließt direkt in unseren gemeinsamen Kastrationsfonds. Immer wenn wir gemeinsam 800 Euro erreichen, ermöglichen wir zehn Hunden und Katzen in Bihać eine kostenlose Kastration.',
        'Das Besondere daran? Du kannst jederzeit nachvollziehen, was wir gemeinsam bewirken. Wir dokumentieren die durchgeführten Kastrationen und veröffentlichen die dazugehörigen Tierarztrechnungen und Zahlungsnachweise.',
        'Und nach jedem eingelösten Promise geht es weiter. Denn unsere Hilfe hat kein endgültiges Spendenziel.'
      ]).map((p, k) => fx && k >= 3 ? fx[k - 3] : p).map(para).join('');
      const links = btn(KAST_PAGE(), en ? 'Follow what we achieve together' : 'Gemeinsam verfolgen, was wir bewirken')
        + '<br>' + ghost(thanksLink(i.token), en ? 'See your personal thank-you' : 'Dein persönliches Dankeschön ansehen')
        + (i.recurring ? '<br>' + ghost(manageLink(origin, i.token), en ? 'Manage monthly donation' : 'Monatliche Spende verwalten') : '');
      return {
        subject: en ? 'Thank you for your donation!' : 'Danke für deine Spende!',
        html: wrap('', `${hero(WELPE(), en ? 'Together we prevent animal suffering. ❤️' : 'Gemeinsam verhindern wir Tierleid. ❤️', '', '50% 50%')}${letter}
        <p style="text-align:center;margin:20px 0 0;">${links}</p>${HOPE(i.lang)}
        <p style="text-align:center;margin:10px 0 0;">${en ? 'Thank you for being one of them. ❤️' : 'Danke, dass du einer dieser Menschen bist. ❤️'}</p>
        <p style="text-align:center;margin:18px 0 0;">${en ? 'Your team at Ein Herz für Hunde' : 'Dein Team von Ein Herz für Hunde'}</p>
        ${receiptBlock(i)}`, i.lang)
      };
    }
    let text;
    if (i.kind === 'sponsor' && i.manual) {
      text = en
        ? `<p>Dear ${esc(first)},</p><p>thank you for being ${esc(dog)}'s sponsor! We now keep your <b>${esc(label)}</b> in our new online system too.</p>
           <p>Your sponsorship certificate is ready on your thank-you page, and there you can also write to us at any time.</p>`
        : `<p>Liebe:r ${esc(first)},</p><p>danke, dass du Pate oder Patin von ${esc(dog)} bist! Deine <b>${esc(label)}</b> führen wir jetzt auch in unserem neuen Online-System.</p>
           <p>Deine Paten-Urkunde wartet auf deiner Dankeschön-Seite. Dort kannst du uns auch jederzeit schreiben.</p>`;
    } else if (i.kind === 'sponsor') {
      text = en ? `<p style="text-align:center;">Dear ${esc(first)}, your sponsorship for ${esc(dog)} is active. Your certificate is ready!</p>`
        : `<p style="text-align:center;">Liebe:r ${esc(first)}, deine Patenschaft für ${esc(dog)} ist aktiv. Deine Urkunde ist fertig!</p>`;
    } else if (i.kind === 'donation' && i.jerry) {
      text = en
        ? `<p style="text-align:center;">Dear ${esc(first)}, your donation of ${amount} for <b>Jerry's Rescue &amp; Rehab Center</b> has arrived.</p><p style="text-align:center;">With it you are helping to build our first own shelter near Bihać, a safe place for the dogs of the street.</p>`
        : `<p style="text-align:center;">Liebe:r ${esc(first)}, deine Spende von ${amount} für <b>Jerry’s Rescue &amp; Rehab Center</b> ist angekommen.</p><p style="text-align:center;">Damit hilfst du, unser erstes eigenes Tierheim bei Bihać zu bauen, einen sicheren Ort für die Hunde von der Straße.</p>`;
      const wall = (process.env.SITE_URL || 'https://www.einherzfuerhunde.com') + '/jerrys-rescue-center/#herzen';
      text += i.on_wall
        ? (en ? `<div style="margin:22px auto;max-width:440px;padding:18px;border-radius:14px;background:#D2223E;color:#fff;text-align:center;"><div style="font-size:34px;line-height:1;">❤️</div><p style="margin:8px 0 12px;font-size:17px;"><b>Your heart is now on our Wall of Hearts!</b></p><a href="${wall}" style="display:inline-block;background:#fff;color:#D2223E;text-decoration:none;padding:10px 18px;border-radius:999px;font-weight:bold;">See your heart</a></div>`
              : `<div style="margin:22px auto;max-width:440px;padding:18px;border-radius:14px;background:#D2223E;color:#fff;text-align:center;"><div style="font-size:34px;line-height:1;">❤️</div><p style="margin:8px 0 12px;font-size:17px;"><b>Dein Herz hängt jetzt an unserer Wall of Hearts!</b></p><a href="${wall}" style="display:inline-block;background:#fff;color:#D2223E;text-decoration:none;padding:10px 18px;border-radius:999px;font-weight:bold;">Dein Herz ansehen</a></div>`)
        : (en ? `<div style="margin:22px auto;max-width:440px;padding:18px;border-radius:14px;border:2px dashed #D2223E;background:#FFF4F5;text-align:center;"><div style="font-size:34px;line-height:1;">❤️</div><p style="margin:8px 0 0;font-size:16px;"><b>Would you like your own heart on our <a href="${wall}" style="color:#D2223E;">Wall of Hearts</a>?</b><br>Just reply "Yes" to this email and we'll put your name up.</p></div>`
              : `<div style="margin:22px auto;max-width:440px;padding:18px;border-radius:14px;border:2px dashed #D2223E;background:#FFF4F5;text-align:center;"><div style="font-size:34px;line-height:1;">❤️</div><p style="margin:8px 0 0;font-size:16px;"><b>Möchtest du dein eigenes Herz auf unserer <a href="${wall}" style="color:#D2223E;">Wall of Hearts</a>?</b><br>Antworte einfach mit „Ja“ auf diese Mail und wir hängen deinen Namen auf.</p></div>`);
    } else if (i.kind === 'donation') {
      text = en
        ? `<p style="text-align:center;">Dear ${esc(first)}, your ${i.recurring ? 'monthly ' : ''}donation of ${amount} (${esc(label)}) has arrived.</p><p style="text-align:center;">${STREET('en')}</p>`
        : `<p style="text-align:center;">Liebe:r ${esc(first)}, deine ${i.recurring ? 'monatliche ' : ''}Spende von ${amount} (${esc(label)}) ist angekommen.</p><p style="text-align:center;">${STREET('de')}</p>`;
    } else if (i.status === 'fallback') {
      text = en
        ? `<p>Dear ${esc(first)},</p><p>thank you so much for your donation of ${amount} and for wanting to make a small wish come true for one of our dogs. ❤️</p>
           <p>Luckily, ${esc(dog)}'s wish for <b>${esc(label)}</b> was already fulfilled just before your donation. If that is okay for you, we would love to use your donation for the next open wish of one of our dogs and bring joy to another four-legged friend.</p>
           <p>Thank you for giving our dogs a piece of happiness!</p>`
        : `<p>Liebe:r ${esc(first)},</p><p>vielen Dank für deine Spende von ${amount} und dafür, dass du einem unserer Hunde einen kleinen Wunsch erfüllen möchtest. ❤️</p>
           <p>${esc(dog)}s Wunsch nach <b>${esc(label)}</b> wurde glücklicherweise kurz vor deiner Spende bereits erfüllt. Wenn das für dich in Ordnung ist, würden wir mit deiner Spende gerne den nächsten offenen Wunsch eines unserer Hunde erfüllen und damit einem anderen Vierbeiner eine Freude bereiten.</p>
           <p>Danke, dass du unseren Hunden ein Stück Glück schenkst!</p>`;
    } else {
      text = en
        ? `<p>Dear ${esc(first)},</p><p>your donation of ${amount} for <b>${esc(label)}</b> has arrived. Thank you! Our team in Bosnia will now get it for ${esc(dog)}.</p>`
        : `<p>Liebe:r ${esc(first)},</p><p>deine Spende von ${amount} für <b>${esc(label)}</b> ist angekommen. Danke! Unser Team in Bosnien besorgt es jetzt für ${esc(dog)}.</p>`;
    }
    const buttons = btn(thanksLink(i.token), i.kind === 'sponsor' ? (en ? 'Thank-you page and certificate' : 'Dankeschön und Urkunde') : (en ? 'Open your thank-you' : 'Dein Dankeschön ansehen'))
      + (i.kind === 'sponsor' && i.recurring && !i.manual ? ghost(manageLink(origin, i.token), en ? 'Manage sponsorship' : 'Patenschaft verwalten') : '')
      + (i.kind === 'donation' && i.recurring ? ghost(manageLink(origin, i.token), en ? 'Manage monthly donation' : 'Monatliche Spende verwalten') : '');
    if (i.kind === 'donation') return {
      subject: en ? 'Thank you for your donation!' : 'Danke für deine Spende!',
      html: wrap('', `${hero(i.jerry ? JERRY() : WELPE(), en ? 'Thank you!' : 'Danke!', '', '50% 50%')}${text}<p style="text-align:center;">${buttons}</p>${HOPE(i.lang)}
        ${receiptBlock(i)}`, i.lang)
    };
    return {
      subject: i.kind === 'sponsor'
        ? (en ? `${dog} says thank you for your sponsorship!` : `${dog} sagt Danke für deine Patenschaft!`)
        : (en ? `${dog} says thank you!` : `${dog} sagt Danke!`),
      html: wrap('', `${i.status === 'fallback' && photo ? photo : hero(i.dog_photo, i.kind === 'sponsor' ? (en ? 'Thank you!' : 'Danke!') : L(i, 'thanks', i.lang), dog, i.cert_focus)}${text}<p style="text-align:center;">${buttons}</p>${HOPE(i.lang)}
        ${receiptBlock(i)}`, i.lang)
    };
  },

  // To the donor when a monthly Patenschaft / monthly donation ends in Stripe (3 Dec 2026)
  // A monthly payment did not go through (SQL 90). Friendly, no pressure: usually just an expired card.
  donorPaymentFailed(i, origin) {
    const en = i.lang === 'en', dog = i.dog_name || '', pate = i.kind === 'sponsor' && !!dog, first = String(i.donor_name || '').split(' ')[0];
    const amount = `<b>${eur(i.amount_due || i.amount_cents, i.lang)}</b>`;
    const what = pate ? (en ? `your sponsorship for ${esc(dog)}` : `deine Patenschaft für ${esc(dog)}`) : (en ? 'your monthly donation' : 'deine monatliche Spende');
    const retry = i.retry_at ? (en ? ` The next try is planned around ${fmtDay(i.retry_at * 1000, 'en')}, so it is best to take a look before then.` : ` Der nächste Versuch ist rund um den ${fmtDay(i.retry_at * 1000, 'de')} geplant, am besten schaust du vorher kurz nach.`) : '';
    const text = en
      ? `<p style="text-align:center;">Dear ${esc(first)}, this month's payment of ${amount} for ${what} did not go through. That happens, for example when a card has expired.</p>
         <p style="text-align:center;">You can check or change your payment method with the button below.${retry}</p>
         <p style="text-align:center;">If you would like to stop, that is fine too: the second link is for that. Thank you for being there for our dogs!</p>`
      : `<p style="text-align:center;">Liebe:r ${esc(first)}, die Abbuchung von ${amount} für ${what} hat diesen Monat leider nicht geklappt. Das kommt vor, zum Beispiel wenn eine Karte abgelaufen ist.</p>
         <p style="text-align:center;">Mit dem Knopf unten kannst du deine Zahlungsart prüfen oder ändern.${retry}</p>
         <p style="text-align:center;">Wenn du aufhören möchtest, ist das auch in Ordnung: Dafür ist der zweite Link da. Danke, dass du für unsere Hunde da bist!</p>`;
    return {
      subject: en ? `Your monthly payment did not go through${pate ? ` (${dog})` : ''}` : `Deine monatliche Abbuchung hat nicht geklappt${pate ? ` (${dog})` : ''}`,
      html: wrap('', `${hero(pate ? i.dog_photo : WELPE(), en ? 'A quick look, please' : 'Kurz nachschauen, bitte', pate ? dog : '', pate ? i.cert_focus : '50% 50%')}${text}
        <p style="text-align:center;">${btn(`${manageLink(origin, i.token)}&lang=${en ? 'en' : 'de'}`, en ? 'Check payment method' : 'Zahlungsart prüfen')}${ghost(`${manageLink(origin, i.token)}&end=1&lang=${en ? 'en' : 'de'}`, pate ? (en ? 'End sponsorship' : 'Patenschaft beenden') : (en ? 'End monthly donation' : 'Monatliche Spende beenden'))}</p>`, i.lang)
    };
  },
  teamPaymentFailed(i) {
    const pate = i.kind === 'sponsor' && !!i.dog_name, label = i.label_de || i.gift_key || '';
    return {
      subject: `Monatliche Abbuchung nicht geklappt: ${i.donor_name}${pate ? ` / ${i.dog_name}` : ''}`,
      html: wrap('Eine monatliche Abbuchung hat nicht geklappt', `<p><b>${esc(i.donor_name)}</b> (${esc(i.email)})</p>
        <p>${esc(label)}${pate ? ` für <b>${esc(i.dog_name)}</b>` : ''}: <b>${eur(i.amount_due || i.amount_cents, 'de')}</b> konnten diesen Monat nicht abgebucht werden.</p>
        <p>${i.retry_at ? `Der nächste Versuch ist rund um den ${fmtDay(i.retry_at * 1000, 'de')} geplant. Manchmal klappt er erst, wenn die Person ihre Zahlungsart erneuert hat.` : 'Stripe hat uns keinen Termin für einen weiteren Versuch genannt.'}</p>
        <p>${i.donor_mailed ? 'Die Person hat schon eine freundliche E-Mail mit dem Link zum Ändern der Zahlungsart bekommen.' : 'Die E-Mail an die Person ging <b>nicht</b> raus. Bitte schreibt ihr kurz.'}</p>`, 'de')
    };
  },
  // Asked for on the website ("Monatliche Spende verwalten"): one button per running Patenschaft / monthly donation
  manageLinks({ list, lang }, origin) {
    const en = lang === 'en', first = String(list[0].donor_name || '').split(' ')[0];
    const rows = list.map(i => {
      const pate = i.kind === 'sponsor' && i.dog_name, label = L(i, 'label', lang) || (en ? 'Monthly donation' : 'Monatliche Spende');
      const name = pate ? (en ? `${label} for ${i.dog_name}` : `${label} für ${i.dog_name}`) : label;
      return `<div style="margin:0 0 18px;padding:18px;background:#F2F2F2;border-radius:16px;text-align:center;"><p style="margin:0 0 12px;"><b>${esc(name)}</b></p>
        ${btn(`${manageLink(origin, i.token)}&lang=${en ? 'en' : 'de'}`, en ? 'Change payment method' : 'Zahlungsart ändern')}${ghost(`${manageLink(origin, i.token)}&end=1&lang=${en ? 'en' : 'de'}`, en ? 'End it' : 'Beenden')}</div>`;
    }).join('');
    return {
      subject: en ? 'Your link to manage your monthly donation' : 'Dein Link zum Verwalten deiner monatlichen Spende',
      html: wrap(en ? 'Your monthly donation' : 'Deine monatliche Spende', `<p>${en ? `Dear ${esc(first)}, here you can change your payment method or end your monthly donation.` : `Liebe:r ${esc(first)}, hier kannst du deine Zahlungsart ändern oder deine monatliche Spende beenden.`}</p>
        ${rows}<p style="font-size:0.85rem;">${en ? 'Please do not pass these links on. If you did not ask for this email, simply ignore it: nothing changes.' : 'Bitte gib diese Links nicht weiter. Falls du diese E-Mail nicht angefordert hast, ignoriere sie einfach: Es ändert sich nichts.'}</p>`, lang)
    };
  },
  donorGoodbye(i) {
    const en = i.lang === 'en', dog = i.dog_name || '', first = String(i.donor_name || '').split(' ')[0];
    const n = Number(i.months_paid) || 0;
    if (i.kind === 'sponsor') {
      const tier = { pate_klein: 'klein', pate_gross: 'gross', futterpate: 'futter' }[i.gift_key] || 'klein';
      const again = `${PORTAL_URL()}?hund=${encodeURIComponent(i.dog_id || '')}&pate=${tier}`;
      const months = n > 1 ? (en ? ` For ${n} months you were there for ${esc(dog)}.` : ` ${n} Monate lang warst du für ${esc(dog)} da.`) : '';
      const text = en
        ? `<p style="text-align:center;">Dear ${esc(first)}, your sponsorship for ${esc(dog)} has now ended.${months} Thank you from the bottom of our hearts for every month you stood by ${esc(dog)}'s side.</p>
           <p style="text-align:center;">If this was a mistake, or you would like to come back one day, you are always welcome. And if you want to tell us something, simply reply to this email.</p>`
        : `<p style="text-align:center;">Liebe:r ${esc(first)}, deine Patenschaft für ${esc(dog)} ist jetzt beendet.${months} Von Herzen danke für jeden Monat, in dem du an ${esc(dog)}s Seite warst.</p>
           <p style="text-align:center;">Falls das ein Versehen war oder du irgendwann wiederkommen möchtest: Du bist jederzeit willkommen. Und wenn du uns etwas sagen möchtest, antworte einfach auf diese E-Mail.</p>`;
      return {
        subject: en ? `${dog} says thank you for your time as a sponsor` : `${dog} sagt Danke für deine Zeit als Pate`,
        html: wrap('', `${hero(i.dog_photo, en ? 'Thank you for everything!' : 'Danke für alles!', dog, i.cert_focus)}${text}
          <p style="text-align:center;">${btn(again, en ? `Sponsor ${dog} again` : `Wieder Pate von ${dog} werden`)}${ghost(thanksLink(i.token), en ? 'Your thank-you page' : 'Deine Dankeschön-Seite')}</p>`, i.lang)
      };
    }
    const site = process.env.SITE_URL || 'https://www.einherzfuerhunde.com';
    const text = en
      ? `<p style="text-align:center;">Dear ${esc(first)}, your monthly donation has now ended.${n > 1 ? ` For ${n} months you helped our dogs in Bihać / Bosnia.` : ''} Thank you so much for that!</p>
         <p style="text-align:center;">You are always welcome back. And if you want to tell us something, simply reply to this email.</p>`
      : `<p style="text-align:center;">Liebe:r ${esc(first)}, deine monatliche Spende ist jetzt beendet.${n > 1 ? ` ${n} Monate lang hast du unseren Hunden in Bihać / Bosnien geholfen.` : ''} Dafür sagen wir von Herzen Danke!</p>
         <p style="text-align:center;">Du bist jederzeit wieder willkommen. Und wenn du uns etwas sagen möchtest, antworte einfach auf diese E-Mail.</p>`;
    return {
      subject: en ? 'Thank you for your monthly donation' : 'Danke für deine monatliche Spende',
      html: wrap('', `${hero(WELPE(), en ? 'Thank you for everything!' : 'Danke für alles!', '', '50% 50%')}${text}
        <p style="text-align:center;">${btn(site + '/spenden/#formular', en ? 'Donate again' : 'Wieder spenden')}</p>`, i.lang)
    };
  },

  // ---------- Spendenaktionen (SQL 29) ----------
  // organizer started a campaign: we check it first
  campaignReceived(c) {
    const en = c.lang === 'en', first = String(c.organizer_name || '').split(' ')[0];
    if (c.occasion === 'gedenken') return {   // in memory of someone: quiet words, no picture, no "thank you, how wonderful"
      subject: en ? `Your memorial fundraiser "${c.title}" has arrived` : `Deine Gedenkaktion „${c.title}“ ist angekommen`,
      html: wrap(en ? 'Your memorial fundraiser' : 'Deine Gedenkaktion', en
        ? `<p>Dear ${esc(first)},</p><p>thank you for thinking of our dogs with <b>${esc(c.title)}</b>. We will have a short look and switch the page on, usually within a day. Then you get your own link to pass on.</p>`
        : `<p>Liebe:r ${esc(first)},</p><p>danke, dass du mit <b>${esc(c.title)}</b> an unsere Hunde denkst. Wir schauen kurz drüber und schalten die Seite frei, meistens innerhalb eines Tages. Dann bekommst du deinen eigenen Link zum Weitergeben.</p>`, c.lang)
    };
    return {
      subject: en ? `Your fundraiser "${c.title}" has arrived` : `Deine Spendenaktion „${c.title}“ ist angekommen`,
      html: wrap(en ? 'Thank you for your fundraiser!' : 'Danke für deine Spendenaktion!', hero(WELPE(), '', '', '50% 50%') + (en
        ? `<p>Dear ${esc(first)},</p><p>thank you so much for starting <b>${esc(c.title)}</b> for our dogs in Bihać / Bosnia! We will have a short look and switch it on, usually within a day. Then you get your own link to share.</p>`
        : `<p>Liebe:r ${esc(first)},</p><p>vielen Dank, dass du <b>${esc(c.title)}</b> für unsere Hunde in Bihać / Bosnien startest! Wir schauen kurz drüber und schalten die Aktion frei, meistens innerhalb eines Tages. Dann bekommst du deinen eigenen Link zum Teilen.</p>`), c.lang)
    };
  },
  campaignTeam(c) {
    return {
      subject: `Neue Spendenaktion zum Freigeben: ${c.title}`,
      html: wrap('Neue Spendenaktion', `${hero(c.cover || c.photo, '', '', '50% 35%')}<p><b>${esc(c.organizer_name)}</b> (${esc(c.organizer_email)}) möchte eine Spendenaktion starten:</p>
        <p><b>${esc(c.title)}</b><br>Ziel: ${eur(c.goal_cents, 'de')}${c.ends_on ? `<br>Bis: ${fmtDay(c.ends_on, 'de')}` : ''}</p>
        ${c.story ? `<p style="white-space:pre-line;">${esc(c.story)}</p>` : ''}
        <p>Freigeben oder ablehnen: Interner Zugang → Spenden &amp; Wünsche → Spendenaktionen.</p>`, 'de')
    };
  },
  // approved: the share link
  campaignLive(c) {
    const en = c.lang === 'en', first = String(c.organizer_name || '').split(' ')[0];
    const link = campaignLink(c.slug);
    const cover = c.cover || c.photo;
    if (c.occasion === 'gedenken') return {
      subject: en ? `Your memorial fundraiser is online: ${c.title}` : `Deine Gedenkaktion ist online: ${c.title}`,
      html: wrap(en ? 'Your memorial fundraiser is online' : 'Deine Gedenkaktion ist online', `${en
        ? `<p>Dear ${esc(first)},</p><p>the page <b>${esc(c.title)}</b> is now online. You can pass on the link to family and friends. When someone donates, we will let you know.</p>`
        : `<p>Liebe:r ${esc(first)},</p><p>die Seite <b>${esc(c.title)}</b> ist jetzt online. Du kannst den Link an Familie und Freunde weitergeben. Wenn jemand spendet, geben wir dir Bescheid.</p>`}
        <p style="text-align:center;">${btn(link, en ? 'Open the page' : 'Zur Seite')}</p>
        <p style="text-align:center;font-size:13px;color:#555555;word-break:break-all;">${esc(link)}</p>
        <p>${en ? 'Your team of Ein Herz für Hunde' : 'Dein Team von Ein Herz für Hunde'}</p>`, c.lang)
    };
    return {
      subject: en ? `Your fundraiser is live: ${c.title}` : `Deine Spendenaktion ist online: ${c.title}`,
      html: wrap(en ? 'Your fundraiser is live! ❤️' : 'Deine Spendenaktion ist online! ❤️', `${cover ? `<div style="margin:0 0 18px;"><div role="img" aria-label="${esc(c.title)}" style="width:100%;height:0;padding-top:52%;border-radius:22px;background-color:${c.cover_fit === 'contain' || Number(c.cover_zoom) < 100 ? '#FFF' : '#EEE'};background-image:url('${esc(cover)}');background-repeat:no-repeat;background-size:${c.cover_fit === 'contain' || Number(c.cover_zoom) < 100 ? 'contain' : (Number(c.cover_zoom) > 0 && Number(c.cover_zoom) !== 100 ? `${Math.min(300, Number(c.cover_zoom))}% auto` : 'cover')};background-position:${c.cover_fit === 'contain' || Number(c.cover_zoom) < 100 ? 'center' : (/^\d{1,3}% \d{1,3}%$/.test(c.cover_pos || '') ? c.cover_pos : '50% 35%')};"></div></div>` : hero(WELPE(), '', '', '50% 50%')}${en
        ? `<p>Hello ${esc(first)},</p><p>how wonderful that you decided to help our dogs with your own fundraiser <b>${esc(c.title)}</b>!</p>
           <p>From now on you can share your fundraiser with friends, family and colleagues and do something good together. Every donation brings you a bit closer to your goal. As soon as someone supports your fundraiser, we will let you know.</p>
           <p>Thank you for giving our dogs a piece of hope!</p>`
        : `<p>Hallo ${esc(first)},</p><p>wie schön, dass du dich dazu entschieden hast, mit deiner eigenen Spendenaktion <b>${esc(c.title)}</b> unseren Hunden zu helfen!</p>
           <p>Ab sofort kannst du deine Spendenaktion mit Freunden, Familie und Kollegen teilen und gemeinsam mit ihnen etwas Gutes bewirken. Mit jeder Spende kommst du deinem Spendenziel ein Stück näher. Sobald jemand deine Aktion unterstützt, erhältst du eine Benachrichtigung von uns.</p>
           <p>Danke, dass du unseren Hunden ein Stück Hoffnung schenkst!</p>`}
        <p style="text-align:center;">${btn(link, en ? 'Go to your fundraiser' : 'Zu deiner Spendenaktion')}</p>
        <p style="text-align:center;font-size:13px;color:#555555;word-break:break-all;">${esc(link)}</p>
        <p>${en ? 'With love,<br>your team of Ein Herz für Hunde' : 'Alles Liebe,<br>dein Team von Ein Herz für Hunde'}</p>${HOPE(c.lang)}`, c.lang)
    };
  },
  // a donation came in
  campaignDonation(c) {
    const en = c.lang === 'en', first = String(c.organizer_name || '').split(' ')[0];
    const link = campaignLink(c.slug);
    const who = c.donor ? esc(c.donor) : (en ? 'Someone' : 'Jemand');
    const pct = Math.round((Number(c.raised_cents) || 0) * 100 / Math.max(1, Number(c.goal_cents) || 1));
    if (c.occasion === 'gedenken') return {   // 'occasion' comes with SQL 92; without it the normal mail goes out
      subject: en ? `A donation in memory: ${c.title}` : `Eine Spende im Gedenken: ${c.title}`,
      html: wrap(en ? 'A donation in memory' : 'Eine Spende im Gedenken', `${en
        ? `<p>Dear ${esc(first)},</p><p>${who} donated <b>${eur(c.amount_cents, 'en')}</b> for <b>${esc(c.title)}</b>.</p>`
        : `<p>Liebe:r ${esc(first)},</p><p>${who} hat <b>${eur(c.amount_cents, 'de')}</b> für <b>${esc(c.title)}</b> gespendet.</p>`}
        ${c.message ? quote(c.message, c.donor || '') : ''}
        <p>${en ? `So far <b>${eur(c.raised_cents, 'en')}</b> have been donated.` : `Bisher wurden <b>${eur(c.raised_cents, 'de')}</b> gespendet.`}</p>
        <p style="text-align:center;">${btn(link, en ? 'Open the page' : 'Zur Seite')}</p>`, c.lang)
    };
    return {
      subject: en ? `New donation for "${c.title}": ${eur(c.amount_cents, 'en')}` : `Neue Spende für „${c.title}“: ${eur(c.amount_cents, 'de')}`,
      html: wrap(en ? 'A new donation!' : 'Eine neue Spende!', `${hero(WELPE(), '', '', '50% 50%')}${en
        ? `<p>Dear ${esc(first)},</p><p>${who} just gave <b>${eur(c.amount_cents, 'en')}</b> to <b>${esc(c.title)}</b>.</p>`
        : `<p>Liebe:r ${esc(first)},</p><p>${who} hat gerade <b>${eur(c.amount_cents, 'de')}</b> für <b>${esc(c.title)}</b> gespendet.</p>`}
        ${c.message ? quote(c.message, c.donor || '') : ''}
        <p>${en ? `Together: <b>${eur(c.raised_cents, 'en')}</b> of ${eur(c.goal_cents, 'en')} (${pct} %) from ${Number(c.donors) || 0} donations.`
                : `Gemeinsam: <b>${eur(c.raised_cents, 'de')}</b> von ${eur(c.goal_cents, 'de')} (${pct} %) aus ${Number(c.donors) || 0} Spenden.`}</p>
        <p style="text-align:center;">${btn(link, en ? 'See your fundraiser' : 'Zur Spendenaktion')}</p>`, c.lang)
    };
  },

  // Team wrote to a sponsor (SQL 25): the text + a button to answer on the thank-you page
  teamMessage(i, text) {
    const en = i.lang === 'en', first = String(i.donor_name || '').split(' ')[0], dog = i.dog_name || '';
    const body = `${hero(i.dog_photo, '', dog, i.cert_focus)}<p>${en ? 'Dear' : 'Liebe:r'} ${esc(first)},</p>
      <div style="background:${MAIL.paper};border-radius:16px;padding:18px 20px;white-space:pre-line;margin:0 0 16px;">${esc(text)}</div>
      <p>${en ? 'Simply answer here or on your thank-you page:' : 'Antworte einfach hier oder auf deiner Dankeschön-Seite:'}</p>
      <p>${btn(thanksLink(i.token) + '#nachrichten', en ? 'Answer' : 'Antworten')}</p>`;
    return { subject: en ? `News from ${dog} and the team` : `Neues von ${dog} und dem Team`,
      html: wrap(en ? `A message about ${esc(dog)}` : `Eine Nachricht zu ${esc(dog)}`, body, i.lang) };
  },

  // Sponsor answered on the thank-you page (to the team, German)
  sponsorReply(i, text) {
    return { subject: `Antwort von ${i.donor_name}: ${i.dog_name || ''}`,
      html: wrap(`${esc(i.donor_name)} hat geantwortet`, `${hero(i.dog_photo, '', i.dog_name || '', i.cert_focus)}<p>Zu <b>${esc(i.dog_name || '')}</b> (${i.kind === 'sponsor' ? 'Patenschaft' : 'Herzenswunsch'}):</p>
        <div style="background:${MAIL.paper};border-radius:16px;padding:18px 20px;white-space:pre-line;margin:0 0 16px;">${esc(text)}</div>
        <p>Alle Nachrichten: Interner Zugang → Hunde → ${esc(i.dog_name || '')} bearbeiten → Paten.</p>`, 'de') };
  },

  // Jerry’s Promise round mail (SQL 53). Michael's text (14 Dec 2026, CLIENT WORDING, EN = translation). Sent once per round by the
  // team ("Mail jetzt senden" in the portal) when the vet is done and photos + invoice are online, to everyone whose money went
  // into this round (first come, first counted). m = server_kast_round_mail() + the person's lang.
  kastRoundDone(m) {
    const en = m.lang === 'en';
    const no = '#' + String(Number(m.no) || 0).padStart(3, '0');
    const n = (Number(m.dogs) || 0) + (Number(m.cats) || 0) || Number(m.slots) || 10;   // with the vet's free one: 11
    const W = en ? ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
      : ['', 'einem', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf'];
    const many = en ? `${W[n] || n} ${n === 1 ? 'animal' : 'animals'}` : `${W[n] || n} ${n === 1 ? 'Tier' : 'Tieren'}`;
    const para = t => `<p style="text-align:left;margin:0 0 14px;">${t}</p>`;
    const photos = (Array.isArray(m.photos) ? m.photos : []).filter(p => p && /^https:\/\//.test(String(p.photo || ''))).slice(0, 6);
    const cols = photos.length <= 2 ? photos.length : photos.length === 4 ? 2 : 3;
    const cell = p => `<td width="${Math.floor(100 / cols)}%" style="padding:5px;vertical-align:top;text-align:center;">
      <div role="img" aria-label="${esc(p.name || (p.species === 'cat' ? (en ? 'Cat' : 'Katze') : (en ? 'Dog' : 'Hund')))}" style="width:100%;height:0;padding-top:100%;border-radius:16px;background-color:#EEEEEE;background-image:url('${esc(thumbOf(p.photo))}');background-size:cover;background-position:50% 50%;"></div>
      <div style="font-family:${MAIL.font};font-size:13px;line-height:1.3;font-weight:700;color:${MAIL.ink};margin:6px 0 0;">${esc(p.name || (p.species === 'cat' ? (en ? 'Cat' : 'Katze') : (en ? 'Dog' : 'Hund')))}</div></td>`;
    const rows = [];
    for (let k = 0; k < photos.length; k += cols) rows.push(`<tr>${photos.slice(k, k + cols).map(cell).join('')}${'<td></td>'.repeat(cols - photos.slice(k, k + cols).length)}</tr>`);
    const grid = photos.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 16px;">${rows.join('')}</table>` : '';
    const top = en ? [
      `You were part of Promise ${no}.`,
      `Together we made a free neutering possible for ${many}.`,
      'Today we would like to show you the animals you helped with your support.'
    ] : [
      `Du warst Teil von Promise ${no}.`,
      `Gemeinsam haben wir ${many} eine kostenlose Kastration ermöglicht.`,
      'Heute möchten wir dir die Tiere zeigen, denen du mit deiner Unterstützung geholfen hast.'
    ];
    // "Zeig, was du möglich gemacht hast!" (Michael via Yavuz, 22 Dec 2026, CLIENT WORDING, EN = translation)
    const share = `<div style="background-color:#FFF0F3;border-radius:22px;padding:22px 22px 8px;margin:0 0 20px;">
        <div style="font-family:${MAIL.font};font-weight:700;font-size:20px;line-height:1.25;color:${MAIL.ink};margin:0 0 12px;text-align:left;">${en ? 'Show what you made possible! ❤️' : 'Zeig, was du möglich gemacht hast! ❤️'}</div>
        ${(en ? ['With your support you helped to prevent animal suffering. You can be proud of that! Feel free to take a screenshot of this email, share it in your story and tag us.',
          'Maybe you will inspire your friends to join Jerry’s Promise too. Because the more people hear about this project, the more animals we can have neutered together.']
          : ['Du hast mit deiner Unterstützung dazu beigetragen, Tierleid zu verhindern. Darauf darfst du stolz sein! Mach gerne einen Screenshot dieser E-Mail, teile ihn in deiner Story und markiere uns dabei.',
          'Vielleicht inspirierst du damit auch deine Freunde, bei Jerry’s Promise mitzumachen. Denn je mehr Menschen von diesem Projekt erfahren, desto mehr Tiere können wir gemeinsam kastrieren lassen.']).map(para).join('')}${m.token ? `<p style="text-align:center;margin:6px 0 14px;">${btn(thanksLink(m.token), en ? 'See your certificate' : 'Deine Urkunde ansehen')}</p>` : ''}</div>`;   // m.token: SQL 77, each donor's own link
    const page = KAST_PAGE() + '#versprechen-' + (Number(m.no) || 0);
    return {
      subject: en ? 'Look what we achieved together! ❤️' : 'Schau, was wir gemeinsam geschafft haben! ❤️',
      html: wrap('', `${hero(WELPE(), en ? 'Look what we achieved together! ❤️' : 'Schau, was wir gemeinsam geschafft haben! ❤️', '', '50% 50%')}${top.map(para).join('')}${grid}
        ${para(en ? 'On our website you will find their photos, the vet invoices and the complete documentation.' : 'Auf unserer Website findest du ihre Fotos, die Tierarztrechnungen und die vollständige Dokumentation.')}
        <p style="text-align:center;margin:6px 0 20px;">${btn(page, en ? 'Follow what we achieve together' : 'Gemeinsam verfolgen, was wir bewirken')}</p>
        ${share}
        ${para(en ? 'Thank you for not waiting to help until animals are already suffering.' : 'Danke, dass du nicht erst dann hilfst, wenn Tiere bereits leiden.')}
        ${para(en ? 'Michael and Amra Midzan ❤️' : 'Michael und Amra Midzan ❤️')}`, m.lang,
        en ? 'Questions? Simply reply to this email. No more emails about Jerry’s Promise? A short reply is enough.'
          : 'Fragen? Einfach auf diese E-Mail antworten. Du möchtest keine Mails mehr zu Jerry’s Promise? Eine kurze Antwort genügt.')
    };
  },

  // Kastrationsfonds: a round of 800 € is complete (SQL 44). r = kast_sync() result with the money after the round.
  kastFunded(round, r) {
    const pool = eur(Number(r && r.pool_cents) || 0, 'de');
    return { subject: `🎉 Jerry’s Promise: Promise ${round.no} ist voll finanziert (${eur(round.goal_cents, 'de')})`,
      html: wrap(`Promise ${round.no} ist voll finanziert!`, `${hero(WELPE(), '', '', '50% 50%')}
        <p>Im Kastrationstopf sind jetzt <b>${eur(round.goal_cents, 'de')}</b> für die nächsten <b>${Number(round.slots) || 10} Kastrationen</b> zusammen.</p>
        <p><b>Nächste Schritte:</b><br>1. Promise ${round.no} beim Tierarzt beauftragen und in der Bihać-Facebook-Gruppe ankündigen.<br>2. Im Portal: Interner Zugang → Jerry’s Promise → Promise ${round.no} auf „Läuft“ stellen.<br>3. Rechnung und Zahlungsbeleg hochladen (Namen der Besitzer:innen schwärzen), Tiere mit Foto und Chipnummer eintragen.<br>4. Wenn alles drin ist: Runde ${round.no} auf „Abgeschlossen“ stellen und „Mail jetzt senden“ drücken. Dann bekommen alle, die zu dieser Runde beigetragen haben, die Mail „Schau, was wir gemeinsam geschafft haben!“.</p>
        <p>Schon für das nächste Promise im Topf: <b>${pool}</b>.</p>
        <p>${btn(KAST_PAGE(), 'Seite ansehen')}</p>`, 'de') };
  },

  // To the team (always German)
  team(i) {
    const dog = i.dog_name || '?', label = i.label_de || i.gift_key, amount = eur(i.amount_cents, 'de');
    const who = `<p><b>${esc(i.donor_name)}</b> (${esc(i.email)})${i.message ? `<br>Nachricht: „${esc(i.message)}“` : ''}</p>`;
    const feeNote0 = i.fee_cents ? `<p>Hat zusätzlich <b>${eur(i.fee_cents, 'de')}</b> Zahlungsgebühren übernommen.</p>` : '';
    const tax = feeNote0 + (i.receipt ? `<p>Wollte eine Bestätigung auf den Namen <b>${esc([i.tax_first, i.tax_last].filter(Boolean).join(' '))}</b>. Sie ging automatisch mit der Dankes-E-Mail mit.</p>` : '<p>Keine Bestätigung gewünscht.</p>');
    if (i.kind === 'donation') return {
      subject: i.event === 'cancelled' ? `Monatliche Spende beendet: ${i.donor_name}` : i.jerry ? `Neue Spende für Jerry’s Rescue Center: ${amount}` : i.kast ? `Neue Spende für Jerry’s Promise (${{ chip: 'Chip, Impfung & Registrierung', einfangen: 'Einfangen', komplett: 'Das ganze Promise' }[i.fund] || 'Kastrationen'}): ${amount}${i.recurring ? ' im Monat' : ''}` : `Neue Spende über die Website: ${amount}${i.recurring ? ' im Monat' : ''} (${label})`,
      html: wrap(i.event === 'cancelled' ? 'Eine monatliche Spende wurde beendet' : i.jerry ? 'Neue Spende für Jerry’s Rescue Center' : 'Neue Spende über die Website', `${hero(i.jerry ? JERRY() : WELPE(), '', '', '50% 50%')}${who}<p>${esc(label)}: <b>${amount}${i.recurring ? ' im Monat' : ''}</b> per Stripe${i.event === 'cancelled' ? `, beendet nach ${Number(i.months_paid) || 0} bezahlten Monat(en)` : ''}.</p>${i.kast && i.fund === 'komplett' && i.event !== 'cancelled' ? `<p>Aufgeteilt: <b>${kastSplit(i.amount_cents)}</b>${i.recurring ? ' (jeden Monat)' : ''}.</p>` : ''}${i.event === 'cancelled' ? '' : tax}
        <p>Alles im Überblick: Interner Zugang → Spenden &amp; Wünsche.</p>`, 'de')
    };
    if (i.event === 'cancelled') return {
      subject: `Patenschaft beendet: ${dog} / ${i.donor_name}`,
      html: wrap('Eine Patenschaft wurde beendet', `${hero(i.jerry ? JERRY() : i.dog_photo, '', i.dog_name || '', i.cert_focus)}${who}<p>${esc(label)} für <b>${esc(dog)}</b> (${amount} im Monat) wurde in Stripe beendet, nach ${Number(i.months_paid) || 0} bezahlten Monat(en).</p>`, 'de')
    };
    if (i.kind === 'sponsor') return {
      subject: `${i.double ? 'Doppelt: ' : ''}Neue Patenschaft: ${dog} (${label}, ${amount} im Monat)`,
      html: wrap(`Tolle Nachricht! ${esc(dog)} hat eine neue Patenschaft!`, `${hero(i.jerry ? JERRY() : i.dog_photo, '', i.dog_name || '', i.cert_focus)}${who}<p>${esc(label)}: <b>${amount} im Monat</b> per Stripe.${i.linked_account ? ' Die Person hat ein Konto, der Hund steht jetzt unter „Mein Patenhund“.' : ''}</p>${i.double ? `<p style="background:#FBE9EC;padding:14px 16px;border-radius:14px;"><b>Achtung, doppelt:</b> Diese Patenschaft für ${esc(dog)} wurde fast gleichzeitig von zwei Personen abgeschlossen. Beide sind bezahlt. Bitte eine davon einem anderen Hund zuordnen: Hund bearbeiten → Paten → „Anderem Hund zuordnen“.</p>` : ''}${tax}
        <p>Alles im Überblick: Interner Zugang → Spenden &amp; Wünsche.</p>`, 'de')
    };
    if (i.status === 'fallback') return {
      subject: `Spende für ${dog}: Wunsch war schon erfüllt (${amount})`,
      html: wrap('Spende für einen schon erfüllten Wunsch', `${hero(i.jerry ? JERRY() : i.dog_photo, '', i.dog_name || '', i.cert_focus)}${who}<p>${amount} für „${esc(label)}“ (${esc(dog)}). Der Wunsch war kurz vorher schon bezahlt. Die Person wurde gefragt, ob das Geld für den nächsten offenen Wunsch verwendet werden darf. Möchte sie das nicht, bitte erstatten (Stripe → Zahlung → Erstatten).</p>${tax}`, 'de')
    };
    return {
      subject: `Tolle Nachricht! ${dog} hat eine Spende für „${label}“ bekommen!`,
      html: wrap(`${esc(i.emoji || '')} ${esc(dog)} bekommt „${esc(label)}“!`, `${hero(i.jerry ? JERRY() : i.dog_photo, '', i.dog_name || '', i.cert_focus)}${who}<p>Betrag: <b>${amount}</b> per Stripe.</p>${tax}
        <p><b>Nächster Schritt:</b> Bitte für ${esc(dog)} besorgen und ein Foto machen. Dann im Portal: Interner Zugang → Spenden &amp; Wünsche → „Foto hochladen“.</p>`, 'de')
    };
  },

  // The real photo, once the team uploaded it
  photo({ dog_name, label_de, label_en, photo, note }, donor) {
    const en = donor.lang === 'en', label = en ? label_en : label_de, first = String(donor.name || '').split(' ')[0];
    return {
      subject: en ? (dog_name ? `Look! ${dog_name} got the gift you gave` : 'Look! Your gift has arrived') : (dog_name ? `Schau mal: ${dog_name} hat dein Geschenk bekommen!` : 'Schau mal: Dein Geschenk ist angekommen!'),
      html: wrap('', `<div style="text-align:center;margin:0 0 18px;"><img src="${esc(photo)}" alt="${esc(dog_name || label)}" width="560" style="width:100%;max-width:560px;border-radius:140px 140px 10px 10px;display:block;"></div>
        <p>${en ? `Dear ${esc(first)},` : `Liebe:r ${esc(first)},`}</p>
        <p>${en ? `here it is: <b>${esc(label)}</b>${dog_name ? ` for ${esc(dog_name)}` : ''}, made possible by you.` : `hier ist es: <b>${esc(label)}</b>${dog_name ? ` für ${esc(dog_name)}` : ''}, möglich gemacht von dir.`}</p>
        ${note ? `<p style="white-space:pre-line;font-style:italic;">${esc(note)}</p>` : ''}
        <p>${en ? 'Thank you from all of us in Bihać / Bosnia!' : 'Danke von uns allen aus Bihać / Bosnien!'}</p>
        <p>${btn(thanksLink(donor.token), en ? 'Open your thank-you page' : 'Zu deiner Dankeschön-Seite')}</p>`, donor.lang)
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
export async function stripe(path, params, idempotencyKey, method = 'POST') {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) { const e = new Error('STRIPE_SECRET_KEY missing'); e.status = 503; throw e; }
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const r = await fetch('https://api.stripe.com/v1/' + path, { method, headers, body: method === 'DELETE' || method === 'GET' ? undefined : formEncode(params || {}) });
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
