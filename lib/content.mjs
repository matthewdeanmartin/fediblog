import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, resolve, basename, extname } from 'node:path';
import { Marked } from 'marked';
import { parse as parseYaml } from 'yaml';
import { parseStatusUrl, parseHandle, mawkingbirdStatusLink } from './mastodon.mjs';

/** Raised for content an author must fix; the CLI prints these without a stack. */
export class ContentError extends Error {}

const DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Keep in step with src/app/icon.ts. */
export const NAV_ICONS = ['home', 'archive', 'help', 'info', 'app', 'rss', 'tag', 'user'];

export function tagSlug(tag) {
  return String(tag)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Splits `---\nyaml\n---\nbody`. A file without front matter is an error. */
export function splitFrontMatter(text, file) {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) throw new ContentError(`${file}: missing front matter (--- ... ---).`);
  let data;
  try {
    data = parseYaml(match[1]) ?? {};
  } catch (error) {
    throw new ContentError(`${file}: front matter is not valid YAML: ${error.message}`);
  }
  if (typeof data !== 'object' || Array.isArray(data)) {
    throw new ContentError(`${file}: front matter must be a mapping.`);
  }
  return { data, body: match[2] };
}

function requireString(data, key, file) {
  const value = data[key];
  if (typeof value !== 'string' || !value.trim()) {
    throw new ContentError(`${file}: front matter needs a non-empty "${key}".`);
  }
  return value.trim();
}

function optionalDate(data, key, file) {
  const value = data[key];
  if (value === undefined || value === null || value === '') return null;
  const text = value instanceof Date ? value.toISOString() : String(value);
  if (!DATE.test(text) || Number.isNaN(Date.parse(text))) {
    throw new ContentError(`${file}: "${key}" must be a date like 2026-11-07 (got ${text}).`);
  }
  return text;
}

function stringList(data, key, file) {
  const value = data[key];
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : [value];
  if (!list.every((item) => typeof item === 'string' || typeof item === 'number')) {
    throw new ContentError(`${file}: "${key}" must be a list of strings.`);
  }
  return list.map((item) => String(item).trim()).filter(Boolean);
}

/**
 * Hashtags from config or front matter: a leading # is optional, letters,
 * digits and underscores only, de-duplicated case-insensitively (first
 * spelling wins, so #mastodonClient keeps its capitals).
 */
export function hashtagList(values, where) {
  const list = Array.isArray(values) ? values : values === undefined || values === null ? [] : [values];
  const seen = new Set();
  const out = [];
  for (const value of list) {
    const tag = String(value).trim().replace(/^#/, '');
    if (!/^[\p{L}\p{N}_]+$/u.test(tag)) {
      throw new ContentError(`${where}: hashtag "${value}" may only use letters, digits and _.`);
    }
    if (!seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      out.push(tag);
    }
  }
  return out;
}

/**
 * The default Content-Security-Policy, shipped as a meta tag. script-src is
 * 'self' only: sign-in tokens live in this origin's storage, so no third-party
 * or inline script may run. Styles allow inline (Angular adds <style>
 * elements). Images and connections are any https host, because readers'
 * Mastodon servers (avatars, emoji, the API) cannot be listed in advance.
 */
export const DEFAULT_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self' https:",
  "media-src 'self' https:",
  "form-action 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-src 'none'",
].join('; ');

function goatcounterConfig(raw, file) {
  if (!raw) return null;
  const endpoint = String(raw.endpoint ?? '');
  if (!/^https:\/\/[^/]+\/count$/.test(endpoint)) {
    throw new ContentError(`${file}: goatcounter.endpoint must look like https://you.goatcounter.com/count.`);
  }
  if (!raw.script) {
    throw new ContentError(`${file}: goatcounter.script must be your own copy of count.js (no third-party scripts).`);
  }
  const optOut = raw.optOut ? { storageKey: String(raw.optOut.storageKey), field: String(raw.optOut.field) } : null;
  return { endpoint, script: String(raw.script), optOut };
}

export const DEFAULT_TOOT_TEMPLATE = '{title}\n\n{description}\n\n{url}\n\n{hashtags}';

function wordCount(html) {
  return html
    .replace(/<[^>]+>/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
}

/** Normalizes a site URL to an absolute URL ending in a slash. */
function siteUrl(value, file) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    throw new ContentError(`${file}: "url" must be the site's absolute URL, e.g. https://example.com/news/.`);
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  url.search = '';
  url.hash = '';
  return url.href;
}

/**
 * `overrides.url` publishes the same site somewhere else (a preview); `noindex`
 * keeps that copy out of search engines.
 */
export function loadConfig(configPath, overrides = {}) {
  const file = resolve(configPath);
  if (!existsSync(file)) throw new ContentError(`Config not found: ${file}`);
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new ContentError(`${file}: not valid JSON: ${error.message}`);
  }
  const root = dirname(file);
  // The site's real address. `--url` moves this build elsewhere (a preview);
  // toots still link the real one, and toots that link a preview still count.
  const canonicalUrl = siteUrl(raw.url, file);
  const url = overrides.url ? siteUrl(overrides.url, '--url') : canonicalUrl;
  const previews = Array.isArray(raw.previews) ? raw.previews : raw.previews ? [raw.previews] : [];
  const previewUrls = previews.map((preview) => siteUrl(preview, `${file}: previews`));
  const mastodon = raw.mastodon ? String(raw.mastodon).trim() : null;
  if (mastodon && !parseHandle(mastodon)) {
    throw new ContentError(`${file}: "mastodon" must be a handle like @you@mastodon.social.`);
  }
  const theme = (Array.isArray(raw.theme) ? raw.theme : raw.theme ? [raw.theme] : []).map((p) =>
    resolve(root, String(p)),
  );
  for (const css of theme) {
    if (!existsSync(css)) throw new ContentError(`${file}: theme file not found: ${css}`);
  }
  const nav = Array.isArray(raw.nav) ? raw.nav : [];
  for (const item of nav) {
    if (!item || typeof item.label !== 'string' || typeof item.href !== 'string') {
      throw new ContentError(`${file}: each "nav" entry needs "label" and "href".`);
    }
    if (item.icon !== undefined && !NAV_ICONS.includes(item.icon)) {
      throw new ContentError(`${file}: nav icon "${item.icon}" is not one of ${NAV_ICONS.join(', ')}.`);
    }
  }
  return {
    root,
    file,
    postsDir: resolve(root, String(raw.posts ?? 'posts')),
    staticDir: raw.static ? resolve(root, String(raw.static)) : null,
    theme,
    site: {
      title: requireString(raw, 'title', file),
      description: requireString(raw, 'description', file),
      url,
      canonicalUrl,
      previewUrls,
      basePath: new URL(url).pathname,
      lang: String(raw.lang ?? 'en'),
      author: {
        name: String(raw.author?.name ?? raw.title),
        url: raw.author?.url ? String(raw.author.url) : null,
      },
      mastodon,
      image: raw.image ? new URL(String(raw.image), url).href : null,
      icon: raw.icon ? new URL(String(raw.icon), url).href : null,
      logo: raw.logo ? new URL(String(raw.logo), url).href : null,
      nav: nav.map((item) => ({ label: item.label, href: item.href, icon: item.icon ?? null })),
      mawkingbird: raw.mawkingbird !== false,
      mawkingbirdOrigin: String(raw.mawkingbirdOrigin ?? 'https://mawkingbird.com'),
      footer: raw.footer ? String(raw.footer) : null,
      noindex: overrides.noindex === true,
      // false turns the meta tag off (a host that sends a CSP header instead).
      csp: raw.csp === false ? null : raw.csp ? String(raw.csp) : DEFAULT_CSP,
      goatcounter: goatcounterConfig(raw.goatcounter, file),
      // What the site's own account toots when it publishes a post (pages/publish).
      publish: {
        hashtags: hashtagList(raw.publish?.hashtags, `${file}: publish.hashtags`),
        template: raw.publish?.template ? String(raw.publish.template) : DEFAULT_TOOT_TEMPLATE,
      },
    },
  };
}

/** A post's slug: front matter `slug`, else the file name without its date. */
export function postSlug(name, data) {
  return data.slug ? String(data.slug) : basename(name, extname(name)).replace(/^\d{4}-\d{2}-\d{2}-/, '');
}

function loadPost(file, config, markdown) {
  const name = basename(file);
  const { data, body } = splitFrontMatter(readFileSync(file, 'utf8'), name);
  const slug = postSlug(name, data);
  if (!SLUG.test(slug)) {
    throw new ContentError(`${name}: slug "${slug}" must be lowercase words joined by hyphens.`);
  }
  const date = optionalDate(data, 'date', name);
  if (!date) throw new ContentError(`${name}: front matter needs a "date".`);
  const updated = optionalDate(data, 'updated', name);
  let mastodon = null;
  if (data.mastodon) {
    const status = parseStatusUrl(String(data.mastodon));
    if (!status) {
      throw new ContentError(`${name}: "mastodon" must be a status URL like https://mastodon.social/@you/1234567890.`);
    }
    mastodon = {
      ...status,
      mawkingbird: config.site.mawkingbird ? mawkingbirdStatusLink(status, config.site.mawkingbirdOrigin) : null,
    };
  }
  const html = markdown.parse(body);
  const tags = stringList(data, 'tags', name);
  return {
    slug,
    path: `posts/${slug}/`,
    title: requireString(data, 'title', name),
    description: requireString(data, 'description', name),
    date,
    updated,
    tags: tags.map((tag) => ({ name: tag, slug: tagSlug(tag) })),
    image: data.image ? new URL(String(data.image), config.site.url).href : null,
    imageAlt: data.imageAlt ? String(data.imageAlt) : null,
    lang: data.lang ? String(data.lang) : config.site.lang,
    draft: data.draft === true,
    mastodon,
    hiddenReplies: stringList(data, 'hiddenReplies', name),
    // The site's default hashtags, then this post's own.
    hashtags: hashtagList([...config.site.publish.hashtags, ...hashtagList(data.hashtags, `${name}: hashtags`)], name),
    readingMinutes: Math.max(1, Math.round(wordCount(html) / 220)),
    html,
  };
}

/**
 * Reads the config and every post into the manifest the Angular app renders.
 * Drafts are left out unless `drafts` is set.
 */
export function loadSite(configPath, { drafts = false, url, noindex = false } = {}) {
  const config = loadConfig(configPath, { url, noindex });
  if (!existsSync(config.postsDir)) {
    throw new ContentError(`Posts folder not found: ${config.postsDir}`);
  }
  const markdown = new Marked({ gfm: true });
  const posts = readdirSync(config.postsDir)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => loadPost(resolve(config.postsDir, name), config, markdown))
    .filter((post) => drafts || !post.draft);

  const seen = new Map();
  for (const post of posts) {
    if (seen.has(post.slug)) {
      throw new ContentError(`Two posts share the slug "${post.slug}".`);
    }
    seen.set(post.slug, post);
  }
  posts.sort((a, b) => Date.parse(b.date) - Date.parse(a.date) || a.slug.localeCompare(b.slug));

  const tags = new Map();
  for (const post of posts) {
    for (const tag of post.tags) {
      const entry = tags.get(tag.slug) ?? { name: tag.name, slug: tag.slug, count: 0 };
      entry.count += 1;
      tags.set(tag.slug, entry);
    }
  }
  return {
    config,
    manifest: {
      site: config.site,
      posts,
      tags: [...tags.values()].sort((a, b) => a.slug.localeCompare(b.slug)),
    },
  };
}
