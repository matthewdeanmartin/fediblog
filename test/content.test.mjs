import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ContentError, loadSite, splitFrontMatter, tagSlug } from '../lib/content.mjs';

function site(posts, config = {}) {
  const root = mkdtempSync(join(tmpdir(), 'fediblog-test-'));
  mkdirSync(join(root, 'posts'));
  for (const [name, text] of Object.entries(posts)) writeFileSync(join(root, 'posts', name), text);
  const file = join(root, 'fediblog.config.json');
  writeFileSync(file, JSON.stringify({ title: 'T', description: 'D', url: 'https://example.com/news', ...config }));
  return file;
}

const post = (fields, body = 'Body text.') =>
  `---\n${Object.entries(fields)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join('\n')}\n---\n${body}\n`;

test('loads posts newest first with slugs, tags and HTML', () => {
  const { manifest } = loadSite(
    site({
      '2026-11-01-first.md': post({
        title: 'First',
        description: 'd',
        date: '2026-11-01',
        tags: ['Release Notes'],
      }),
      '2026-11-03-second.md': post({ title: 'Second', description: 'd', date: '2026-11-03' }, '# Hi'),
    }),
  );
  assert.equal(manifest.site.url, 'https://example.com/news/');
  assert.equal(manifest.site.basePath, '/news/');
  assert.deepEqual(
    manifest.posts.map((p) => p.slug),
    ['second', 'first'],
  );
  assert.equal(manifest.posts[0].path, 'posts/second/');
  assert.match(manifest.posts[0].html, /<h1>Hi<\/h1>/);
  assert.deepEqual(manifest.tags, [{ name: 'Release Notes', slug: 'release-notes', count: 1 }]);
});

test('drafts are left out unless asked for', () => {
  const file = site({ 'a.md': post({ title: 'A', description: 'd', date: '2026-11-01', draft: true }) });
  assert.equal(loadSite(file).manifest.posts.length, 0);
  assert.equal(loadSite(file, { drafts: true }).manifest.posts.length, 1);
});

test('a mastodon status URL becomes a thread with a Mawkingbird link', () => {
  const url = 'https://mastodon.social/@mawkingbird/113497012345678901';
  const { manifest } = loadSite(
    site({ 'a.md': post({ title: 'A', description: 'd', date: '2026-11-01', mastodon: url }) }),
  );
  assert.equal(manifest.posts[0].mastodon.id, '113497012345678901');
  assert.match(manifest.posts[0].mastodon.mawkingbird, /anonymous-status\./);
});

test('the Mawkingbird link can be turned off', () => {
  const url = 'https://mastodon.social/@mawkingbird/1';
  const { manifest } = loadSite(
    site({ 'a.md': post({ title: 'A', description: 'd', date: '2026-11-01', mastodon: url }) }, { mawkingbird: false }),
  );
  assert.equal(manifest.posts[0].mastodon.mawkingbird, null);
});

test('authors get a clear error for bad front matter', () => {
  const cases = [
    [{ description: 'd', date: '2026-11-01' }, /"title"/],
    [{ title: 'A', date: '2026-11-01' }, /"description"/],
    [{ title: 'A', description: 'd' }, /"date"/],
    [{ title: 'A', description: 'd', date: 'yesterday' }, /"date" must be a date/],
    [{ title: 'A', description: 'd', date: '2026-11-01', mastodon: 'https://x.y/z' }, /status URL/],
    [{ title: 'A', description: 'd', date: '2026-11-01', slug: 'Bad Slug' }, /slug/],
  ];
  for (const [fields, message] of cases) {
    assert.throws(
      () => loadSite(site({ 'a.md': post(fields) })),
      (error) => error instanceof ContentError && message.test(error.message),
    );
  }
  assert.throws(() => splitFrontMatter('no front matter', 'x.md'), /missing front matter/);
});

test('duplicate slugs are an error', () => {
  const fields = { title: 'A', description: 'd', date: '2026-11-01' };
  assert.throws(() => loadSite(site({ '2026-11-01-a.md': post(fields), 'a.md': post(fields) })), /share the slug "a"/);
});

test('config is validated', () => {
  assert.throws(() => loadSite(site({}, { url: 'not a url' })), /absolute URL/);
  assert.throws(() => loadSite(site({}, { mastodon: 'nobody' })), /handle/);
  assert.throws(() => loadSite(site({}, { theme: 'missing.css' })), /theme file not found/);
});

test('a preview can move the site and mark it noindex', () => {
  const { manifest } = loadSite(site({}, { previews: ['https://example.com/test/news'] }), {
    url: 'https://example.com/canary/news',
    noindex: true,
  });
  assert.equal(manifest.site.url, 'https://example.com/canary/news/');
  assert.equal(manifest.site.canonicalUrl, 'https://example.com/news/');
  assert.deepEqual(manifest.site.previewUrls, ['https://example.com/test/news/']);
  assert.equal(manifest.site.basePath, '/canary/news/');
  assert.equal(manifest.site.noindex, true);
  assert.equal(loadSite(site({})).manifest.site.noindex, false);
});

test('publish hashtags come from config, then each post adds its own', () => {
  const { manifest } = loadSite(
    site(
      {
        'a.md': post({ title: 'A', description: 'd', date: '2026-11-01', hashtags: ['#Release', 'MAWKINGBIRD'] }),
        'b.md': post({ title: 'B', description: 'd', date: '2026-11-02' }),
      },
      { publish: { hashtags: ['#mawkingbird', 'mastodonClient'] } },
    ),
  );
  assert.deepEqual(manifest.site.publish.hashtags, ['mawkingbird', 'mastodonClient']);
  assert.match(manifest.site.publish.template, /\{url\}/);
  const bySlug = Object.fromEntries(manifest.posts.map((p) => [p.slug, p.hashtags]));
  assert.deepEqual(bySlug.a, ['mawkingbird', 'mastodonClient', 'Release']);
  assert.deepEqual(bySlug.b, ['mawkingbird', 'mastodonClient']);
  assert.throws(() => loadSite(site({}, { publish: { hashtags: ['two words'] } })), /letters, digits/);
  assert.deepEqual(loadSite(site({})).manifest.site.publish.hashtags, []);
});

test('a strict CSP by default; GoatCounter only with your own script', () => {
  const plain = loadSite(site({})).manifest.site;
  assert.match(plain.csp, /script-src 'self';/);
  assert.doesNotMatch(plain.csp, /unsafe-eval|script-src[^;]*unsafe-inline/);
  assert.equal(plain.goatcounter, null);
  assert.equal(loadSite(site({}, { csp: false })).manifest.site.csp, null);
  const counted = loadSite(
    site(
      {},
      {
        goatcounter: {
          endpoint: 'https://me.goatcounter.com/count',
          script: '../vendor/count.js',
          optOut: { storageKey: 'prefs', field: 'analytics' },
        },
      },
    ),
  ).manifest.site.goatcounter;
  assert.deepEqual(counted, {
    endpoint: 'https://me.goatcounter.com/count',
    script: '../vendor/count.js',
    optOut: { storageKey: 'prefs', field: 'analytics' },
  });
  assert.throws(() => loadSite(site({}, { goatcounter: { endpoint: 'https://x.test/count' } })), /own copy/);
  assert.throws(() => loadSite(site({}, { goatcounter: { endpoint: 'nope', script: 'c.js' } })), /endpoint/);
});

test('tag slugs are ASCII and hyphenated', () => {
  assert.equal(tagSlug('Café & Crème'), 'cafe-creme');
});

test('nav entries may name a built-in icon', () => {
  const { manifest } = loadSite(
    site(
      {},
      {
        nav: [
          { label: 'Help', href: 'https://example.com/help/', icon: 'help' },
          { label: 'X', href: '/x' },
        ],
      },
    ),
  );
  assert.deepEqual(manifest.site.nav, [
    { label: 'Help', href: 'https://example.com/help/', icon: 'help' },
    { label: 'X', href: '/x', icon: null },
  ]);
  assert.throws(() => loadSite(site({}, { nav: [{ label: 'X', href: '/x', icon: 'rocket' }] })), /not one of/);
});
