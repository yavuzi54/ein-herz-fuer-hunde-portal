import crypto from 'node:crypto';
import { rpc, sendEmail as sendMail, cors, page, isEmail, lang2, API_ORIGIN, withCertPhoto, brake, hasLink } from './_lib.js';
import { givingTemplates, stripe, verifyStripeSignature, TEAM_EMAIL, PORTAL_URL, SPENDEN_URL, campaignLink, thanksLink, JERRY_SLUG, KAST_FUND, KAST_FUNDS, KAST_POOL_FUNDS } from './_giving.js';
// All money emails go out from spende@ and replies come back to spende@ (GIVING_FROM overrides the sender)
// Voluntary "I cover the fees" (Michael, 6 Dec 2026): Stripe EEA card price 1,5 % + 0,25 €, rounded up so the Verein keeps the full donation.
// Charged as an extra line item; webhook subtracts it again (metadata fee_cents) so the donation row keeps its own amount.
export const feeFor = cents => Math.max(0, Math.ceil((cents + 25) / (1 - 0.015)) - cents);
function feeItem(b, p, en) {
  if (!b.cover_fee || !(p.amount_cents > 0)) return null;
  const fee = feeFor(p.amount_cents);
  return { fee, item: { quantity: 1, price_data: { currency: 'eur', unit_amount: fee,
    product_data: { name: en ? 'Payment fees (covered voluntarily)' : 'Zahlungsgebühren (freiwillig übernommen)' },
    recurring: p.recurring ? { interval: 'month' } : undefined } } };
}
const sendEmail = (to, m) => sendMail(to, { from: process.env.GIVING_FROM || 'Ein Herz für Hunde <spende@einherzfuerhunde.com>', ...m, replyTo: m.replyTo || TEAM_EMAIL() });

// Patenschaft + gift wishes with Stripe (SQL 21). ONE function for everything, because the Vercel Hobby
// plan allows 12 functions per deployment.
//   POST ?action=checkout   JSON from the portal           -> { url } of the Stripe Checkout page
//   POST ?action=donate     JSON from the website (SQL 28) -> { url }: general donation, no dog (any amount once/monthly, Kastration, Impfung)
//   POST ?action=webhook    from Stripe (signed)           -> records the payment, emails donor + team
//   GET  ?action=manage&t=  link in the Paten email        -> Stripe customer portal (change card / end); &end=1 -> its cancel page (SQL 90)
//   POST ?action=manage-link  email from the website (SQL 90) -> mails the manage link(s) to that address, the answer never says if it is known
//   POST ?action=wish-done  admin: real photo uploaded     -> emails the photo to the donors
//   POST ?action=message    admin writes to a sponsor (SQL 25) -> stored + emailed (link to answer on the thank-you page)
//   POST ?action=reply      sponsor answers on the thank-you page -> stored + team email
//   POST ?action=welcome    admin added a sponsor by hand -> thank-you email with the Urkunde link
//   POST ?action=campaign   someone starts a Spendenaktion (SQL 29) -> stored as pending, emails organizer + team
//   POST ?action=campaign-preview  admin sees the "is online" email as the organizer will get it (SQL 31)
//   POST ?action=campaign-save  admin approves/ends/edits a Spendenaktion -> on approval the organizer gets the link
//   POST ?action=move-sponsor   admin moves a running Patenschaft to another dog (SQL 61) -> Stripe subscription renamed
//   POST ?action=end-sponsor    admin ends a real online Patenschaft (SQL 61) -> subscription cancelled in Stripe, goodbye mail
//   "Jerry hilft!" (SQL 44): ?action=donate with fund 'kastration' -> one-off or monthly into the shared Kastrationsfonds;
//   since SQL 56 also 'komplett' (Das ganze Promise, 160 € since SQL 76, split 80 : 40 : 40 in the database);
//   since SQL 55 also fund 'chip' (Chip, Impfung & Registrierung) or 'einfangen' (Einfangen mit Sedierung): own money, no rounds;
//   the webhook moves full 800 € rounds on (kast_sync) and emails the team for every round that is fully funded.
// Env (Vercel only, never in the repo): STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET.
// Optional: GIVING_TEAM_EMAIL (default spende@einherzfuerhunde.com), PORTAL_PAGE_URL.

// Stripe signs the exact bytes it sent, so the body must not be parsed before we check it.
export const config = { api: { bodyParser: false } };

async function rawBody(req) {
  if (typeof req.rawBody === 'string' || Buffer.isBuffer(req.rawBody)) return String(req.rawBody);
  const chunks = [];
  for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
  return Buffer.concat(chunks).toString('utf8');
}
const parseJson = s => { try { return s ? JSON.parse(s) : {}; } catch (_) { return {}; } };
const slugOk = s => (/^[a-z0-9-]{1,80}$/.test(String(s || '')) ? s : '');
// Per visitor (SQL 69): before, the only brake was global (60 open checkouts in 10 minutes), so one script could stop
// every donor. Now one visitor may start 12 checkouts in 10 minutes and 3 Spendenaktionen an hour (security review 20 Dec 2026).
const PAY_BRAKE = [12, 600], CAMPAIGN_BRAKE = [3, 3600], LINK_BRAKE = [5, 3600], LINK_MAILS = [3, 86400];
// a database function that does not exist yet (API uploaded before its SQL file)
const missingFn = e => /could not find the function|PGRST202/i.test(String(e && e.message));
const busy = res => res.status(429).json({ error: 'busy', code: 'busy' });

export default async function handler(req, res) {
  const q = req.query || {};
  const action = String(q.action || '');
  try {
    if (action === 'webhook') return await webhook(req, res);
    if (action === 'manage') return await manage(req, res, q);
    if (cors(req, res)) return;
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const body = parseJson(await rawBody(req));
    if (action === 'checkout') return await checkout(req, res, body);
    if (action === 'donate') return await donate(req, res, body);
    if (action === 'manage-link') return await manageLinkMail(req, res, body);
    if (action === 'wish-done') return await wishDone(req, res, body);
    if (action === 'message') return await teamMessage(req, res, body);
    if (action === 'reply') return await sponsorReply(req, res, body);
    if (action === 'welcome') return await manualWelcome(req, res, body);
    if (action === 'campaign') return await campaignNew(req, res, body);
    if (action === 'campaign-save') return await campaignSave(req, res, body);
    if (action === 'campaign-preview') return await campaignPreview(req, res, body);
    if (action === 'move-sponsor') return await moveSponsor(req, res, body);
    if (action === 'end-sponsor') return await endSponsor(req, res, body);
    return res.status(404).json({ error: 'unknown action' });
  } catch (e) {
    console.error('pay', action, e.message);
    return res.status(e.status || 500).json({ error: e.status === 503 ? 'not_configured' : 'server' });
  }
}

// ---------- 1. Checkout ----------
async function checkout(req, res, b) {
  // no hidden-field check on payments (25 Dec 2026): browser autofill / password managers filled it and real donors were sent back
  // without a word. Payments are guarded by the brake below and the limits in SQL.
  const name = String(b.name || '').trim().slice(0, 120), email = String(b.email || '').trim().toLowerCase();
  if (name.length < 2 || !isEmail(email) || !b.consent) return res.status(400).json({ error: 'missing', code: 'missing' });
  if (!process.env.STRIPE_SECRET_KEY) return res.status(503).json({ error: 'not_configured', code: 'not_configured' });
  if (!(await brake(req, 'pay', ...PAY_BRAKE))) return busy(res);
  const lang = lang2(b.lang);
  let p;
  try {
    p = await rpc('server_giving_prepare', { p_row: {
      kind: b.kind, dog_id: b.dog_id, wish_id: b.wish_id || null, gift_key: b.gift_key || null, name, email, lang,
      message: String(b.message || '').slice(0, 1000), receipt: !!b.receipt,
      tax_first: b.tax_first || '', tax_last: b.tax_last || '' } });
  } catch (e) {
    const m = e.message || '';
    const code = /erfüllt/.test(m) ? 'funded' : /später/.test(m) ? 'busy' : /Spendenbestätigung/.test(m) ? 'tax' : /Hund nicht/.test(m) ? 'dog' : 'invalid';
    return res.status(code === 'busy' ? 429 : 400).json({ error: code, code });
  }
  if (b.public_name) { try { await rpc('server_giving_set_public', { p_id: p.id, p_public: true }); } catch (e) { console.error('set_public', e.message); } }
  const en = p.lang === 'en';
  const label = en ? p.label_en : p.label_de;
  const product = { name: p.recurring ? `${label}: ${p.dog_name}` : (en ? `${label} for ${p.dog_name}` : `${label} für ${p.dog_name}`) };
  if (/^https:\/\//.test(p.dog_photo || '')) product.images = { 0: String(p.dog_photo).replace(/\.jpg$/, /\/opt\//.test(p.dog_photo) ? '-t.jpg' : '.jpg') };
  const slug = slugOk(b.slug);
  const params = {
    mode: p.recurring ? 'subscription' : 'payment',
    locale: en ? 'en' : 'de',
    customer_email: p.email,
    client_reference_id: p.id,
    metadata: { donation_id: p.id },
    line_items: { 0: { quantity: 1, price_data: { currency: 'eur', unit_amount: p.amount_cents, product_data: product,
      recurring: p.recurring ? { interval: 'month' } : undefined } } },
    success_url: thanksLink(p.token),
    cancel_url: PORTAL_URL() + (slug ? `?hundeprofil=${slug}` : '?view=hunde')
  };
  const fi = feeItem(b, p, en);
  if (fi) { params.line_items[1] = fi.item; params.metadata.fee_cents = String(fi.fee); }
  if (p.recurring) params.subscription_data = { metadata: { donation_id: p.id, ...(fi ? { fee_cents: String(fi.fee) } : {}) }, description: product.name };
  else { params.submit_type = 'donate'; params.payment_intent_data = { metadata: { donation_id: p.id }, description: product.name }; }
  params.metadata.what = product.name.slice(0, 200); params.metadata.recurring = p.recurring ? '1' : '0';   // for the SEPA 'on its way' / 'failed' emails
  const s = await stripe('checkout/sessions', params, 'ehfh-' + p.id);
  await rpc('server_giving_set_session', { p_id: p.id, p_session: s.id });
  return res.status(200).json({ ok: true, url: s.url });
}

// ---------- 1b. General donation from the website (no dog) ----------
// exact hosts only: a name like website-xy-yavuz16.vercel.app could be registered by somebody else
const SITE_BACK = /^https:\/\/((www\.)?einherzfuerhunde\.com|website-yavuz16\.vercel\.app)\/[a-z0-9\-\/]*$/;
async function donate(req, res, b) {
  // no hidden-field check on payments (25 Dec 2026): browser autofill / password managers filled it and real donors were sent back
  // without a word. Payments are guarded by the brake below and the limits in SQL.
  const name = String(b.name || '').trim().slice(0, 120), email = String(b.email || '').trim().toLowerCase();
  if (name.length < 2 || !isEmail(email) || !b.consent) return res.status(400).json({ error: 'missing', code: 'missing' });
  if (!process.env.STRIPE_SECRET_KEY) return res.status(503).json({ error: 'not_configured', code: 'not_configured' });
  if (!(await brake(req, 'pay', ...PAY_BRAKE))) return busy(res);
  const lang = lang2(b.lang);
  let p;
  try {
    p = await rpc('server_donation_prepare', { p_row: {
      gift_key: String(b.gift_key || 'spende'), amount_cents: String(Math.round(Number(b.amount_cents) || 0)), recurring: !!b.recurring,
      name, email, lang, message: String(b.message || '').slice(0, 1000), receipt: !!b.receipt,
      tax_first: b.tax_first || '', tax_last: b.tax_last || '' } });
  } catch (e) {
    const m = e.message || '';
    const code = /Betrag/.test(m) ? 'amount' : /später/.test(m) ? 'busy' : /Spendenbestätigung/.test(m) ? 'tax' : 'invalid';
    return res.status(code === 'busy' ? 429 : 400).json({ error: code, code });
  }
  // a donation for a Spendenaktion (SQL 29): one-off only, linked before Stripe so the bar counts it once paid
  let camp = null, fund = null;
  const campSlug = slugOk(b.campaign);
  if (KAST_FUNDS.includes(b.fund) && !campSlug) {      // Jerry's Promise (SQL 44, 55): neutering, chip or catching fund; one-off or monthly
    try { fund = await rpc('server_donation_set_fund', { p_id: p.id, p_fund: b.fund }); }
    catch (e) { await rpc('server_giving_failed', { p_id: p.id }).catch(() => {}); return res.status(400).json({ error: 'fund', code: 'fund' }); }
    if (b.public_name) { try { await rpc('server_giving_set_public', { p_id: p.id, p_public: true }); } catch (e) { console.error('set_public', e.message); } }
  }
  if (campSlug) {
    try { camp = await rpc('server_donation_set_campaign', { p_id: p.id, p_slug: campSlug }); }
    catch (e) { await rpc('server_giving_failed', { p_id: p.id }).catch(() => {}); return res.status(400).json({ error: 'campaign', code: 'campaign' }); }
    if (b.public_name) { try { await rpc('server_giving_set_public', { p_id: p.id, p_public: true }); } catch (e) { console.error('set_public', e.message); } }
  }
  const en = p.lang === 'en';
  const product = { name: camp ? `${en ? 'Donation' : 'Spende'}: ${camp.title}`
    : fund ? (en ? `Donation: Jerry’s Promise ${{ chip: 'chip, vaccination & registration fund', einfangen: 'catching street dogs fund', komplett: 'whole promise (catching, neutering, chip)' }[fund.fund] || 'neutering fund'}`
      : `Spende: Jerry’s Promise ${{ chip: 'Fonds Chip, Impfung & Registrierung', einfangen: 'Fonds Einfangen mit Sedierung', komplett: 'Das ganze Promise (Einfangen, Kastration, Chip)' }[fund.fund] || 'Kastrationsfonds'}`)
    : `${en ? p.label_en : p.label_de}: Ein Herz für Hunde` };
  // a website page with its own campaign (Jerry's Rescue Center, SQL 38) sends the visitor back to that page
  const back = SITE_BACK.test(String(b.back || '')) && (!camp || b.campaign_page || fund) ? String(b.back)
    : camp ? campaignLink(camp.slug)
    : SPENDEN_URL();
  const params = {
    mode: p.recurring ? 'subscription' : 'payment',
    locale: en ? 'en' : 'de',
    customer_email: p.email,
    client_reference_id: p.id,
    metadata: camp && b.public_name ? { donation_id: p.id, wall: '1' } : { donation_id: p.id },
    line_items: { 0: { quantity: 1, price_data: { currency: 'eur', unit_amount: p.amount_cents, product_data: product,
      recurring: p.recurring ? { interval: 'month' } : undefined } } },
    success_url: thanksLink(p.token),
    cancel_url: back
  };
  const fi = feeItem(b, p, en);
  if (fi) { params.line_items[1] = fi.item; params.metadata.fee_cents = String(fi.fee); }
  if (p.recurring) params.subscription_data = { metadata: { donation_id: p.id, ...(fi ? { fee_cents: String(fi.fee) } : {}) }, description: product.name };
  else { params.submit_type = 'donate'; params.payment_intent_data = { metadata: { donation_id: p.id }, description: product.name }; }
  params.metadata.what = product.name.slice(0, 200); params.metadata.recurring = p.recurring ? '1' : '0';   // for the SEPA 'on its way' / 'failed' emails
  const s = await stripe('checkout/sessions', params, 'ehfh-' + p.id);
  await rpc('server_giving_set_session', { p_id: p.id, p_session: s.id });
  return res.status(200).json({ ok: true, url: s.url });
}

// ---------- 2. Webhook ----------
async function webhook(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  const raw = await rawBody(req);
  if (!verifyStripeSignature(raw, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET)) {
    console.error('pay webhook: bad signature (check STRIPE_WEBHOOK_SECRET)');
    return res.status(400).json({ error: 'signature' });
  }
  const ev = parseJson(raw), o = (ev.data && ev.data.object) || {};
  try {
    switch (ev.type) {
      case 'checkout.session.completed':
        if (o.payment_status === 'paid' || o.payment_status === 'no_payment_required') await paid(o);
        else if (o.payment_status === 'unpaid') await sepaMail(o, 'pending');   // SEPA: NOT counted as paid, only "on its way"
        break;                                          // the money counts only on async_payment_succeeded
      case 'checkout.session.async_payment_succeeded': await paid(o); break;
      case 'checkout.session.async_payment_failed':
      case 'checkout.session.expired': {
        const id = (o.metadata && o.metadata.donation_id) || o.client_reference_id;
        if (id) await rpc('server_giving_failed', { p_id: id });
        if (ev.type === 'checkout.session.async_payment_failed') {
          await sepaMail(o, 'failed');
          // the subscription of a failed first SEPA debit must not try again on its own next month
          if (o.subscription) { try { await stripe('subscriptions/' + o.subscription, null, null, 'DELETE'); } catch (e) { console.error('cancel failed sub', e.message); } }
        }
        break;
      }
      case 'charge.dispute.created':                     // SEPA chargeback (bank returned the money): tell the team
        // no try/catch: if this mail fails, the webhook answers 500 and Stripe sends the event again (code check 31 Dec 2026)
        await sendEmail(TEAM_EMAIL(), givingTemplates.sepaTeam({ kind: 'dispute', amount: o.amount, reason: o.reason, id: o.charge }));
        break;
      case 'invoice.paid': {
        const sub = o.subscription || (o.parent && o.parent.subscription_details && o.parent.subscription_details.subscription);
        if (sub && o.billing_reason === 'subscription_cycle') {
          const r = await rpc('server_giving_subscription', { p_subscription: String(sub), p_event: 'renewed', p_invoice: o.id ? String(o.id) : null });
          if (r) { try { if (KAST_POOL_FUNDS.includes(await rpc('server_fund_for_subscription', { p_subscription: String(sub) }))) await kastSync(); } catch (e) { console.error('kast renew', e.message); } }
        }
        break;
      }
      case 'invoice.payment_failed': {                    // a later month did not go through (the first one belongs to the checkout, see above)
        const sub = o.subscription || (o.parent && o.parent.subscription_details && o.parent.subscription_details.subscription);
        if (sub && o.id && o.billing_reason === 'subscription_cycle') await paymentFailed(String(sub), o);
        break;
      }
      case 'customer.subscription.deleted': {
        const i = await rpc('server_giving_subscription', { p_subscription: o.id, p_event: 'cancelled' });
        if (i) await sendEmail(TEAM_EMAIL(), { ...givingTemplates.team(i), replyTo: i.email });
        // and a warm goodbye to the donor, with the dog's picture (only for Stripe subscriptions, never for manual ones)
        if (i && i.email && i.recurring && !i.manual) {
          try { await sendEmail(i.email, givingTemplates.donorGoodbye(await withCertPhoto(i))); } catch (e) { console.error('goodbye mail', e.message); }
        }
        break;
      }
      default: break;
    }
  } catch (e) {
    // A database "raise" (wrong amount, unknown donation) will not get better by retrying: log and say OK.
    // Anything else (network, Supabase down): 500, so Stripe tries again later.
    console.error('pay webhook', ev.type, e.message);
    if (missingFn(e)) return res.status(500).json({ error: 'retry' });   // the SQL file was not run yet: Stripe tries again later
    // Only a real database "raise" (P0001) or bad data (class 22) is final. A 401/403/408/429 or a network fault
    // must give 500, or Stripe stops retrying and a paid donation is never booked (code check 31 Dec 2026).
    if (isFinalDbError(e)) return res.status(200).json({ received: true, ignored: e.message });
    return res.status(500).json({ error: 'retry' });
  }
  return res.status(200).json({ received: true });
}

// One friendly mail per missed month (SQL 90 knows which invoice was already written about), and a note to the team.
async function paymentFailed(sub, inv) {
  const f = await rpc('server_giving_failed_invoice', { p_subscription: sub, p_invoice: String(inv.id) });
  if (!f) return;
  // no further try planned: Stripe may have ended the subscription already, then the goodbye mail says it all
  if (!inv.next_payment_attempt) {
    try { if ((await stripe('subscriptions/' + sub, null, null, 'GET')).status === 'canceled') return; } catch (e) { console.error('payment failed, status', e.message); }
  }
  const i = { ...(await withCertPhoto(f)), amount_due: Number(inv.amount_due) || f.amount_cents, retry_at: Number(inv.next_payment_attempt) || 0 };
  if (isEmail(i.email)) {
    try { await sendEmail(i.email, givingTemplates.donorPaymentFailed(i, API_ORIGIN())); i.donor_mailed = true; }
    catch (e) { console.error('payment failed mail', e.message); }
  }
  try { await sendEmail(TEAM_EMAIL(), { ...givingTemplates.teamPaymentFailed(i), replyTo: isEmail(i.email) ? i.email : undefined }); }
  catch (e) {
    console.error('payment failed team mail', e.message);
    if (!i.donor_mailed) {                                             // nobody heard about it: forget it and let Stripe send the event again
      await rpc('server_giving_failed_reset', { p_subscription: sub, p_invoice: String(inv.id) });
      const err = new Error('no mail went out'); err.status = 502; throw err;
    }
  }
}

// SEPA: donor gets "set up, debit on its way" (never a thank-you/certificate) and later "did not work" if the bank refuses.
async function sepaMail(s, state) {
  const m = s.metadata || {}, c = s.customer_details || {};
  const email = c.email || s.customer_email;
  if (!isEmail(email)) return;
  const i = { state, email, name: c.name || '', lang: s.locale === 'en' ? 'en' : 'de', what: m.what || '', recurring: m.recurring === '1' || s.mode === 'subscription', amount: s.amount_total };
  const r = await Promise.allSettled([sendEmail(email, givingTemplates.sepaDonor(i)), sendEmail(TEAM_EMAIL(), { ...givingTemplates.sepaTeam(i), replyTo: email })]);
  r.forEach(x => { if (x.status === 'rejected') console.error('sepa mail', x.reason && x.reason.message); });
}

async function paid(s) {
  const id = (s.metadata && s.metadata.donation_id) || s.client_reference_id;
  if (!id) return;
  const fee = Math.max(0, Math.round(Number(s.metadata && s.metadata.fee_cents) || 0));   // voluntary fee line item, not part of the donation
  const i = await withCertPhoto(await rpc('server_giving_paid', {
    p_id: id, p_session: s.id, p_subscription: s.subscription ? String(s.subscription) : null,
    p_customer: s.customer ? String(s.customer) : null, p_amount: s.amount_total == null ? null : Number(s.amount_total) - fee }));
  if (!i || !i.first_time) return;                    // Stripe sent the same event twice
  if (fee) i.fee_cents = fee;
  let camp = null;                                      // part of a Spendenaktion?
  if (i.kind === 'donation' && !i.recurring) {
    try { camp = await rpc('server_campaign_for_donation', { p_id: i.id }); } catch (e) { console.error('campaign lookup', e.message); }
  }
  if (camp && camp.slug === JERRY_SLUG) i.jerry = true; // Jerry's page: own picture + text
  if (camp && camp.occasion === 'gedenken') i.memorial = camp.title; // SQL 92: quiet thank-you mail
  if (!camp && i.kind === 'donation') {                  // Jerry hilft! Kastrationsfonds (SQL 44)
    try { const f = await rpc('server_fund_for_donation', { p_id: i.id }); if (KAST_FUNDS.includes(f)) { i.kast = true; i.fund = f; } } catch (e) { console.error('fund lookup', e.message); }
  }
  if (i.jerry) i.on_wall = !!(s.metadata && s.metadata.wall === '1'); // ticked the Wall of Hearts heart
  const results = await Promise.allSettled([
    sendEmail(i.email, givingTemplates.donorThanks(i, API_ORIGIN())),
    sendEmail(TEAM_EMAIL(), { ...givingTemplates.team(i), replyTo: i.email })
  ]);
  results.forEach(r => { if (r.status === 'rejected') console.error('pay email', r.reason && r.reason.message); });
  if (KAST_POOL_FUNDS.includes(i.fund)) await kastSync();          // only neutering money (and its part of 'komplett') fills the Promise
  // tell the organizer (not for Jerry: the organizer is the Verein itself, the team mail above already covers it)
  if (camp && !i.jerry && isEmail(camp.organizer_email)) {
    try { await sendEmail(camp.organizer_email, givingTemplates.campaignDonation(camp)); } catch (e) { console.error('campaign mail', e.message); }
  }
}

// Kastrationsfonds: full 800 € rounds move on by themselves; the team gets one email per round that is now paid for.
async function kastSync() {
  let r;
  try { r = await rpc('kast_sync', {}); } catch (e) { console.error('kast_sync', e.message); return; }
  for (const round of (r && r.funded) || []) {
    try { await sendEmail(TEAM_EMAIL(), givingTemplates.kastFunded(round, r)); } catch (e) { console.error('kast funded mail', e.message); }
  }
}

// ---------- 3. "Patenschaft verwalten" ----------
async function manage(req, res, q) {
  const en = q.lang === 'en';
  const token = String(q.t || '').slice(0, 100);
  let customer = null;
  try { customer = token.length >= 20 ? await rpc('server_giving_customer', { p_token: token }) : null; } catch (e) { console.error('manage', e.message); }
  if (!customer) return page(res, 404, { lang: q.lang, title: en ? 'Link not valid' : 'Link nicht gültig',
    text: en ? 'We could not find this sponsorship. Please reply to your thank-you email and we will help.'
             : 'Wir finden diese Patenschaft nicht. Bitte antworte auf deine Dankes-E-Mail, dann helfen wir weiter.' });
  let s = null;
  if (q.end === '1') {                                   // "Beenden": straight to Stripe's cancel page (SQL 90). A failed payment does not block this one.
    try {
      const m = await rpc('server_giving_manage', { p_token: token });
      if (m && m.subscription && m.status === 'paid') s = await stripe('billing_portal/sessions', { customer, return_url: thanksLink(token),
        flow_data: { type: 'subscription_cancel', subscription_cancel: { subscription: m.subscription } } });
    } catch (e) { console.error('manage end', e.message); }        // already ended or set to end: the normal page explains it
  }
  if (!s) s = await stripe('billing_portal/sessions', { customer, return_url: thanksLink(token) });
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = 303; res.setHeader('Location', s.url);
  return res.end ? res.end() : res.send('');
}

// Website form "Monatliche Spende verwalten" (SQL 90): the link goes to the address only, never into the answer.
// The answer is the same (and takes about the same time) whether the address is known or not.
async function manageLinkMail(req, res, b) {
  if (b.website) return res.status(200).json({ ok: true });            // hidden field filled in = bot
  const email = String(b.email || '').trim().toLowerCase();
  if (!isEmail(email)) return res.status(400).json({ error: 'email', code: 'email' });
  if (!(await brake(req, 'manage-link', ...LINK_BRAKE))) return busy(res);
  const wait = new Promise(r => setTimeout(r, process.env.LINK_WAIT_MS === undefined ? 1500 : Number(process.env.LINK_WAIT_MS)));
  let list;
  // database not reachable or SQL 90 missing: that is the same for every address, so it may be said openly
  try { list = await rpc('server_giving_manage_links', { p_email: email }); }
  catch (e) { console.error('manage-link', e.message); return res.status(500).json({ error: 'server', code: 'server' }); }
  const work = (async () => {
    if (!Array.isArray(list) || !list.length) return;
    // at most 3 of these mails a day per address, whoever asks for them
    const key = crypto.createHmac('sha256', String(process.env.RATE_SALT || process.env.SUPABASE_SECRET_KEY || 'ehfh')).update('mail:' + email).digest('hex');
    if ((await rpc('server_rate_hit', { p_bucket: 'manage-mail', p_key: key, p_max: LINK_MAILS[0], p_window_seconds: LINK_MAILS[1] })) === false) return;
    await sendEmail(list[0].email, givingTemplates.manageLinks({ list, lang: lang2(b.lang) }, API_ORIGIN()));
  })().catch(e => console.error('manage-link', e.message));            // logged only: an error here would tell that the address is known
  await Promise.all([wait, work]);
  return res.status(200).json({ ok: true });
}

// ---------- 4. Team uploaded the real photo ----------
async function wishDone(req, res, b) {
  let r;
  try {
    r = await rpc('admin_complete_wish', { p_password: String(b.password || ''), p_id: b.wish_id, p_photo: b.photo || null, p_note: b.note || null });
  } catch (e) {
    return res.status(/Passwort/.test(e.message) ? 401 : 400).json({ error: e.message });
  }
  const sent = [];
  for (const d of r.donors || []) {
    try { await sendEmail(d.email, givingTemplates.photo(r, d)); sent.push(d.id); }
    catch (e) { console.error('photo email', e.message); }
  }
  if (sent.length) await rpc('admin_mark_photo_sent', { p_password: String(b.password || ''), p_ids: sent });
  return res.status(200).json({ ok: true, sent: sent.length, failed: (r.donors || []).length - sent.length });
}

// ---------- 5. Messages with a sponsor (SQL 25) ----------
async function teamMessage(req, res, b) {
  const text = String(b.body || '').trim().slice(0, 4000);
  let i;
  try { i = await rpc('admin_donation_message_add', { p_password: String(b.password || ''), p_id: b.donation_id, p_body: text }); }
  catch (e) { return res.status(/Passwort/.test(e.message) ? 401 : 400).json({ error: e.message }); }
  if (!isEmail(i.email)) return res.status(200).json({ ok: true, emailed: false });
  try { await sendEmail(i.email, { ...givingTemplates.teamMessage(await withCertPhoto(i), text), replyTo: TEAM_EMAIL() }); }
  catch (e) { console.error('message email', e.message); return res.status(200).json({ ok: true, emailed: false }); }
  return res.status(200).json({ ok: true, emailed: true });
}

async function sponsorReply(req, res, b) {
  if (String(b.website || '').trim()) return res.status(200).json({ ok: true });     // bot filled the hidden field
  const text = String(b.body || '').trim().slice(0, 4000);
  let i;
  try { i = await rpc('server_donation_reply', { p_token: String(b.token || '').slice(0, 100), p_body: text }); }
  catch (e) { return res.status(/später/.test(e.message) ? 429 : 400).json({ error: /später/.test(e.message) ? 'busy' : 'invalid' }); }
  try { await sendEmail(TEAM_EMAIL(), { ...givingTemplates.sponsorReply(i, text), replyTo: isEmail(i.email) ? i.email : undefined }); }
  catch (e) { console.error('reply email', e.message); }
  return res.status(200).json({ ok: true });
}

async function manualWelcome(req, res, b) {
  let i;
  try {
    const list = await rpc('admin_dog_sponsors', { p_password: String(b.password || ''), p_dog: b.dog_id });
    const d = (list || []).find(x => x.id === b.donation_id);
    if (!d) return res.status(404).json({ error: 'not found' });
    i = await withCertPhoto(await rpc('giving_info', { p_id: d.id }));
  } catch (e) { return res.status(/Passwort/.test(e.message) ? 401 : 400).json({ error: e.message }); }
  if (!i || !isEmail(i.email)) return res.status(400).json({ error: 'no email' });
  await sendEmail(i.email, givingTemplates.donorThanks({ ...i, manual: true, receipt: false }, API_ORIGIN()));
  return res.status(200).json({ ok: true });
}

// ---------- 5b. Paten list: move to another dog / end a real online Patenschaft (SQL 61) ----------
const adminErr = (res, e) => res.status(/Passwort/.test(e.message) ? 401 : 400).json({ error: e.message });
async function moveSponsor(req, res, b) {
  let m;
  try { m = await rpc('admin_move_sponsor', { p_password: String(b.password || ''), p_id: b.donation_id, p_dog: b.dog_id }); }
  catch (e) { return adminErr(res, e); }
  // same subscription, new dog: rename it in Stripe so the next receipt names the new dog (never fails the move)
  let renamed = false;
  if (m && m.subscription && process.env.STRIPE_SECRET_KEY) {
    const label = (m.lang === 'en' ? m.label_en : m.label_de) || m.label_de || 'Patenschaft';
    const name = `${label}: ${m.dog_name}`;
    try {
      const sub = await stripe('subscriptions/' + m.subscription, { description: name, metadata: { dog_id: m.dog_id } });
      const item = sub && sub.items && sub.items.data && sub.items.data[0];          // line 0 = the Patenschaft (line 1 = covered fees)
      const product = item && item.price && item.price.product;
      if (typeof product === 'string') await stripe('products/' + product, { name });
      renamed = true;
    } catch (e) { console.error('move-sponsor stripe', e.message); }
  }
  return res.status(200).json({ ok: true, renamed, dog_name: m && m.dog_name });
}

async function endSponsor(req, res, b) {
  let sub;
  try { sub = await rpc('admin_sponsor_subscription', { p_password: String(b.password || ''), p_id: b.donation_id }); }
  catch (e) { return adminErr(res, e); }
  if (!process.env.STRIPE_SECRET_KEY) return res.status(503).json({ error: 'STRIPE_SECRET_KEY fehlt' });
  try { await stripe('subscriptions/' + sub, null, null, 'DELETE'); }
  catch (e) {
    // already cancelled in Stripe (or gone): end it here anyway; anything else: nothing changed, the person keeps paying
    if (!/No such subscription|canceled|cancelled/i.test(e.message)) return res.status(502).json({ error: e.message });
  }
  // same as the webhook "customer.subscription.deleted"; the webhook that follows finds it ended and sends nothing twice
  const i = await rpc('server_giving_subscription', { p_subscription: String(sub), p_event: 'cancelled' });
  if (i) {
    const mails = [sendEmail(TEAM_EMAIL(), { ...givingTemplates.team(i), replyTo: i.email })];
    if (i.email && i.recurring && !i.manual) mails.push(withCertPhoto(i).then(x => sendEmail(i.email, givingTemplates.donorGoodbye(x))));
    (await Promise.allSettled(mails)).forEach(r => { if (r.status === 'rejected') console.error('end-sponsor mail', r.reason && r.reason.message); });
  }
  return res.status(200).json({ ok: true });
}

// ---------- 6. Spendenaktionen (SQL 29) ----------
async function campaignNew(req, res, b) {
  if (String(b.website || '').trim()) return res.status(200).json({ ok: true });     // bot filled the hidden field
  const name = String(b.name || '').trim().slice(0, 120), email = String(b.email || '').trim().toLowerCase();
  if (name.length < 2 || !isEmail(email) || !b.consent) return res.status(400).json({ error: 'missing', code: 'missing' });
  // name + title go into a mail to the typed address: no links in them (spam guard, security review 20 Dec 2026)
  if (hasLink(name) || hasLink(b.title)) return res.status(400).json({ error: 'invalid', code: 'invalid' });
  if (!(await brake(req, 'campaign', ...CAMPAIGN_BRAKE))) return busy(res);
  let c;
  try {
    c = await rpc('server_campaign_create', { p_row: { name, email, lang: lang2(b.lang), title: String(b.title || '').slice(0, 80),
      occasion: String(b.occasion || ''), story: String(b.story || '').slice(0, 1500), dog_id: /^[0-9a-f-]{36}$/.test(String(b.dog_id || '')) ? String(b.dog_id) : '',
      goal_cents: String(Math.round(Number(b.goal_cents) || 0)), ends_on: String(b.ends_on || '').slice(0, 10) } });
  } catch (e) {
    const m = e.message || '';
    const code = /Ziel/.test(m) ? 'goal' : /Titel/.test(m) ? 'title' : /später/.test(m) ? 'busy' : 'invalid';
    return res.status(code === 'busy' ? 429 : 400).json({ error: code, code });
  }
  const results = await Promise.allSettled([
    sendEmail(c.organizer_email, givingTemplates.campaignReceived(c)),
    sendEmail(TEAM_EMAIL(), { ...givingTemplates.campaignTeam(c), replyTo: c.organizer_email })
  ]);
  results.forEach(r => { if (r.status === 'rejected') console.error('campaign email', r.reason && r.reason.message); });
  return res.status(200).json({ ok: true });
}

async function campaignSave(req, res, b) {
  let c;
  try { c = await rpc('admin_save_campaign', { p_password: String(b.password || ''), p_id: b.id, p_row: b.row || {} }); }
  catch (e) { return res.status(/Passwort/.test(e.message) ? 401 : 400).json({ error: e.message }); }
  let emailed = false;
  if (c.status === 'live' && c.old_status === 'pending' && isEmail(c.organizer_email)) {
    try { await sendEmail(c.organizer_email, givingTemplates.campaignLive(c)); emailed = true; } catch (e) { console.error('campaign live mail', e.message); }
  }
  return res.status(200).json({ ok: true, emailed, campaign: c });
}

// admin preview of the "your fundraiser is live" email (saves nothing: empty row)
async function campaignPreview(req, res, b) {
  let c;
  try { c = await rpc('admin_save_campaign', { p_password: String(b.password || ''), p_id: b.id, p_row: {} }); }
  catch (e) { return res.status(/Passwort/.test(e.message) ? 401 : 400).json({ error: e.message }); }
  const m = givingTemplates.campaignLive(c);
  return res.status(200).json({ ok: true, subject: m.subject, html: m.html, to: c.organizer_email });
}

// A database error that will be the same on every retry (exported for tests/t361).
export function isFinalDbError(e) {
  const c = e && typeof e.code === 'string' ? e.code : '';
  return c === 'P0001' || /^22/.test(c);
}
