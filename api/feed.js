import { rpc, thumbOf, PORTAL_PAGE } from './_lib.js';

// Public read endpoint for the website strip "Neu aus Bihać": the latest published public posts.
// GET /api/feed?limit=3 -> { posts: [{ id, title, text, photo, focus, date, url, instagram }] }  (focus = cover crop, SQL 66)
// Cached at Vercel's edge for 10 minutes, so visitors do not hit Supabase.
// The website's CSP only allows images from the Supabase host, so other links (old dog photos) are left out.
function storagePhoto(u) {
  const base = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  return u && base.startsWith('https://') && String(u).startsWith(base + '/storage/') ? thumbOf(u) : null;
}

// Cover of a news card (SQL 64), the same rule as the portal (postCover) and the app: the picture the team picked,
// else the first real photo, never a video frame; only a post with nothing but videos shows its first poster.
export function postCover(p) {
  if (p.cover) return p.cover;
  const photos = (p.photos || []).filter(Boolean);
  const videos = (p.videos || []).filter(Boolean).length ? (p.videos || []).filter(Boolean) : (p.video_url ? [p.video_url] : []);
  const igCover = v => { const m = p.source === 'instagram' && String(v).match(/\/(ig\/[^/]+)\.mp4$/); return m ? photos.find(u => u.endsWith('/' + m[1] + '.jpg')) : null; };
  const posters = videos.map((v, i) => igCover(v) || photos[i]).filter(Boolean);
  return photos.find(u => !posters.includes(u)) || posters[0] || null;
}

import { pushHandler } from './_push.js';
import { translateHandler } from './_translate.js';
export const config = { maxDuration: 60 };   // for action=push + action=translate

export default async function handler(req, res) {
  // push sending lives here because the Vercel Hobby plan allows only 12 functions (see _push.js)
  if ((req.query || {}).action === 'push' && req.method === 'POST') return pushHandler(req, res);
  // team chat "Übersetzen" in the app (SQL 51, _translate.js)
  if ((req.query || {}).action === 'translate') return translateHandler(req, res);
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') { res.setHeader('Access-Control-Allow-Methods', 'GET'); return res.status(204).end(); }
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const limit = Math.min(Math.max(parseInt((req.query || {}).limit, 10) || 3, 1), 12);
  try {
    const rows = (await rpc('feed_list', { p_token: '', p_before: null, p_limit: limit, p_dog: null, p_mine: false })) || [];
    const posts = rows.map(p => {
      const text = String(p.body || '');
      return {
        id: p.id, title: p.title || '',
        text: text.length > 220 ? text.slice(0, 220).replace(/\s+\S*$/, '') + ' …' : text,
        photo: storagePhoto(postCover(p)),
        focus: /^\d{1,3}% \d{1,3}%( f?[1-3](\.\d{1,2})?)?$/.test(String(p.cover_focus || '')) ? p.cover_focus : null,   // SQL 66 crop ("x% y% z" zoom in, "x% y% fS" zoomed out)
        date: p.published_at, url: `${PORTAL_PAGE}?view=aus-bihac&beitrag=${p.id}`, instagram: p.permalink || null
      };
    });
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
    return res.status(200).json({ posts });
  } catch (e) {
    console.error('feed', e.message);
    return res.status(500).json({ posts: [] });
  }
}
