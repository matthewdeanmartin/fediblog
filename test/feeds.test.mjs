import assert from 'node:assert/strict';
import { test } from 'node:test';
import { absolutizeHtml, atomFeed, escapeXml, rssFeed, sitemap } from '../lib/feeds.mjs';

const site = {
  title: 'News & Notes',
  description: 'D',
  url: 'https://example.com/news/',
  lang: 'en',
  author: { name: 'Me', url: 'https://example.com/' },
};
const posts = [
  {
    slug: 'b',
    path: 'posts/b/',
    title: 'B <2>',
    description: 'd',
    date: '2026-11-03',
    updated: '2026-11-04',
    tags: [{ name: 'X', slug: 'x' }],
    html: '<p><a href="../a/">A</a> <img src="images/i.png"> <a href="#top">top</a></p>',
  },
  {
    slug: 'a',
    path: 'posts/a/',
    title: 'A',
    description: 'd',
    date: '2026-11-01',
    updated: null,
    tags: [],
    html: '<p>a</p>',
  },
];
const tags = [{ name: 'X', slug: 'x', count: 1 }];

test('escapes XML', () => {
  assert.equal(escapeXml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;');
});

test('feed HTML gets absolute links, fragments untouched', () => {
  const html = absolutizeHtml(posts[0].html, 'https://example.com/news/posts/b/');
  assert.match(html, /href="https:\/\/example\.com\/news\/posts\/a\/"/);
  assert.match(html, /src="https:\/\/example\.com\/news\/posts\/b\/images\/i\.png"/);
  assert.match(html, /href="#top"/);
});

test('Atom feed lists entries with ids, dates and escaped titles', () => {
  const xml = atomFeed({ site, posts });
  assert.match(xml, /<title>News &amp; Notes<\/title>/);
  assert.match(xml, /<title>B &lt;2&gt;<\/title>/);
  assert.match(xml, /<id>https:\/\/example\.com\/news\/posts\/b\/<\/id>/);
  assert.match(xml, /<updated>2026-11-04T00:00:00\.000Z<\/updated>/);
  assert.equal(xml.match(/<entry>/g).length, 2);
  // Like the pages (<base href>), relative links resolve against the site URL.
  assert.match(xml, /src=&quot;https:\/\/example\.com\/news\/images\/i\.png&quot;/);
});

test('RSS feed has a self link and items', () => {
  const xml = rssFeed({ site, posts });
  assert.match(xml, /atom:link href="https:\/\/example\.com\/news\/rss\.xml"/);
  assert.equal(xml.match(/<item>/g).length, 2);
});

test('sitemap lists index, archive, posts and tags with trailing slashes', () => {
  const xml = sitemap({ site, posts, tags });
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(locs, [
    'https://example.com/news/',
    'https://example.com/news/archive/',
    'https://example.com/news/posts/b/',
    'https://example.com/news/posts/a/',
    'https://example.com/news/tags/x/',
  ]);
  assert.match(
    xml,
    /<loc>https:\/\/example\.com\/news\/posts\/b\/<\/loc><lastmod>2026-11-04T00:00:00\.000Z<\/lastmod>/,
  );
});
