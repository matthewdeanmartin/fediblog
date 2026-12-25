import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { finishPage } from '../lib/build.mjs';
import { addMastodonLine, linkPosts } from '../lib/link.mjs';

test('adds the mastodon line last in front matter and keeps the rest byte for byte', () => {
  const lf = '---\ntitle: "A: b"\ntags: [X]\n---\nBody\n---\nnot front matter\n';
  assert.equal(
    addMastodonLine(lf, 'https://m.s/@a/1'),
    '---\ntitle: "A: b"\ntags: [X]\nmastodon: https://m.s/@a/1\n---\nBody\n---\nnot front matter\n',
  );
  const crlf = '---\r\ntitle: A\r\n---\r\nBody\r\n';
  assert.equal(addMastodonLine(crlf, 'u'), '---\r\ntitle: A\r\nmastodon: u\r\n---\r\nBody\r\n');
  assert.throws(() => addMastodonLine('no front matter', 'u'), /front matter/);
});

function site(posts) {
  const root = mkdtempSync(join(tmpdir(), 'fediblog-link-'));
  mkdirSync(join(root, 'posts'));
  for (const [name, text] of Object.entries(posts)) writeFileSync(join(root, 'posts', name), text);
  writeFileSync(
    join(root, 'fediblog.config.json'),
    JSON.stringify({
      title: 'T',
      description: 'D',
      url: 'https://ex.test/news/',
      previews: ['https://ex.test/canary/news/'],
      mastodon: '@news@m.test',
    }),
  );
  return root;
}

function fakeMastodon(toots) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const body = url.includes('/accounts/lookup') ? { id: '9' } : toots;
    return { ok: true, status: 200, json: async () => body };
  };
  return { fetchImpl, calls };
}

test('links each published post to the oldest toot that links it', async () => {
  const root = site({
    '2026-11-01-a.md': '---\ntitle: A\ndescription: d\ndate: 2026-11-01\n---\nA\n',
    '2026-11-02-b.md': '---\ntitle: B\ndescription: d\ndate: 2026-11-02\n---\nB\n',
    '2026-11-03-c.md': '---\ntitle: C\ndescription: d\ndate: 2026-11-03\nmastodon: https://m.test/@news/1\n---\n',
    '2026-11-04-d.md': '---\ntitle: D\ndescription: d\ndate: 2026-11-04\ndraft: true\n---\n',
  });
  const { fetchImpl, calls } = fakeMastodon([
    { id: '30', url: 'https://m.test/@news/30', content: '<a href="https://ex.test/news/posts/a/">again</a>' },
    { id: '20', url: 'https://m.test/@news/20', content: '<a href="https://ex.test/news/posts/a/">A</a>' },
    { id: '10', url: 'https://m.test/@news/10', content: '<a href="https://ex.test/news/posts/d/">D</a>' },
    { id: '5', url: 'https://m.test/@news/5', card: { url: 'https://ex.test/canary/news/posts/b/' } },
  ]);
  const config = join(root, 'fediblog.config.json');
  const dry = await linkPosts(config, { dryRun: true, fetchImpl });
  // b was tooted from the canary preview; that counts too.
  assert.deepEqual(dry, {
    linked: [
      { post: '2026-11-01-a.md', toot: 'https://m.test/@news/20' },
      { post: '2026-11-02-b.md', toot: 'https://m.test/@news/5' },
    ],
    unlinked: [],
  });
  assert.doesNotMatch(readFileSync(join(root, 'posts', '2026-11-01-a.md'), 'utf8'), /mastodon:/);
  await linkPosts(config, { fetchImpl });
  assert.match(
    readFileSync(join(root, 'posts', '2026-11-01-a.md'), 'utf8'),
    /\nmastodon: https:\/\/m\.test\/@news\/20\n---\n/,
  );
  assert.ok(calls[0].startsWith('https://m.test/api/v1/accounts/lookup?acct=news'));
  // Nothing left to look up: no network at all.
  const again = fakeMastodon([]);
  const rest = site({
    'x.md': '---\ntitle: X\ndescription: d\ndate: 2026-11-01\nmastodon: https://m.test/@news/1\n---\n',
  });
  assert.deepEqual(await linkPosts(join(rest, 'fediblog.config.json'), { fetchImpl: again.fetchImpl }), {
    linked: [],
    unlinked: [],
  });
  assert.equal(again.calls.length, 0);
});

test('pages are wrapped in Cloudflare email_off markers outside the app root', () => {
  const html =
    '<html><head><meta name="generator" content="fediblog"></head><body class="x"><fb-root>@me@example.social</fb-root></body></html>';
  const done = finishPage(html);
  assert.match(
    done,
    /<body class="x"><!--email_off--><fb-root>@me@example\.social<\/fb-root><!--\/email_off--><\/body>/,
  );
  assert.match(done, /<link rel="stylesheet" href="theme\.css">/);
  assert.throws(() => finishPage('<body></body>'), /generator/);
  assert.doesNotMatch(done, /Content-Security-Policy/);
  const withCsp = finishPage(html, 'page', "script-src 'self'");
  assert.match(withCsp, /<meta http-equiv="Content-Security-Policy" content="script-src 'self'">/);
});
