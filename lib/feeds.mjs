/** Atom, RSS and sitemap files, written next to the prerendered pages. */

export function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Feed readers have no <base>: make every href/src in a post absolute. Pages
 * resolve relative links against the site URL (<base href>), so feeds do too.
 */
export function absolutizeHtml(html, base) {
  return html.replace(/\s(href|src)="([^"]*)"/g, (whole, attr, value) => {
    if (value.startsWith('#')) return whole;
    try {
      return ` ${attr}="${new URL(value.replace(/&amp;/g, '&'), base).href.replace(/&/g, '&amp;')}"`;
    } catch {
      return whole;
    }
  });
}

const iso = (date) => new Date(date).toISOString();
const rfc822 = (date) => new Date(date).toUTCString();
const postUrl = (site, post) => new URL(post.path, site.url).href;

export const FEED_LIMIT = 20;

export function atomFeed({ site, posts }) {
  const recent = posts.slice(0, FEED_LIMIT);
  const updated = recent.length
    ? iso(Math.max(...recent.map((p) => Date.parse(p.updated ?? p.date))))
    : iso(Date.now());
  const entries = recent
    .map((post) => {
      const url = postUrl(site, post);
      const categories = post.tags.map((tag) => `    <category term="${escapeXml(tag.name)}"/>`).join('\n');
      return [
        '  <entry>',
        `    <title>${escapeXml(post.title)}</title>`,
        `    <link rel="alternate" type="text/html" href="${escapeXml(url)}"/>`,
        `    <id>${escapeXml(url)}</id>`,
        `    <published>${iso(post.date)}</published>`,
        `    <updated>${iso(post.updated ?? post.date)}</updated>`,
        `    <summary>${escapeXml(post.description)}</summary>`,
        categories,
        `    <content type="html">${escapeXml(absolutizeHtml(post.html, site.url))}</content>`,
        '  </entry>',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${escapeXml(site.lang)}">
  <title>${escapeXml(site.title)}</title>
  <subtitle>${escapeXml(site.description)}</subtitle>
  <link rel="alternate" type="text/html" href="${escapeXml(site.url)}"/>
  <link rel="self" type="application/atom+xml" href="${escapeXml(new URL('atom.xml', site.url).href)}"/>
  <id>${escapeXml(site.url)}</id>
  <updated>${updated}</updated>
  <author><name>${escapeXml(site.author.name)}</name>${site.author.url ? `<uri>${escapeXml(site.author.url)}</uri>` : ''}</author>
  <generator>fediblog</generator>
${entries}
</feed>
`;
}

export function rssFeed({ site, posts }) {
  const recent = posts.slice(0, FEED_LIMIT);
  const items = recent
    .map((post) => {
      const url = postUrl(site, post);
      return [
        '    <item>',
        `      <title>${escapeXml(post.title)}</title>`,
        `      <link>${escapeXml(url)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(url)}</guid>`,
        `      <pubDate>${rfc822(post.date)}</pubDate>`,
        ...post.tags.map((tag) => `      <category>${escapeXml(tag.name)}</category>`),
        `      <description>${escapeXml(absolutizeHtml(post.html, site.url))}</description>`,
        '    </item>',
      ].join('\n');
    })
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(site.title)}</title>
    <link>${escapeXml(site.url)}</link>
    <description>${escapeXml(site.description)}</description>
    <language>${escapeXml(site.lang)}</language>
    <atom:link href="${escapeXml(new URL('rss.xml', site.url).href)}" rel="self" type="application/rss+xml"/>
    <generator>fediblog</generator>
${items}
  </channel>
</rss>
`;
}

/** Every prerendered page, with its last change. Comments are never listed. */
export function sitemapEntries({ site, posts, tags }) {
  const latest = (list) => (list.length ? iso(Math.max(...list.map((p) => Date.parse(p.updated ?? p.date)))) : null);
  const entries = [
    { loc: site.url, lastmod: latest(posts) },
    { loc: new URL('archive/', site.url).href, lastmod: latest(posts) },
  ];
  for (const post of posts) {
    entries.push({ loc: postUrl(site, post), lastmod: iso(post.updated ?? post.date) });
  }
  for (const tag of tags) {
    const tagged = posts.filter((p) => p.tags.some((t) => t.slug === tag.slug));
    entries.push({ loc: new URL(`tags/${tag.slug}/`, site.url).href, lastmod: latest(tagged) });
  }
  return entries;
}

export function sitemap(manifest) {
  const urls = sitemapEntries(manifest)
    .map(
      ({ loc, lastmod }) =>
        `  <url><loc>${escapeXml(loc)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}
