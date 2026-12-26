/**
 * Browser check of a built site: pages hydrate without errors, comments load
 * from a mocked Mastodon API, the failure path links out, and the reply form
 * opens the reader's server. Run after `npm run example`:
 *   node test/browser.mjs dist/example /news/
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const [root = 'dist/example', base = '/news/'] = process.argv.slice(2);
const dir = resolve(root);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.xml': 'application/xml' };

const server = createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://x').pathname);
  if (!path.startsWith(base)) return response.writeHead(404).end();
  let file = join(dir, path.slice(base.length));
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    response.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
    response.end(await readFile(file));
  } catch {
    response.writeHead(404).end('not found');
  }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;

const reply = (id, parent, account, extra = {}) => ({
  id,
  uri: `https://mastodon.social/users/${account.username}/statuses/${id}`,
  url: `https://mastodon.social/@${account.username}/${id}`,
  in_reply_to_id: parent,
  visibility: 'public',
  created_at: `2026-11-02T10:0${id.slice(-1)}:00Z`,
  content: `<p>Reply ${id}<script>window.pwned = true</script><img src=x onerror="window.pwned = true"></p>`,
  account,
  emojis: [],
  media_attachments: [],
  ...extra,
});
const author = {
  id: 'a1',
  username: 'example',
  acct: 'example',
  display_name: 'Example',
  url: 'https://mastodon.social/@example',
};
const reader = {
  id: 'r1',
  username: 'reader',
  acct: 'reader@other.social',
  display_name: 'Reader',
  url: 'https://other.social/@reader',
};

const browser = await chromium.launch();
const failures = [];
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (error) => failures.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) {
      failures.push(`console: ${message.text()}`);
    }
  });
  let failApi = false;
  await context.route('https://mastodon.social/api/v1/statuses/**', (route) => {
    if (failApi) return route.fulfill({ status: 401, body: '{}' });
    const url = route.request().url();
    // Replies to whichever toot is asked for (front matter or found at runtime).
    const root = /\/statuses\/(\d+)/.exec(url)[1];
    const body = url.endsWith('/context')
      ? {
          ancestors: [],
          descendants: [
            reply('1001', root, reader),
            reply('1002', '1001', author),
            reply('1003', root, reader, { visibility: 'direct' }),
          ],
        }
      : reply(root, null, author);
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });

  // The site account's public toots: one links the third post (no front matter).
  const thirdToot = {
    id: '5005',
    uri: 'https://mastodon.social/users/example/statuses/5005',
    url: 'https://mastodon.social/@example/5005',
    created_at: '2026-11-03T12:00:00Z',
    content: '<p>A third post <a href="https://example.com/news/posts/third/">example.com/news/posts/third/</a></p>',
    card: null,
  };
  const accountToots = [thirdToot];
  await context.route('https://mastodon.social/api/v1/accounts/lookup?**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'a1' }) }),
  );
  await context.route('https://mastodon.social/api/v1/accounts/a1/statuses?**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(accountToots) }),
  );
  const published = [];
  await context.route('https://mastodon.social/api/v1/statuses', (route) => {
    const request = route.request();
    published.push({ headers: request.headers(), body: JSON.parse(request.postData()) });
    const toot = {
      id: '6006',
      uri: 'https://mastodon.social/users/example/statuses/6006',
      url: 'https://mastodon.social/@example/6006',
      created_at: '2026-11-07T12:00:00Z',
      content: `<p>${JSON.parse(request.postData()).status}</p>`,
      card: null,
    };
    accountToots.unshift(toot);
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(toot) });
  });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });

  // GoatCounter: the site's own count.js (stubbed), one count per page.
  const countScripts = [];
  await context.route(`${origin}${base}count.js`, (route) => {
    countScripts.push(route.request().url());
    return route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: 'window.__counts = window.__counts || []; window.goatcounter.count = (v) => window.__counts.push(v.path);',
    });
  });

  // Index and archive render and link with trailing slashes.
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(`${origin}${base}`);
  // A strict CSP ships as a meta tag, and the page is still styled under it
  // (no inline onload handler for the stylesheet). Violations would be console errors.
  assert.match(
    await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'),
    /script-src 'self';/,
  );
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.fb-topbar')).position === 'sticky');
  await page.waitForFunction(() => (window.__counts ?? []).length === 1);
  assert.deepEqual(await page.evaluate(() => window.__counts), [`${base}`]);
  assert.equal(await page.locator('script[data-goatcounter="https://example.goatcounter.com/count"]').count(), 1);
  // Opted out (the configured storage field is false): count.js is never fetched.
  await page.evaluate(() => localStorage.setItem('example_prefs', JSON.stringify({ analytics: false })));
  const before = countScripts.length;
  await page.goto(`${origin}${base}archive/`);
  await page.waitForLoadState('networkidle');
  assert.equal(countScripts.length, before);
  await page.evaluate(() => localStorage.removeItem('example_prefs'));
  await page.goto(`${origin}${base}`);
  // The top bar's cells sit over the body's columns: title over the left rail,
  // menu over the centre column, sign-in over the right rail.
  const box = (selector) => page.locator(selector).boundingBox();
  const [brand, nav, account, left, column, right] = await Promise.all(
    ['.fb-brand', '.fb-nav', '.fb-topbar-account', '.fb-rail-left', '.fb-column', '.fb-rail-right'].map(box),
  );
  assert.ok(Math.abs(brand.x - left.x) <= 1, `title over left rail: ${brand.x} vs ${left.x}`);
  assert.ok(Math.abs(nav.x - column.x) <= 1, `menu over column: ${nav.x} vs ${column.x}`);
  assert.ok(Math.abs(account.x + account.width - (right.x + right.width)) <= 1, 'sign-in over right rail');
  // The account handle is written once, with its @, and there is no engine credit yet.
  const footer = await page.locator('.fb-site-footer').innerText();
  assert.equal(footer.split('mastodon.social').length - 1, 1, footer);
  assert.match(footer, /@example@mastodon\.social/);
  assert.doesNotMatch(footer, /fediblog/);
  assert.equal(await page.locator('h1').innerText(), 'Example News');
  const hrefs = await page.locator('.fb-card-title a').evaluateAll((links) => links.map((a) => a.href));
  assert.ok(hrefs.length >= 1 && hrefs.every((href) => href.endsWith('/')), hrefs.join());
  await page.goto(`${origin}${base}archive/`);
  assert.equal(await page.locator('h1').innerText(), 'Archive');

  // A post with a thread: replies render nested, private ones are dropped, scripts are not run.
  await page.goto(`${origin}${base}posts/hello/`);
  await page.locator('.fb-thread .fb-reply').first().waitFor();
  assert.equal(await page.locator('.fb-reply').count(), 2);
  assert.equal(await page.locator('.fb-reply[data-depth="2"].fb-reply-author .fb-badge').innerText(), 'Author');
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.ok(new URL(page.url()).pathname.endsWith('/posts/hello/'), `URL kept its slash: ${page.url()}`);
  const skip = await page.locator('.fb-skip').getAttribute('href');
  assert.equal(skip, 'posts/hello/#fb-main');
  const mawkingbird = page.locator('a', { hasText: 'Reply in Mawkingbird' });
  assert.match(await mawkingbird.getAttribute('href'), /^https:\/\/mawkingbird\.com\/statuses\/anonymous-status\./);
  assert.match(await mawkingbird.getAttribute('rel'), /nofollow/);

  // Reply on your server: a bad server is explained; a good one opens authorize_interaction.
  await page.getByRole('button', { name: 'Reply on your server' }).click();
  await page.locator('#fb-server').fill('not a server');
  await page.getByRole('button', { name: 'Go' }).click();
  await page.locator('#fb-server[aria-invalid="true"]').waitFor();
  await page.locator('#fb-server').fill('@me@other.social');
  const popup = context.waitForEvent('page');
  await context.route('https://other.social/**', (route) => route.fulfill({ status: 200, body: 'ok' }));
  await page.getByRole('button', { name: 'Go' }).click();
  const opened = await popup;
  assert.equal(
    opened.url(),
    `https://other.social/authorize_interaction?uri=${encodeURIComponent('https://mastodon.social/@example/113497012345678901')}`,
  );
  await opened.close();

  // The next navigation must drop old credentials without clearing preferences.
  await page.evaluate(() => {
    localStorage.setItem('fediblog:session', '{}');
    localStorage.setItem('fediblog:apps', '{}');
    localStorage.setItem('unrelated', 'keep');
  });

  // Sign in with Mastodon (OAuth against a mocked other.social), then reply here.
  const me = {
    id: 'm1',
    username: 'me',
    acct: 'me',
    display_name: 'Me',
    url: 'https://other.social/@me',
    avatar_static: '',
  };
  const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const posts = [];
  await context.route('https://other.social/api/v1/apps', (route) =>
    route.fulfill(json({ client_id: 'cid', client_secret: 'sec' })),
  );
  await context.route('https://other.social/oauth/authorize?**', (route) => {
    const asked = new URL(route.request().url());
    assert.equal(asked.searchParams.get('scope'), 'read:accounts read:search write:statuses');
    const back = new URL(asked.searchParams.get('redirect_uri'));
    back.searchParams.set('code', 'the-code');
    back.searchParams.set('state', asked.searchParams.get('state'));
    return route.fulfill({ status: 302, headers: { location: back.href } });
  });
  await context.route('https://other.social/oauth/token', (route) => {
    assert.match(route.request().postData(), /code=the-code/);
    return route.fulfill(json({ access_token: 'tok' }));
  });
  await context.route('https://other.social/api/v1/accounts/verify_credentials', (route) => route.fulfill(json(me)));
  await context.route('https://other.social/api/v2/search?**', (route) =>
    route.fulfill(json({ statuses: [{ id: '777' }] })),
  );
  await context.route('https://other.social/api/v1/statuses', (route) => {
    assert.equal(route.request().headers().authorization, 'Bearer tok');
    posts.push(JSON.parse(route.request().postData()));
    return route.fulfill(json({ uri: 'x', url: 'https://other.social/@me/888' }));
  });
  await page.getByRole('button', { name: 'Sign in to reply' }).click();
  await page.locator('#fb-signin-server').fill('other.social');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL(/\/posts\/hello\/$/);
  await page.locator('[aria-label="Signed in as @me@other.social"]').waitFor();
  assert.deepEqual(
    await page.evaluate(() => [
      localStorage.getItem('fediblog:session'),
      localStorage.getItem('fediblog:apps'),
      localStorage.getItem('unrelated'),
      !!sessionStorage.getItem('fediblog:session'),
      !!sessionStorage.getItem('fediblog:apps'),
    ]),
    [null, null, 'keep', true, true],
  );
  const replyBox = page.getByLabel('Reply as @me@other.social');
  await page.waitForFunction(() =>
    document.querySelector('#fb-reply-text')?.value.startsWith('@example@mastodon.social'),
  );
  await replyBox.fill('@example@mastodon.social Lovely post.');
  await page.getByRole('button', { name: 'Post reply' }).click();
  await page.getByText('Posted.').waitFor();
  assert.deepEqual(posts.at(-1), {
    status: '@example@mastodon.social Lovely post.',
    in_reply_to_id: '777',
    visibility: 'public',
  });
  // Replying to one comment mentions its author instead.
  await page.locator('.fb-reply').first().getByRole('button', { name: 'Reply' }).click();
  await page.waitForFunction(() => document.querySelector('#fb-reply-text')?.value === '@reader@other.social ');
  // Anyone but the site account only comments: no publishing.
  await page.goto(`${origin}${base}publish/`);
  await page.getByText('Only @example@mastodon.social can publish here').waitFor();
  await page.getByText('You are signed in as @me@other.social').waitFor();
  await page.locator('.fb-account-pill').click();
  assert.equal(await page.getByRole('link', { name: 'Publish posts' }).count(), 0);
  await page.locator('.fb-account-pill').click();

  // Sign out, and the header offers sign-in again.
  await page.locator('.fb-account-pill').click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.locator('.fb-account summary', { hasText: 'Sign in' }).waitFor();

  assert.equal(await page.evaluate(() => sessionStorage.getItem('fediblog:apps')), null);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('fediblog:session')), null);

  // A stale or forged return to auth/ is refused; the page is not indexed or counted.
  const countsBeforeAuth = countScripts.length;
  await page.goto(`${origin}${base}auth/?code=x&state=forged`);
  await page.getByText('Sign-in did not finish').waitFor();
  assert.equal(countScripts.length, countsBeforeAuth);
  assert.equal(await page.locator('meta[name="robots"]').getAttribute('content'), 'noindex');

  // Not in the sitemap: the sign-in return page and the publishing desk.
  const sitemap = await (await fetch(`${origin}${base}sitemap.xml`)).text();
  assert.doesNotMatch(sitemap, /\/(auth|publish)\//);

  // A post without front matter finds the site account's toot and shows its comments.
  await page.goto(`${origin}${base}posts/third/`);
  await page.locator('.fb-comments a[href="https://mastodon.social/@example/5005"]').first().waitFor();
  await page.locator('.fb-thread .fb-reply').first().waitFor();
  assert.match(
    await page.locator('a', { hasText: 'Reply in Mawkingbird' }).getAttribute('href'),
    /^https:\/\/mawkingbird\.com\/statuses\/anonymous-status\./,
  );

  // The site account publishes: linked, found and unpublished posts, then a toot.
  await page.evaluate(() =>
    sessionStorage.setItem(
      'fediblog:session',
      JSON.stringify({
        origin: 'https://mastodon.social',
        token: 'owner-tok',
        handle: 'example@mastodon.social',
        displayName: 'Example',
        avatar: null,
        url: 'https://mastodon.social/@example',
      }),
    ),
  );
  await page.goto(`${origin}${base}publish/`);
  await page.locator('.fb-publish-row[data-state="unpublished"]').waitFor();
  const rowState = (slug) =>
    page
      .locator('.fb-publish-row')
      .filter({ has: page.locator(`a[href="posts/${slug}/"]`) })
      .getAttribute('data-state');
  assert.equal(await rowState('hello'), 'linked');
  assert.equal(await rowState('third'), 'found');
  assert.equal(await rowState('second'), 'unpublished');
  assert.equal(
    await page.locator('.fb-publish-row[data-state="found"] .fb-front-matter').innerText(),
    'mastodon: https://mastodon.social/@example/5005',
  );
  await page.locator('.fb-publish-row[data-state="found"]').getByRole('button', { name: 'Copy' }).click();
  await page.getByRole('button', { name: 'Copied' }).waitFor();
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    'mastodon: https://mastodon.social/@example/5005',
  );
  const toot = page.locator('#fb-toot-second');
  const defaultText = await toot.inputValue();
  assert.match(defaultText, /^A second post\n\n/);
  assert.match(defaultText, /https:\/\/example\.com\/news\/posts\/second\//);
  assert.match(defaultText, /#example #fediblog$/);
  await toot.fill(`${defaultText}\n\nEdited.`);
  await page.locator('.fb-account-pill').click();
  await page.getByRole('link', { name: 'Publish posts' }).waitFor();
  await page.locator('.fb-account-pill').click();
  await page.getByRole('button', { name: 'Publish' }).click();
  await page.locator('.fb-publish-row[data-state="found"] a[href="https://mastodon.social/@example/6006"]').waitFor();
  assert.equal(published.length, 1);
  assert.equal(published[0].headers['idempotency-key'], 'fediblog-second');
  assert.equal(published[0].headers.authorization, 'Bearer owner-tok');
  assert.deepEqual(published[0].body, { status: `${defaultText}\n\nEdited.`, visibility: 'public', language: 'en' });
  await page.evaluate(() => sessionStorage.removeItem('fediblog:session'));

  // A server that refuses anonymous reads: link out instead.
  failApi = true;
  await page.goto(`${origin}${base}posts/hello/`);
  await page.getByText('The replies could not be loaded here.').waitFor();

  // The post published above has comments at once: no rebuild, no front matter.
  failApi = false;
  await page.goto(`${origin}${base}posts/second/`);
  await page.locator('.fb-comments a[href="https://mastodon.social/@example/6006"]').first().waitFor();
  // With no toot for it at all, a post says comments open once it is shared.
  accountToots.splice(0);
  await page.goto(`${origin}${base}posts/second/`);
  await page.waitForLoadState('networkidle');
  await page.getByText('Comments open once this post is shared on Mastodon.').waitFor();
  assert.equal(await page.locator('.fb-thread').count(), 0);
  await page.goto(`${origin}${base}tags/announcements/`);
  assert.equal(await page.locator('.fb-card').count(), 3);

  // Without JavaScript, posts are complete and comments link to Mastodon.
  const noJs = await browser.newContext({ javaScriptEnabled: false });
  const plain = await noJs.newPage();
  await plain.goto(`${origin}${base}posts/hello/`);
  assert.match(await plain.locator('.fb-prose').innerText(), /replies to its Mastodon status/);
  assert.equal(await plain.getByText('Read the replies on Mastodon').count(), 1);
  await noJs.close();

  assert.deepEqual(failures, []);

  // Firefox, if installed: the frame and footer hydrate the same way.
  let firefox = null;
  try {
    firefox = await (await import('@playwright/test')).firefox.launch();
  } catch {
    console.log('fediblog browser check: Firefox not installed, skipped');
  }
  if (firefox) {
    const fx = await firefox.newPage();
    const fxErrors = [];
    fx.on('pageerror', (error) => fxErrors.push(error.message));
    await fx.goto(`${origin}${base}posts/second/`);
    await fx.waitForLoadState('networkidle');
    const fxFooter = await fx.locator('.fb-site-footer').innerText();
    assert.equal(fxFooter.split('mastodon.social').length - 1, 1, fxFooter);
    assert.deepEqual(fxErrors, []);
    await firefox.close();
  }
  console.log('fediblog browser check: passed');
} finally {
  await browser.close();
  server.close();
}
