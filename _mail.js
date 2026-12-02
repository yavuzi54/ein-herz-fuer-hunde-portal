// One email look for every Resend email (portal, supporters, giving), matching the website:
// black header with the white logo, white card, black text, logo red #D2223E, pill buttons.
// Files starting with "_" are not public endpoints on Vercel.
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const MAIL = {
  ink: '#111111', red: '#D2223E', soft: '#555555', line: '#E6E6E6', paper: '#F2F2F2', card: '#FFFFFF', tint: '#FBEFF1',
  font: "'Familjen Grotesk','Helvetica Neue',Helvetica,Arial,sans-serif",
  logo: () => (process.env.PUBLIC_API_ORIGIN || 'https://ein-herz-fuer-hunde-portal.vercel.app') + '/brand/logo-mail.png'
};

export const mailBtn = (href, text, kind = 'red') => `<a href="${esc(href)}" style="display:inline-block;background:${kind === 'black' ? MAIL.ink : MAIL.red};color:#FFFFFF;text-decoration:none;padding:13px 24px;border-radius:999px;font-weight:700;font-family:${MAIL.font};font-size:15px;margin:6px 8px 6px 0;">${esc(text)}</a>`;
export const mailLink = (href, text) => `<a href="${esc(href)}" style="display:inline-block;color:${MAIL.ink};text-decoration:underline;font-weight:700;padding:13px 4px;margin:6px 0;font-family:${MAIL.font};">${esc(text)}</a>`;

// title: plain HTML heading (may be ''), body: HTML, note: footer sentence(s) as HTML
export function mailShell({ title = '', body = '', note = '' } = {}) {
  const f = MAIL.font;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:${MAIL.paper};">
<div style="background:${MAIL.paper};padding:28px 12px;font-family:${f};">
  <div style="max-width:620px;margin:0 auto;">
    <div style="background:${MAIL.card};border-radius:18px 18px 0 0;padding:16px 26px;border:1px solid ${MAIL.line};border-bottom:3px solid ${MAIL.red};">
      <a href="https://einherzfuerhunde.com" style="text-decoration:none;color:${MAIL.ink};">
        <img src="${MAIL.logo()}" alt="Ein Herz für Hunde" width="34" height="32" style="width:34px;height:32px;border:0;vertical-align:middle;">
        <span style="display:inline-block;vertical-align:middle;margin-left:10px;font-family:${f};font-size:16px;font-weight:700;color:${MAIL.ink};">Ein Herz für Hunde</span>
      </a>
    </div>
    <div style="background:${MAIL.card};border-radius:0 0 18px 18px;padding:26px 28px 22px;border:1px solid ${MAIL.line};border-top:0;">
      ${title ? `<h1 style="font-family:${f};font-size:30px;line-height:1.2;letter-spacing:-.02em;color:${MAIL.ink};margin:0 0 18px;font-weight:700;text-align:center;">${title}</h1>` : ''}
      <div style="font-family:${f};color:${MAIL.ink};font-size:16px;line-height:1.6;text-align:center;">${body}</div>
      <div style="height:4px;width:56px;background:${MAIL.red};border-radius:2px;margin:28px 0 16px;"></div>
      <p style="font-family:${f};color:${MAIL.soft};font-size:12.5px;margin:0;line-height:1.6;">
        <b style="color:${MAIL.ink};">Ein Herz für Hunde</b> · Muttendorf 18d, 8143 Dobl-Zwaring, Österreich · ZVR 1111221788<br>
        ${note}${note ? '<br>' : ''}
        <a href="https://einherzfuerhunde.com" style="color:${MAIL.red};font-weight:700;text-decoration:none;">einherzfuerhunde.com</a></p>
    </div>
  </div>
</div></body></html>`;
}
