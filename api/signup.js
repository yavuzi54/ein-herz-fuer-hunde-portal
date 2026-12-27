import { rpc, sendEmail, onlyPost, cors, page, supporterTemplates, isEmail, lang2, API_ORIGIN, brake, hasLink } from './_lib.js';

// The confirm page asks for the password from the sign-up (review 22 Dec 2026): otherwise somebody could sign up with a
// stranger's address and their own password, and the stranger's click would switch that account on.
const confirmForm = (token, en, error) => ({ action: '/api/signup', error, fields: { confirm: String(token).slice(0, 100), lang: en ? 'en' : 'de' },
  inputs: [{ name: 'password', label: en ? 'Your password' : 'Dein Passwort', type: 'password', autocomplete: 'current-password' }],
  button: en ? 'Confirm' : 'Bestätigen' });
async function confirmEmail(token, password) {
  try { return await rpc('server_confirm_email2', { p_token: token, p_password: password }); }
  catch (e) {   // SQL 78 not run yet: the old check
    if (!/server_confirm_email2|PGRST202|schema cache/i.test(e.message)) throw e;
    return rpc('server_confirm_email', { p_token: token });
  }
}

// Supporter sign-up ("Unterstützer werden"): name, email, own password, optional Herzensbrief.
//   POST JSON { name, email, password, lang, newsletter, website }  -> always { ok: true }
//   GET  ?confirm=TOKEN  -> page with a button (email scanners open links, a button they don't press)
//   POST form confirm=TOKEN + password -> account switched on
export default async function handler(req, res) {
  const q = req.query || {};
  if (req.method === 'GET' && q.confirm) {
    const en = q.lang === 'en';
    return page(res, 200, {
      lang: q.lang, title: en ? 'Confirm your email' : 'E-Mail bestätigen',
      text: en ? 'Enter the password you chose when you signed up, then your account is ready.' : 'Gib noch das Passwort ein, das du bei der Anmeldung gewählt hast, dann ist dein Konto bereit.',
      form: confirmForm(q.confirm, en)
    });
  }
  const body = req.body || {};
  if (req.method === 'POST' && body.confirm) {
    const en = body.lang === 'en';
    let r = null;
    if (!(await brake(req, 'confirm', 30, 3600))) return page(res, 429, { lang: body.lang, title: en ? 'Too many tries' : 'Zu viele Versuche',
      text: en ? 'Please try again in an hour.' : 'Bitte versuch es in einer Stunde noch einmal.' });
    try { r = await confirmEmail(String(body.confirm), String(body.password || '')); } catch (e) { console.error('confirm', e.message); }
    if (r && r.reason === 'password') {
      return page(res, 200, { lang: body.lang, title: en ? 'Confirm your email' : 'E-Mail bestätigen',
        text: en ? 'Enter the password you chose when you signed up. Forgotten? Simply sign up again, then you get a new link.'
                 : 'Gib das Passwort ein, das du bei der Anmeldung gewählt hast. Vergessen? Melde dich einfach noch einmal neu an, dann bekommst du einen neuen Link.',
        form: confirmForm(body.confirm, en, en ? 'That password is not right.' : 'Das Passwort stimmt nicht.') });
    }
    if (r && r.ok) {
      return page(res, 200, { lang: r.lang, title: r.lang === 'en' ? 'Thank you, you are in!' : 'Danke, du bist dabei!',
        text: r.lang === 'en' ? 'Your account is active. Log in with your email and password to follow dogs and read the news from Bihać.'
                              : 'Dein Konto ist aktiv. Melde dich mit E-Mail und Passwort an, um Hunden zu folgen und die Neuigkeiten aus Bihać zu lesen.' });
    }
    return page(res, 400, { lang: body.lang, title: en ? 'This link no longer works' : 'Dieser Link ist nicht mehr gültig',
      text: en ? 'It may have been used already or be older than 7 days. Just sign up again or log in.'
               : 'Er wurde vielleicht schon benutzt oder ist älter als 7 Tage. Melde dich einfach neu an oder logge dich ein.' });
  }

  if (!onlyPost(req, res)) return;
  const name = String(body.name || '').trim().slice(0, 120);
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const lang = lang2(body.lang);
  if (String(body.website || '').trim()) return res.status(200).json({ ok: true });     // bot filled the hidden field
  if (name.length < 2 || !isEmail(email)) return res.status(400).json({ error: 'missing', code: 'missing' });
  if (password.length < 10) return res.status(400).json({ error: 'password', code: 'password' });
  // spam guard (security review 20 Dec 2026): the name goes into a mail to the typed address, so no links in it (same
  // quiet answer as the honeypot), and one visitor may start at most 5 sign-ups an hour (SQL 69)
  if (hasLink(name)) return res.status(200).json({ ok: true });
  if (!(await brake(req, 'signup', 5, 3600))) return res.status(429).json({ error: 'busy', code: 'busy' });

  try {
    const r = await rpc('server_supporter_signup', { p_name: name, p_email: email, p_password: password, p_lang: lang, p_newsletter: !!body.newsletter });
    if (r && (r.mode === 'new' || r.mode === 'pending')) {
      const link = `${API_ORIGIN()}/api/signup?confirm=${encodeURIComponent(r.token)}&lang=${r.lang}`;
      await sendEmail(r.email, supporterTemplates.signupConfirm({ name: r.name, lang: r.lang, link, newsletter: r.newsletter }));
    } else if (r && r.mode === 'exists') {
      await sendEmail(r.email, supporterTemplates.signupExists({ name: r.name, lang: r.lang }));
    }
  } catch (e) {
    console.error('signup', e.message);
    if (/später/.test(e.message)) return res.status(429).json({ error: 'busy', code: 'busy' });
  }
  // Same answer whether the email is new or known, so nobody can test which emails have an account
  return res.status(200).json({ ok: true });
}
