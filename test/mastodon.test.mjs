import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mawkingbirdStatusLink, parseHandle, parseStatusUrl } from '../lib/mastodon.mjs';

test('parses web and ActivityPub status URLs', () => {
  assert.deepEqual(parseStatusUrl('https://mastodon.social/@mawkingbird/113497012345678901'), {
    server: 'https://mastodon.social',
    id: '113497012345678901',
    url: 'https://mastodon.social/@mawkingbird/113497012345678901',
  });
  assert.equal(parseStatusUrl('https://example.social/users/me/statuses/42').id, '42');
});

test('rejects URLs that are not a status', () => {
  for (const value of ['', 'nope', 'ftp://a.b/@x/1', 'https://mastodon.social/@x', 'https://a.b/@x/abc']) {
    assert.equal(parseStatusUrl(value), null, value);
  }
});

test('parses handles', () => {
  assert.deepEqual(parseHandle('@mawkingbird@mastodon.social'), {
    user: 'mawkingbird',
    host: 'mastodon.social',
  });
  assert.equal(parseHandle('mawkingbird'), null);
});

test('Mawkingbird link carries the server, id and original URL', () => {
  const status = parseStatusUrl('https://mastodon.social/@mawkingbird/113497012345678901');
  const link = mawkingbirdStatusLink(status);
  assert.match(link, /^https:\/\/mawkingbird\.com\/statuses\/anonymous-status\.[A-Za-z0-9_-]+$/);
  const encoded = link.split('anonymous-status.')[1].replace(/-/g, '+').replace(/_/g, '/');
  assert.deepEqual(JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')), {
    server: 'https://mastodon.social',
    id: '113497012345678901',
    originalUrl: 'https://mastodon.social/@mawkingbird/113497012345678901',
  });
});

test('the CLI and the browser match toots to posts the same way', async () => {
  const { linksTo: cli } = await import('../lib/mastodon.mjs');
  const { linksTo: browser } = await import('../src/app/fediverse.ts');
  const url = 'https://mawkingbird.com/news/posts/a/';
  const cases = [
    { card: { url: 'https://mawkingbird.com/news/posts/a' } },
    { content: '<p><a href="http://mawkingbird.com/news/posts/a/?utm=x">x</a></p>' },
    { content: '<p>mawkingbird.com/news/posts/a</p>' },
    { content: '<a href="https://mawkingbird.com/news/posts/ab/">x</a>' },
    { content: '<p>see mawkingbird.com/news/posts/ab/ too</p>' },
    { content: '<p>see https://mawkingbird.com/news/posts/a/.</p>' },
    { content: '<p>mawkingbird.com/news/posts/a…</p>' },
    {},
  ];
  const expected = [true, true, true, false, false, true, true, false];
  assert.deepEqual(
    cases.map((status) => cli(status, url)),
    expected,
  );
  for (const status of cases) assert.equal(cli(status, url), browser(status, url), JSON.stringify(status));
});
