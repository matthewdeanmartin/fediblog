import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildThread, emojify, escapeHtml, interactionUrl } from '../src/app/fediverse.ts';

const account = (id, extra = {}) => ({
  id,
  acct: `u${id}`,
  username: `u${id}`,
  display_name: `User ${id}`,
  url: `https://x.y/@u${id}`,
  ...extra,
});

const status = (id, parent, extra = {}) => ({
  id,
  uri: `https://x.y/users/u/statuses/${id}`,
  url: `https://x.y/@u/${id}`,
  in_reply_to_id: parent,
  visibility: 'public',
  created_at: new Date(Date.UTC(2026, 10, 1, 0, 0, Number(id))).toISOString(),
  content: `<p>reply ${id}</p>`,
  account: account('9'),
  ...extra,
});

test('orders replies depth-first, oldest first, with depth', () => {
  const thread = buildThread('1', [status('3', '1'), status('2', '1'), status('4', '2'), status('5', '4')]);
  assert.deepEqual(
    thread.map((r) => [r.id, r.depth]),
    [
      ['2', 1],
      ['4', 2],
      ['5', 3],
      ['3', 1],
    ],
  );
});

test('hidden and private replies take their own replies with them', () => {
  const thread = buildThread(
    '1',
    [
      status('2', '1'),
      status('3', '2'),
      status('4', '1', { visibility: 'private' }),
      status('5', '4'),
      status('6', '1'),
    ],
    { hidden: ['https://x.y/@u/2'] },
  );
  assert.deepEqual(
    thread.map((r) => r.id),
    ['6'],
  );
});

test('marks the author and caps the depth', () => {
  const ids = ['2', '3', '4', '5', '6', '7'];
  const chain = ids.map((id, i) => status(id, i ? ids[i - 1] : '1'));
  chain[0].account = account('42');
  const thread = buildThread('1', chain, { authorId: '42' });
  assert.equal(thread[0].byAuthor, true);
  assert.equal(thread[1].byAuthor, false);
  assert.equal(Math.max(...thread.map((r) => r.depth)), 4);
});

test('display names are escaped; custom emoji become images only in text', () => {
  const emojis = [{ shortcode: 'bird', url: 'https://x.y/bird.png' }];
  const [reply] = buildThread('1', [
    status('2', '1', {
      account: account('9', { display_name: '<b>Bob</b> :bird:', emojis }),
      content: '<p title=":bird:">hi :bird: :unknown:</p>',
      emojis,
      spoiler_text: 'cw :bird:',
      media_attachments: [{ id: 'm', type: 'image', url: 'https://x.y/m.png', description: 'A cat' }],
    }),
  ]);
  assert.match(reply.authorName, /^&lt;b&gt;Bob&lt;\/b&gt; <img class="fb-emoji" src="https:\/\/x\.y\/bird\.png"/);
  assert.equal(reply.content.split('<img').length, 2);
  assert.match(reply.content, /title=":bird:"/);
  assert.match(reply.content, /:unknown:/);
  assert.match(reply.spoiler, /^cw <img/);
  assert.deepEqual(reply.media, [{ url: 'https://x.y/m.png', label: 'A cat' }]);
  assert.equal(escapeHtml(`"'`), '&quot;&#39;');
  assert.equal(emojify('x', []), 'x');
});

test('interaction URL accepts a server, a URL or a handle', () => {
  const statusUrl = 'https://mastodon.social/@mawkingbird/1';
  const expected = `https://example.social/authorize_interaction?uri=${encodeURIComponent(statusUrl)}`;
  for (const input of ['example.social', ' https://Example.social/ ', '@me@example.social', 'me@example.social']) {
    assert.equal(interactionUrl(input, statusUrl), expected, input);
  }
  for (const input of ['', 'localhost', 'not a server', 'javascript:alert(1)']) {
    assert.equal(interactionUrl(input, statusUrl), null, input);
  }
});

test('server host from a name, URL or handle', async () => {
  const { serverHost } = await import('../src/app/fediverse.ts');
  assert.equal(serverHost(' https://Example.social/about '), 'example.social');
  assert.equal(serverHost('@me@example.social'), 'example.social');
  assert.equal(serverHost('localhost'), null);
});

test('authorize URL asks only for what replying needs', async () => {
  const { authorizeUrl, SCOPES } = await import('../src/app/fediverse.ts');
  const url = new URL(authorizeUrl('https://example.social', 'cid', 'https://site.test/news/auth/', 'st8'));
  assert.equal(url.origin + url.pathname, 'https://example.social/oauth/authorize');
  assert.equal(url.searchParams.get('client_id'), 'cid');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://site.test/news/auth/');
  assert.equal(url.searchParams.get('state'), 'st8');
  assert.equal(url.searchParams.get('scope'), SCOPES);
  assert.equal(SCOPES, 'read:accounts read:search write:statuses');
});

test('full handles and safe return addresses', async () => {
  const { fullHandle, safeReturn } = await import('../src/app/fediverse.ts');
  assert.equal(fullHandle('me', 'https://example.social'), 'me@example.social');
  assert.equal(fullHandle('me@elsewhere.test', 'https://example.social'), 'me@elsewhere.test');
  const home = 'https://site.test/news/';
  assert.equal(safeReturn('https://site.test/news/posts/a/', home), 'https://site.test/news/posts/a/');
  assert.equal(safeReturn('https://evil.test/', home), home);
  assert.equal(safeReturn(undefined, home), home);
});

test('the owner is the site account, whatever the case or leading @', async () => {
  const { isOwner } = await import('../src/app/fediverse.ts');
  assert.equal(isOwner('Mawkingbird@mastodon.social', '@mawkingbird@mastodon.social'), true);
  assert.equal(isOwner('mistersql@mastodon.social', '@mawkingbird@mastodon.social'), false);
  assert.equal(isOwner(null, '@mawkingbird@mastodon.social'), false);
  assert.equal(isOwner('me@x.y', null), false);
});

test('toot text fills the template and drops empty gaps', async () => {
  const { tootText } = await import('../src/app/fediverse.ts');
  const post = {
    title: 'T',
    description: 'D',
    url: 'https://x.y/news/posts/t/',
    hashtags: ['mawkingbird', 'mastodonClient'],
  };
  assert.equal(
    tootText('{title}\n\n{description}\n\n{url}\n\n{hashtags}', post),
    'T\n\nD\n\nhttps://x.y/news/posts/t/\n\n#mawkingbird #mastodonClient',
  );
  assert.equal(
    tootText('{title}\n\n{hashtags}\n\n\n{url}', { ...post, hashtags: [] }),
    'T\n\nhttps://x.y/news/posts/t/',
  );
});

test('toot length counts links as 23 and mentions without their domain', async () => {
  const { tootLength } = await import('../src/app/fediverse.ts');
  assert.equal(tootLength('see https://example.com/a/very/long/path/that/goes/on/'), 4 + 23);
  assert.equal(tootLength('@me@example.social hi'), '@me hi'.length);
});

test('finds the toot that links a post', async () => {
  const { linksTo } = await import('../src/app/fediverse.ts');
  const url = 'https://mawkingbird.com/news/posts/a/';
  assert.equal(linksTo({ card: { url: 'https://mawkingbird.com/news/posts/a' } }, url), true);
  assert.equal(linksTo({ content: '<p><a href="http://mawkingbird.com/news/posts/a/?utm=x">x</a></p>' }, url), true);
  assert.equal(linksTo({ content: '<p>mawkingbird.com/news/posts/a</p>' }, url), true);
  assert.equal(linksTo({ content: '<a href="https://mawkingbird.com/news/posts/ab/">x</a>' }, url), false);
  assert.equal(linksTo({}, url), false);
});

test('front matter line and the runtime Mawkingbird link', async () => {
  const { frontMatterLine, mawkingbirdLink } = await import('../src/app/fediverse.ts');
  const { mawkingbirdStatusLink } = await import('../lib/mastodon.mjs');
  assert.equal(frontMatterLine('https://m.s/@a/1'), 'mastodon: https://m.s/@a/1');
  const thread = { server: 'https://mastodon.social', id: '42', url: 'https://mastodon.social/@mawkingbird/42' };
  // Same address the build makes for front matter toots.
  assert.equal(mawkingbirdLink(thread), mawkingbirdStatusLink(thread));
});

test("a post has its real address, this build's and the previews'", async () => {
  const { postAddresses, linksTo } = await import('../src/app/fediverse.ts');
  const site = {
    canonicalUrl: 'https://x.y/news/',
    url: 'https://x.y/canary/news/',
    previewUrls: ['https://x.y/canary/news/', 'https://x.y/test/news/'],
  };
  const addresses = postAddresses('posts/a/', site);
  assert.deepEqual(addresses, [
    'https://x.y/news/posts/a/',
    'https://x.y/canary/news/posts/a/',
    'https://x.y/test/news/posts/a/',
  ]);
  assert.equal(linksTo({ card: { url: 'https://x.y/test/news/posts/a/' } }, addresses), true);
  assert.equal(linksTo({ card: { url: 'https://x.y/other/posts/a/' } }, addresses), false);
});
