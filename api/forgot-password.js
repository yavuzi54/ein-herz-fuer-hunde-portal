import { rpc, sendEmail, templates, onlyPost, brake, page, PORTAL_PAGE, API_ORIGIN } from './_lib.js';

// "Passwort vergessen" (security review 20 Dec 2026, SQL 70). Before, a reset replaced the password at once, so anyone
// who knew an adopter's email could lock them out again and again. Now the mail carries a one-time link (2 hours) and
// the password only changes when the person sets a new one on that page.
//   POST JSON { email }                   -> always { ok: true }, so nobody can find out which emails have an account
//   GET  ?token=…&lang=…                  -> page with the form (email scanners only open links, they don't fill forms)
//   POST form token, password, password2  -> new password saved, the person is signed out on every device
// Before SQL 70 runs it falls back to the old way (a new password by email), so the rollout order can't break it.
const TOKEN = /^[a-f0-9]{64}$/;
const TX = {
  de: {
    title: 'Neues Passwort', hello: n => `Hallo ${n}, wähle ein neues Passwort mit mindestens 10 Zeichen.`,
    hello0: 'Wähle ein neues Passwort mit mindestens 10 Zeichen.', pw: 'Neues Passwort', pw2: 'Neues Passwort wiederholen',
    save: 'Passwort speichern', mismatch: 'Die beiden Passwörter sind nicht gleich.', short: 'Das Passwort braucht mindestens 10 Zeichen.',
    long: 'Das Passwort ist zu lang (höchstens 200 Zeichen).',
    deadTitle: 'Dieser Link ist nicht mehr gültig', deadText: 'Er wurde schon benutzt oder ist älter als 2 Stunden. Fordere im Portal unter „Passwort vergessen“ einfach einen neuen an.',
    doneTitle: 'Passwort gespeichert', doneText: 'Du kannst dich jetzt mit deiner E-Mail-Adresse und dem neuen Passwort anmelden. Zur Sicherheit wurdest du auf allen Geräten abgemeldet.',
    login: 'Zum Login', portal: 'Zum Portal', busyTitle: 'Zu viele Versuche', busyText: 'Bitte warte ein paar Minuten und versuch es dann noch einmal.',
    failTitle: 'Das hat leider nicht geklappt', failText: 'Bitte versuch es gleich noch einmal. Wenn es wieder nicht geht, schreib uns an vermittlung@einherzfuerhunde.com.'
  },
  en: {
    title: 'New password', hello: n => `Hello ${n}, choose a new password with at least 10 characters.`,
    hello0: 'Choose a new password with at least 10 characters.', pw: 'New password', pw2: 'Repeat the new password',
    save: 'Save password', mismatch: 'The two passwords are not the same.', short: 'The password needs at least 10 characters.',
    long: 'The password is too long (200 characters at most).',
    deadTitle: 'This link no longer works', deadText: 'It was used already or is older than 2 hours. Just ask for a new one under "Forgot password" in the portal.',
    doneTitle: 'Password saved', doneText: 'You can now log in with your email address and the new password. To be safe, you were logged out on every device.',
    login: 'To the login', portal: 'To the portal', busyTitle: 'Too many tries', busyText: 'Please wait a few minutes and try again.',
    failTitle: 'That did not work', failText: 'Please try again in a moment. If it still fails, write to vermittlung@einherzfuerhunde.com.'
  }
};
const L = l => (l === 'en' ? 'en' : 'de');
// the database doesn't have the SQL 70 functions yet (PostgREST: 404 "Could not find the function")
const missingFn = e => e && (e.status === 404 || /could not find the function|schema cache/i.test(String(e.message || '')));

function form(res, status, token, lang, { name, error } = {}) {
  const x = TX[L(lang)];
  return page(res, status, {
    lang: L(lang), title: x.title, text: name ? x.hello(name) : x.hello0,
    form: {
      action: '/api/forgot-password', fields: { token, lang: L(lang) }, button: x.save, error,
      inputs: [{ name: 'password', label: x.pw, type: 'password', autocomplete: 'new-password', minlength: 10 },
               { name: 'password2', label: x.pw2, type: 'password', autocomplete: 'new-password', minlength: 10 }]
    }
  });
}
const dead = (res, lang) => page(res, 400, { lang: L(lang), title: TX[L(lang)].deadTitle, text: TX[L(lang)].deadText,
  link: { href: PORTAL_PAGE + '?view=zugang', label: TX[L(lang)].portal } });

async function showForm(res, token, lang) {
  if (!TOKEN.test(token)) return dead(res, lang);
  let r = null;
  try { r = await rpc('server_reset_check', { p_token: token }); } catch (e) { console.error('reset check', e.message); }
  if (!r || !r.ok) return dead(res, lang);
  return form(res, 200, token, lang || r.lang, { name: r.name });
}

async function setPassword(req, res, b) {
  const token = String(b.token || ''), lang = L(b.lang), x = TX[lang];
  const pw = String(b.password || ''), pw2 = String(b.password2 || '');
  if (!TOKEN.test(token)) return dead(res, lang);
  if (!(await brake(req, 'reset-set', 30, 3600))) return page(res, 429, { lang, title: x.busyTitle, text: x.busyText });
  if (pw !== pw2) return form(res, 400, token, lang, { error: x.mismatch });
  if (pw.length < 10) return form(res, 400, token, lang, { error: x.short });
  let r = null;
  try { r = await rpc('server_reset_confirm', { p_token: token, p_password: pw }); }
  catch (e) { console.error('reset confirm', e.message); return page(res, 500, { lang, title: x.failTitle, text: x.failText }); }
  if (r && r.ok) {
    const l = L(r.lang || lang);
    return page(res, 200, { lang: l, title: TX[l].doneTitle, text: TX[l].doneText, link: { href: PORTAL_PAGE + '?view=zugang', label: TX[l].login } });
  }
  if (r && (r.code === 'short' || r.code === 'long')) return form(res, 400, token, lang, { error: x[r.code] });
  return dead(res, lang);
}

export default async function handler(req, res) {
  const q = req.query || {}, b = (req.body && typeof req.body === 'object') ? req.body : {};
  if (req.method === 'GET' && q.token) return showForm(res, String(q.token), q.lang);
  if (req.method === 'POST' && b.token) return setPassword(req, res, b);
  if (!onlyPost(req, res)) return;
  const email = String(b.email || '').trim().toLowerCase();
  // at most 5 requests per visitor an hour (SQL 69), the database adds 1 mail per 2 minutes and 5 an hour per account
  if (email && email.length < 200 && email.includes('@') && await brake(req, 'reset', 5, 3600)) {
    try {
      let r = null;
      try { r = await rpc('server_reset_request', { p_email: email }); }
      catch (e) {
        if (!missingFn(e)) throw e;
        r = await rpc('server_reset_password', { p_email: email });     // before SQL 70: the old way
      }
      if (r && r.token) {
        const lang = L(r.lang);
        await sendEmail(r.email, templates.resetLink({ name: r.name, lang, link: `${API_ORIGIN()}/api/forgot-password?token=${r.token}&lang=${lang}` }));
      } else if (r && r.password) {
        await sendEmail(r.email, templates.reset(r));
      }
    } catch (e) {
      console.error('forgot-password', e.message);
    }
  }
  return res.status(200).json({ ok: true });
}
