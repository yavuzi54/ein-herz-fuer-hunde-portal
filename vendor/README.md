# portal/vendor

Pinned copies of the three libraries the portal loads, served by the portal itself (security review 20 Dec 2026).
Before, they came from jsDelivr: `supabase-js` even as `@2` (any future 2.x, unchecked) while the admin password is in memory.
Same origin, so no other company sees visitors and no integrity attribute is needed. `vercel.json` caches them for a year,
so a new version must get a new file name.

| File | Package | Source | SHA-256 |
|---|---|---|---|
| `supabase-js-2.120.1.js` | `@supabase/supabase-js` 2.120.1 (MIT) | npm tarball, `dist/umd/supabase.js` | `cd6b2c20154d569a06b18f3e73493db0e2d59b2ae44dd8317a046a8613ca5246` |
| `pdf-lib-1.17.1.min.js` | `pdf-lib` 1.17.1 (MIT) | npm tarball, `dist/pdf-lib.min.js` | `0f9a5cad07941f0826586c94e089d89b918c46e5c17cf2d5a3c6f666e3bc694f` |
| `qrcode-generator-1.4.4.js` | `qrcode-generator` 1.4.4 (MIT) | npm tarball, `qrcode.js` | `18ae399f81182bc9de916e9c77b195df20cc58d6f2d55a62b085a299f1bf1780` |

Update: download the npm tarball (`https://registry.npmjs.org/<pkg>/-/<name>-<version>.tgz`), copy the file under a new
name with the version, change the `vendor/…` link in `index.html` (and the list in `app/scripts/build-www.mjs`), test.
