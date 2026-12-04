// Emails and Stripe helpers for api/pay.js (Patenschaft + gift wishes, SQL 21).
// Files starting with "_" are not public endpoints on Vercel.
import crypto from 'node:crypto';
import { PORTAL_PAGE, thumbOf } from './_lib.js';
import { mailShell, mailBtn, mailLink, MAIL } from './_mail.js';

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const brand = { ink: MAIL.ink, clay: MAIL.red, paper: MAIL.paper, soft: MAIL.soft };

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

const btn = (href, text) => mailBtn(href, text);
const ghost = (href, text) => mailLink(href, text);
const archImg = (src, alt, w = 260) => src
  ? `<div style="text-align:center;margin:6px 0 18px;"><img src="${esc(src)}" alt="${esc(alt)}" width="${w}" style="width:${w}px;max-width:80%;border-radius:22px;border:3px solid ${brand.ink};display:inline-block;"></div>` : '';
// Urkunde look: title, the dog's Urkunde photo with the same crop + zoom as the certificate (cert_focus "x% y% [zoom]"), red dog name
const certCrop = v => {
  const m = /^(\d{1,3}% \d{1,3}%)(?: ([1-3](?:\.\d{1,2})?))?$/.exec(String(v || ''));
  return { pos: m ? m[1] : '50% 33%', zoom: Math.min(3, Math.max(1, m && m[2] ? parseFloat(m[2]) : 1)) };
};
const hero = (src, title, who, focus) => { const c = certCrop(focus); return `<div style="text-align:center;margin:0 0 18px;">
  <div style="font-family:${MAIL.font};font-weight:700;font-size:30px;letter-spacing:-.02em;color:${MAIL.ink};margin:0 0 16px;">${esc(title)}</div>
  ${src ? `<div role="img" aria-label="${esc(who)}" style="width:100%;height:0;padding-top:48.8%;border-radius:22px;background-color:#EEE;background-image:url('${esc(src)}');background-size:${c.zoom > 1 ? `${Math.round(c.zoom * 100)}% auto` : 'cover'};background-position:${c.pos};background-repeat:no-repeat;box-shadow:0 8px 24px rgba(0,0,0,.16);"></div>` : ''}
  <div style="font-family:${MAIL.font};font-weight:700;font-size:22px;color:${MAIL.red};margin:12px 0 0;">${esc(who)}</div></div>`; };
const quote = (text, who) => `<p style="font-family:${MAIL.font};font-weight:700;font-size:24px;letter-spacing:-.02em;line-height:1.3;color:${brand.ink};text-align:center;margin:0 0 6px;">„${esc(text)}“</p>
  <p style="text-align:center;color:${brand.clay};font-weight:bold;margin:0 0 20px;">${esc(who)}</p>`;

// Same frame as every email (_mail.js); the footer talks about donations
const wrap = (title, body, lang) => mailShell({ title, body, note: lang === 'en'
  ? 'Questions? Simply reply to this email.'
  : 'Fragen? Einfach auf diese E-Mail antworten.' });

// Confirmation of receipt (only if the donor asked). The Verein is not on the Austrian BMF list
// (Michael, 24 Nov 2026) and most donors live in Germany: we never promise a tax deduction, the donor's tax office decides.
function receiptBlock(i) {
  if (!i.receipt) return '';
  const en = i.lang === 'en';
  const row = (a, b) => `<tr><td style="padding:3px 12px 3px 0;color:#555555;vertical-align:top;">${a}</td><td style="padding:3px 0;color:${brand.ink};"><b>${esc(b)}</b></td></tr>`;
  const note = L(i, 'receipt_note', i.lang);
  return `<div style="margin:24px 0 0;padding:16px 18px;background:#F2F2F2;border:0;border-radius:16px;font-family:${MAIL.font};font-size:13px;">
    <div style="font-weight:bold;color:${brand.ink};font-size:14px;margin-bottom:8px;">${en ? 'Confirmation of your donation' : 'Bestätigung über den Erhalt Ihrer Spende'}</div>
    <table style="border-collapse:collapse;">
      ${row(en ? 'Received by' : 'Empfänger', 'Ein Herz für Hunde, Muttendorf 18d, 8143 Dobl-Zwaring, ZVR 1111221788')}
      ${row(en ? 'Donor' : 'Spender:in', [i.tax_first, i.tax_last].filter(Boolean).join(' '))}
      ${row(en ? 'Amount' : 'Betrag', eur(i.amount_cents, i.lang) + (i.recurring ? (en ? ' (first monthly payment)' : ' (erste Monatszahlung)') : ''))}
      ${row(en ? 'Date' : 'Datum', fmtDay(i.paid_at, i.lang))}
      ${row(en ? 'Purpose' : 'Zweck', i.dog_name ? `${L(i, 'label', i.lang)}: ${i.dog_name}` : L(i, 'label', i.lang))}
    </table>
    <p style="margin:10px 0 0;color:#555555;">${en
      ? 'Ein Herz für Hunde is not on the list of donation-privileged organisations of the Austrian Ministry of Finance. Whether your donation is taken into account for tax is decided by your tax office.'
      : 'Ein Herz für Hunde ist nicht in der Liste der spendenbegünstigten Einrichtungen des österreichischen Finanzministeriums. Ob Ihre Spende steuerlich berücksichtigt wird, entscheidet Ihr Finanzamt.'}</p>
    ${note ? `<p style="margin:10px 0 0;color:#555555;white-space:pre-line;">${esc(note)}</p>` : ''}
  </div>`;
}

export const givingTemplates = {
  // To the donor right after the payment
  donorThanks(i, origin) {
    const en = i.lang === 'en', dog = i.dog_name || '', label = L(i, 'label', i.lang), amount = eur(i.amount_cents, i.lang);
    const first = String(i.donor_name || '').split(' ')[0];
    const photo = archImg(thumbOf(i.dog_photo), dog);
    let text;
    if (i.kind === 'sponsor' && i.manual) {
      text = en
        ? `<p>Dear ${esc(first)},</p><p>thank you for being ${esc(dog)}'s sponsor! We now keep your <b>${esc(label)}</b> in our new online system too.</p>
           <p>Your sponsorship certificate is ready on your thank-you page, and there you can also write to us at any time.</p>`
        : `<p>Liebe:r ${esc(first)},</p><p>danke, dass Sie Pate oder Patin von ${esc(dog)} sind! Ihre <b>${esc(label)}</b> führen wir jetzt auch in unserem neuen Online-System.</p>
           <p>Ihre Paten-Urkunde wartet auf Ihrer Dankeschön-Seite. Dort können Sie uns auch jederzeit schreiben.</p>`;
    } else if (i.kind === 'sponsor') {
      text = en ? `<p style="text-align:center;">Dear ${esc(first)}, your sponsorship for ${esc(dog)} is active. Your certificate is ready!</p>`
        : `<p style="text-align:center;">Liebe:r ${esc(first)}, Ihre Patenschaft für ${esc(dog)} ist aktiv. Ihre Urkunde ist fertig!</p>`;
    } else if (i.kind === 'donation') {
      text = en
        ? `<p style="text-align:center;">Dear ${esc(first)}, your ${i.recurring ? 'monthly ' : ''}donation of ${amount} (${esc(label)}) has arrived. It goes straight to our dogs in Bihać.</p>`
        : `<p style="text-align:center;">Liebe:r ${esc(first)}, Ihre ${i.recurring ? 'monatliche ' : ''}Spende von ${amount} (${esc(label)}) ist angekommen. Sie kommt direkt bei unseren Hunden in Bihać an.</p>`;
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
      + (i.kind === 'sponsor' && i.recurring && !i.manual ? ghost(manageLink(origin, i.token), en ? 'Manage sponsorship' : 'Patenschaft verwalten') : '')
      + (i.kind === 'donation' && i.recurring ? ghost(manageLink(origin, i.token), en ? 'Manage monthly donation' : 'Monatliche Spende verwalten') : '');
    if (i.kind === 'donation') return {
      subject: en ? 'Thank you for your donation!' : 'Danke für Ihre Spende!',
      html: wrap('', `<div style="text-align:center;font-family:${MAIL.font};font-weight:700;font-size:30px;letter-spacing:-.02em;color:${MAIL.ink};margin:0 0 16px;">${en ? 'Thank you!' : 'Danke!'}</div>${text}<p style="text-align:center;">${buttons}</p>
        ${receiptBlock(i)}`, i.lang)
    };
    return {
      subject: i.kind === 'sponsor'
        ? (en ? `${dog} says thank you for your sponsorship!` : `${dog} sagt Danke für Ihre Patenschaft!`)
        : (en ? `${dog} says thank you!` : `${dog} sagt Danke!`),
      html: wrap('', `${i.status === 'fallback' ? photo : hero(i.dog_photo, i.kind === 'sponsor' ? (en ? 'Thank you!' : 'Danke!') : L(i, 'thanks', i.lang), dog, i.cert_focus)}${text}<p style="text-align:center;">${buttons}</p>
        ${receiptBlock(i)}`, i.lang)
    };
  },

  // To the donor when a monthly Patenschaft / monthly donation ends in Stripe (3 Dec 2026)
  donorGoodbye(i) {
    const en = i.lang === 'en', dog = i.dog_name || '', first = String(i.donor_name || '').split(' ')[0];
    const n = Number(i.months_paid) || 0;
    if (i.kind === 'sponsor') {
      const tier = { pate_klein: 'klein', pate_gross: 'gross', futterpate: 'futter' }[i.gift_key] || 'klein';
      const again = `${PORTAL_URL()}?hund=${encodeURIComponent(i.dog_id || '')}&pate=${tier}`;
      const months = n > 1 ? (en ? ` For ${n} months you were there for ${esc(dog)}.` : ` ${n} Monate lang waren Sie für ${esc(dog)} da.`) : '';
      const text = en
        ? `<p style="text-align:center;">Dear ${esc(first)}, your sponsorship for ${esc(dog)} has now ended.${months} Thank you from the bottom of our hearts for every month you stood by ${esc(dog)}'s side.</p>
           <p style="text-align:center;">If this was a mistake, or you would like to come back one day, you are always welcome. And if you want to tell us something, simply reply to this email.</p>`
        : `<p style="text-align:center;">Liebe:r ${esc(first)}, Ihre Patenschaft für ${esc(dog)} ist jetzt beendet.${months} Von Herzen danke für jeden Monat, in dem Sie an ${esc(dog)}s Seite waren.</p>
           <p style="text-align:center;">Falls das ein Versehen war oder Sie irgendwann wiederkommen möchten: Sie sind jederzeit willkommen. Und wenn Sie uns etwas sagen möchten, antworten Sie einfach auf diese E-Mail.</p>`;
      return {
        subject: en ? `${dog} says thank you for your time as a sponsor` : `${dog} sagt Danke für Ihre Zeit als Pate`,
        html: wrap('', `${hero(i.dog_photo, en ? 'Thank you for everything!' : 'Danke für alles!', dog, i.cert_focus)}${text}
          <p style="text-align:center;">${btn(again, en ? `Sponsor ${dog} again` : `Wieder Pate von ${dog} werden`)}${ghost(thanksLink(i.token), en ? 'Your thank-you page' : 'Ihre Dankeschön-Seite')}</p>`, i.lang)
      };
    }
    const site = process.env.SITE_URL || 'https://website-yavuz16.vercel.app';
    const text = en
      ? `<p style="text-align:center;">Dear ${esc(first)}, your monthly donation has now ended.${n > 1 ? ` For ${n} months you helped our dogs in Bihać.` : ''} Thank you so much for that!</p>
         <p style="text-align:center;">You are always welcome back. And if you want to tell us something, simply reply to this email.</p>`
      : `<p style="text-align:center;">Liebe:r ${esc(first)}, Ihre monatliche Spende ist jetzt beendet.${n > 1 ? ` ${n} Monate lang haben Sie unseren Hunden in Bihać geholfen.` : ''} Dafür sagen wir von Herzen Danke!</p>
         <p style="text-align:center;">Sie sind jederzeit wieder willkommen. Und wenn Sie uns etwas sagen möchten, antworten Sie einfach auf diese E-Mail.</p>`;
    return {
      subject: en ? 'Thank you for your monthly donation' : 'Danke für Ihre monatliche Spende',
      html: wrap('', `<div style="text-align:center;font-family:${MAIL.font};font-weight:700;font-size:30px;letter-spacing:-.02em;color:${MAIL.ink};margin:0 0 16px;">${en ? 'Thank you for everything!' : 'Danke für alles!'}</div>${text}
        <p style="text-align:center;">${btn(site + '/spenden/#formular', en ? 'Donate again' : 'Wieder spenden')}</p>`, i.lang)
    };
  },

  // ---------- Spendenaktionen (SQL 29) ----------
  // organizer started a campaign: we check it first
  campaignReceived(c) {
    const en = c.lang === 'en', first = String(c.organizer_name || '').split(' ')[0];
    return {
      subject: en ? `Your fundraiser "${c.title}" has arrived` : `Ihre Spendenaktion „${c.title}“ ist angekommen`,
      html: wrap(en ? 'Thank you for your fundraiser!' : 'Danke für Ihre Spendenaktion!', en
        ? `<p>Dear ${esc(first)},</p><p>thank you so much for starting <b>${esc(c.title)}</b> for our dogs in Bihać! We will have a short look and switch it on, usually within a day. Then you get your own link to share.</p>`
        : `<p>Liebe:r ${esc(first)},</p><p>vielen Dank, dass Sie <b>${esc(c.title)}</b> für unsere Hunde in Bihać starten! Wir schauen kurz drüber und schalten die Aktion frei, meistens innerhalb eines Tages. Dann bekommen Sie Ihren eigenen Link zum Teilen.</p>`, c.lang)
    };
  },
  campaignTeam(c) {
    return {
      subject: `Neue Spendenaktion zum Freigeben: ${c.title}`,
      html: wrap('Neue Spendenaktion', `<p><b>${esc(c.organizer_name)}</b> (${esc(c.organizer_email)}) möchte eine Spendenaktion starten:</p>
        <p><b>${esc(c.title)}</b><br>Ziel: ${eur(c.goal_cents, 'de')}${c.ends_on ? `<br>Bis: ${fmtDay(c.ends_on, 'de')}` : ''}</p>
        ${c.story ? `<p style="white-space:pre-line;">${esc(c.story)}</p>` : ''}
        <p>Freigeben oder ablehnen: Interner Zugang → Spenden &amp; Wünsche → Spendenaktionen.</p>`, 'de')
    };
  },
  // approved: the share link
  campaignLive(c) {
    const en = c.lang === 'en', first = String(c.organizer_name || '').split(' ')[0];
    const link = `${PORTAL_URL()}?aktion=${encodeURIComponent(c.slug)}`;
    return {
      subject: en ? `Your fundraiser is live: ${c.title}` : `Ihre Spendenaktion ist online: ${c.title}`,
      html: wrap(en ? 'Your fundraiser is live!' : 'Ihre Spendenaktion ist online!', `${en
        ? `<p>Dear ${esc(first)},</p><p><b>${esc(c.title)}</b> is now online. Share this link with your friends, family or colleagues. The bar fills with every donation, and we send you a short note each time.</p>`
        : `<p>Liebe:r ${esc(first)},</p><p><b>${esc(c.title)}</b> ist jetzt online. Teilen Sie diesen Link mit Freunden, Familie oder Kollegen. Der Balken füllt sich mit jeder Spende, und wir schicken Ihnen jedes Mal eine kurze Nachricht.</p>`}
        <p style="text-align:center;">${btn(link, en ? 'Open your fundraiser' : 'Zur Spendenaktion')}</p>
        <p style="text-align:center;font-size:13px;color:#555555;word-break:break-all;">${esc(link)}</p>`, c.lang)
    };
  },
  // a donation came in
  campaignDonation(c) {
    const en = c.lang === 'en', first = String(c.organizer_name || '').split(' ')[0];
    const link = `${PORTAL_URL()}?aktion=${encodeURIComponent(c.slug)}`;
    const who = c.donor ? esc(c.donor) : (en ? 'Someone' : 'Jemand');
    const pct = Math.round((Number(c.raised_cents) || 0) * 100 / Math.max(1, Number(c.goal_cents) || 1));
    return {
      subject: en ? `New donation for "${c.title}": ${eur(c.amount_cents, 'en')}` : `Neue Spende für „${c.title}“: ${eur(c.amount_cents, 'de')}`,
      html: wrap(en ? 'A new donation!' : 'Eine neue Spende!', `${en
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
    const body = `<p>${en ? 'Dear' : 'Liebe:r'} ${esc(first)},</p>
      <div style="background:${MAIL.paper};border-radius:16px;padding:18px 20px;white-space:pre-line;margin:0 0 16px;">${esc(text)}</div>
      <p>${en ? 'Simply answer here or on your thank-you page:' : 'Antworten Sie einfach hier oder auf Ihrer Dankeschön-Seite:'}</p>
      <p>${btn(thanksLink(i.token) + '#nachrichten', en ? 'Answer' : 'Antworten')}</p>`;
    return { subject: en ? `News from ${dog} and the team` : `Neues von ${dog} und dem Team`,
      html: wrap(en ? `A message about ${esc(dog)}` : `Eine Nachricht zu ${esc(dog)}`, body, i.lang) };
  },

  // Sponsor answered on the thank-you page (to the team, German)
  sponsorReply(i, text) {
    return { subject: `Antwort von ${i.donor_name}: ${i.dog_name || ''}`,
      html: wrap(`${esc(i.donor_name)} hat geantwortet`, `<p>Zu <b>${esc(i.dog_name || '')}</b> (${i.kind === 'sponsor' ? 'Patenschaft' : 'Herzenswunsch'}):</p>
        <div style="background:${MAIL.paper};border-radius:16px;padding:18px 20px;white-space:pre-line;margin:0 0 16px;">${esc(text)}</div>
        <p>Alle Nachrichten: Interner Zugang → Hunde → ${esc(i.dog_name || '')} bearbeiten → Paten.</p>`, 'de') };
  },

  // To the team (always German)
  team(i) {
    const dog = i.dog_name || '?', label = i.label_de || i.gift_key, amount = eur(i.amount_cents, 'de');
    const who = `<p><b>${esc(i.donor_name)}</b> (${esc(i.email)})${i.message ? `<br>Nachricht: „${esc(i.message)}“` : ''}</p>`;
    const tax = i.receipt ? `<p>Wollte eine Bestätigung auf den Namen <b>${esc([i.tax_first, i.tax_last].filter(Boolean).join(' '))}</b>. Sie ging automatisch mit der Dankes-E-Mail mit.</p>` : '<p>Keine Bestätigung gewünscht.</p>';
    if (i.kind === 'donation') return {
      subject: i.event === 'cancelled' ? `Monatliche Spende beendet: ${i.donor_name}` : `Neue Spende über die Website: ${amount}${i.recurring ? ' im Monat' : ''} (${label})`,
      html: wrap(i.event === 'cancelled' ? 'Eine monatliche Spende wurde beendet' : 'Neue Spende über die Website', `${who}<p>${esc(label)}: <b>${amount}${i.recurring ? ' im Monat' : ''}</b> per Stripe${i.event === 'cancelled' ? `, beendet nach ${Number(i.months_paid) || 0} bezahlten Monat(en)` : ''}.</p>${i.event === 'cancelled' ? '' : tax}
        <p>Alles im Überblick: Interner Zugang → Spenden &amp; Wünsche.</p>`, 'de')
    };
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
