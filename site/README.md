# Radon's website

The public website, laid out like the 2017 site: games, catalog, profiles,
friends, messages, groups, forum, avatar, trades, settings, Create, download
and help. It runs on Cloudflare Pages at `www.rbx2017.com`. The bare
`rbx2017.com` stays on the VPS for the game server, and the VPS sends
browsers that open `https://rbx2017.com/` to `www`.

- `public/`: the pages, `css/site.css`, and the scripts. `js/site.js` is
  loaded everywhere (header, left column, dialogs, helpers as `window.Rbx`);
  each page adds its own (`games.js`, `catalog.js`, `people.js`...). Our own
  code and art, no Roblox files. The logo's pictures and icons come from
  `tools/build-logo.py`.
- `shell.mjs`: writes the shared head, header, left column and footer into
  every page. Change them there, then run it and `stamp.mjs`.
- `functions/`: Pages Functions. `/api/*` serves the game list, game pages,
  thumbnails, badge and pass icons, and the newest launcher release.
  `/games/<id>` serves the game page. `/download/latest` sends you to the
  newest installer on GitHub.
- `lib/edge.js`: shared by the functions. Answers are trimmed to what the
  pages show (no player names) and cached at Cloudflare's edge. Each edge
  location asks the game server about once per cache period, however many
  people visit. While the game server is down, the site shows the last game
  list it got.
- `lib/account.js`: logging in and signing up (the launcher's accounts, on
  the game server), and the signed-in pages: `/home` with your friends and
  R$, and R$ with your name in the header. The session is an HttpOnly
  cookie. These answers are each visitor's own, so they aren't cached.
- `lib/catalog.js`: the catalog's search (`/api/catalog/search`), passed on
  to the game server's `lib/catalogsearch.js`: 2017's categories, filters,
  sorts and numbered pages over an index of Roblox's catalog that the game
  server fills by itself. Signed-out answers are kept at the edge for 5
  minutes.
- Develop (`develop.html`, `js/develop*.js`, `css/develop.css`): 2017's
  Develop page. `lib/creator.js` brings your games, passes, badges and
  revenue, `lib/store.js` what players upload. `js/develop.js` is the page
  and a game's own pages, `js/develop-creations.js` the lists and upload
  forms, `js/develop-worn.js` the figure that wears a picture before it is
  uploaded. The Library is `develop/library.html`, an item of it
  `library-item.html` (`/library/<id>`, by `functions/library/`), changing
  one `develop/configure.html`.
- `img/shirt-template.png` and `img/pants-template.png`: our own drawings of
  where the 2017 client reads each side of the body from, 585 x 559.
- Ads: `/api/ads` hands out the banners made on the /manage page. A page
  without one keeps no empty space. `ADS_CLIENT` is a switched-off hook for
  an outside ad network (`js/site.js`): nothing from outside loads unless it
  is set, a loader is written and the CSP in `public/_headers` allows it.
- Themes: `js/theme.js` (in every page's `<head>`) puts the chosen look on
  `<html>` before anything draws; `css/site.css` is drawn from the same
  custom properties as the launcher's themes, so a theme pack works in
  both. Settings > Theme imports packs (`js/themepack.js` is the launcher's
  checker: CSS and pictures only), keeps them in the browser and has a small
  editor. `?theme=default` puts the default look back.

## Try it locally

```
node site/dev-server.mjs
```

Then open http://localhost:8788. It uses the live game server
(`GAME_SERVER=https://... node site/dev-server.mjs` for another one). There
is no edge cache locally.

## Set up Cloudflare Pages (once)

1. In the Cloudflare dashboard, open Workers & Pages, then Create, Pages,
   Connect to Git, and pick the `rbx2017-launcher` repository.
2. Build settings: framework preset None, build command empty, build output
   directory `public`, root directory `site`. Under build watch paths,
   include `site/*` so launcher commits don't redeploy the site.
3. Deploy. Check the `*.pages.dev` address it gives you.
4. In the project's Custom domains, add `www.rbx2017.com`. Cloudflare adds
   the DNS record itself.
5. Once `https://www.rbx2017.com` works, add the redirects on the VPS (as
   root). They must be permanent (301), or Google keeps the bare address as
   the main one. The icon one lets search results for the bare address
   show the icon:

   ```
   sed -i 's|^\(rbx2017.com.*{\)$|\1\n\tredir / https://www.rbx2017.com/ 301\n\tredir /favicon.ico https://www.rbx2017.com/favicon.ico 301|' /etc/caddy/Caddyfile
   caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
   ```

   Running `tools/vps/setup-vps.sh` again later needs
   `--site https://www.rbx2017.com` to keep the redirect.

The live site deploys from the `site-live` branch (Settings, Builds, Branch
control: production branch `site-live`, preview deployments None), so
pushes to `main` don't change it. It goes out with a release:

```
node site/shell.mjs
node site/stamp.mjs
git push origin main:site-live
```

`stamp.mjs` gives the pages' stylesheet and script links a version from
their contents (commit what it changes before pushing). Cloudflare lets
browsers keep those files for 4 hours, so without a new address visitors
would keep the old script after a release.

## Set up signing in (once)

1. The website key: on the game server's /manage page, open Server, then
   Website key, Show, Copy.
2. In the Cloudflare Pages project, open Settings, Variables and Secrets,
   and add `SITE_KEY` (type Secret) with that key. Without it, logins still
   work, but the game server's wrong-password limit counts everyone on the
   website as one visitor.
3. The human check on Sign Up (recommended): in the Cloudflare dashboard,
   open Turnstile, Add widget, hostname `www.rbx2017.com`, mode Managed.
   Add its Site Key as `TURNSTILE_SITE_KEY` (type Text) and its Secret Key
   as `TURNSTILE_SECRET` (type Secret). Without both, sign-ups skip it.
4. Variables apply to new deployments: open Deployments and retry the
   latest one.

Locally: `SITE_KEY=... GAME_SERVER=http://127.0.0.1:<port> node
site/dev-server.mjs`, with `DEV_CLIENT_IP=<a public IP>` to stand in for
the visitor address Cloudflare adds.

## Limits

The free plan allows 100,000 function requests a day. A first visit to the
home page uses about 30 (the list, votes and the game thumbnails), and
browsers keep thumbnails for a week. Static pages don't count. Every page
also asks `/api/me` (kept for 30 seconds in the tab); for signed-in
visitors that asks the game server twice, and `/home` adds their friends.
