// Cloudflare Worker for zoisocial.com.
//
// Serves two things off the domain that Universal Links require:
//   1. GET /.well-known/apple-app-site-association  → the AASA file (JSON, no redirect),
//      which tells iOS that this domain is allowed to open the Zoi app.
//   2. GET /user/<uuid>                             → a share landing page. If the app is
//      installed, iOS intercepts and opens it (Universal Link) before this HTML loads;
//      otherwise the page shows a fallback. This replaces the old Supabase `link` function.
//
// It also serves the two pages App Store Review requires a URL for:
//   3. GET /privacy  → the privacy policy (required listing field)
//   4. GET /support  → the support page (required listing field)
// The policy HTML is imported from docs/ rather than duplicated here, so the hosted page
// and the repo copy can't drift. wrangler.toml's Text rule is what makes that import work.
//
// Deploy: see cloudflare/README.md. App ID = <Apple Team ID>.<bundle id>.

import PRIVACY_HTML from '../docs/privacy-policy.html';

const APP_ID = '39AY5ML2YA.app.zoi.mobile';

// Where users reach a human. Change in one place if this ever moves to
// support@zoisocial.com (Cloudflare Email Routing — see README).
const SUPPORT_EMAIL = 'rushil.modali@gmail.com';

// Apple App Site Association. `components` scopes which paths open the app — only share
// links (/user/*) do, so the AASA file and any future web-only pages don't hijack Safari.
const AASA = {
  applinks: {
    details: [
      {
        appIDs: [APP_ID],
        components: [{ '/': '/user/*', comment: 'User profile share links' }],
      },
    ],
  },
};

const USER_PATH = /^\/user\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

function landingPage(userId) {
  const deepLink = `zoi://user/${userId}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Zoi — Rank what you do. Share your taste.</title>
<style>
  body { margin:0; font-family:-apple-system,system-ui,sans-serif; background:#FAF6EF;
         color:#1F1B16; display:flex; min-height:100vh; align-items:center; justify-content:center; }
  main { text-align:center; padding:32px; max-width:420px; }
  h1 { font-size:40px; letter-spacing:-1px; margin:0 0 8px; color:#0E7C9D; }
  p { color:#6B6459; line-height:1.5; margin:0 0 24px; }
  a.btn { display:inline-block; background:#0E7C9D; color:#fff; text-decoration:none;
          padding:14px 28px; border-radius:12px; font-weight:600; }
  .hint { font-size:13px; margin-top:24px; }
</style>
</head>
<body>
<main>
  <h1>Zoi</h1>
  <p>Someone shared their taste with you.<br>Rank what you do. Share your taste.</p>
  <a class="btn" href="${deepLink}">Open in Zoi</a>
  <p class="hint">Don&rsquo;t have Zoi yet? It&rsquo;s in early access &mdash; ask your friend for an invite.</p>
</main>
<script>
  // If the app is installed, the Universal Link already opened it before this loaded.
  // Otherwise this scheme attempt is a silent no-op and the fallback above stays.
  window.location.href = ${JSON.stringify(deepLink)};
</script>
</body>
</html>`;
}

function supportPage() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Zoi &mdash; Support</title>
<style>
  body { margin:0; background:#FAF6EF; color:#1F1B16; line-height:1.6;
         font-family:-apple-system,system-ui,Segoe UI,Roboto,sans-serif; }
  main { max-width:620px; margin:0 auto; padding:48px 24px 96px; }
  h1 { font-size:34px; letter-spacing:-0.5px; margin:0 0 4px; }
  h2 { font-size:20px; margin:36px 0 8px; color:#0E7C9D; }
  a { color:#0E7C9D; }
  .muted { color:#6B6459; }
  dt { font-weight:600; margin-top:16px; }
  dd { margin:4px 0 0; color:#1F1B16; }
</style>
</head>
<body>
<main>
  <h1>Zoi Support</h1>
  <p class="muted">Rank what you do. Share your taste.</p>

  <h2>Contact us</h2>
  <p>Questions, bug reports, feature requests, or anything else &mdash; email
     <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>. Zoi is built by an
     independent developer, and every message is read by a person.</p>

  <h2>Common questions</h2>
  <dl>
    <dt>I can&rsquo;t get my login code.</dt>
    <dd>Zoi signs you in with a one-time code sent by SMS. Check that the number you
        entered is correct and that you have signal, then request a new code. If it still
        doesn&rsquo;t arrive, email us with the number you&rsquo;re trying to use.</dd>

    <dt>How do I delete my account?</dt>
    <dd>You can delete your account and all of its data from inside the app, under your
        profile. If you can&rsquo;t sign in, email us and we&rsquo;ll remove it for you.</dd>

    <dt>How do I report content or block someone?</dt>
    <dd>Open the experience or profile in question and use the report option there, or
        email us at <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>. We review
        every report.</dd>

    <dt>Who can see what I post?</dt>
    <dd>Your profile, ranked experiences, and trips are visible to other signed-in Zoi
        users. Your wishlist is private to you. See the
        <a href="/privacy">Privacy Policy</a> for details.</dd>
  </dl>

  <h2>Privacy</h2>
  <p>Read the <a href="/privacy">Privacy Policy</a>.</p>
</main>
</body>
</html>`;
}

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);

    if (pathname === '/.well-known/apple-app-site-association') {
      return new Response(JSON.stringify(AASA), {
        headers: { 'content-type': 'application/json' },
      });
    }

    if (pathname === '/privacy' || pathname === '/privacy/' || pathname === '/privacy-policy') {
      return new Response(PRIVACY_HTML, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'public, max-age=3600',
        },
      });
    }

    if (pathname === '/support' || pathname === '/support/') {
      return new Response(supportPage(), {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'public, max-age=3600',
        },
      });
    }

    const match = pathname.match(USER_PATH);
    if (match) {
      return new Response(landingPage(match[1]), {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'public, max-age=300',
        },
      });
    }

    // Root / anything else → a minimal home page.
    return new Response(
      `<!doctype html><meta charset="utf-8"><title>Zoi</title>` +
      `<body style="font-family:-apple-system,system-ui,sans-serif;background:#FAF6EF;color:#1F1B16;` +
      `display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center">` +
      `<div><h1 style="color:#0E7C9D">Zoi</h1><p style="color:#6B6459">Rank what you do. Share your taste.</p>` +
      `<p style="color:#6B6459;font-size:14px"><a style="color:#0E7C9D" href="/privacy">Privacy</a>` +
      ` &middot; <a style="color:#0E7C9D" href="/support">Support</a></p></div>`,
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    );
  },
};
