import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ContentError, loadConfig, postSlug, splitFrontMatter } from './content.mjs';
import { accountToots, linksTo } from './mastodon.mjs';

/**
 * Adds `mastodon: <url>` as the last front matter line, leaving every other
 * line exactly as written (no YAML re-serialising), with the file's own line
 * endings.
 */
export function addMastodonLine(text, url) {
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const match = /^(\uFEFF?---\r?\n[\s\S]*?)(\r?\n---(?:\r?\n|$))/.exec(text);
  if (!match) throw new ContentError('missing front matter (--- ... ---).');
  return match[1] + newline + `mastodon: ${url}` + match[2] + text.slice(match[0].length);
}

/**
 * Finds the site account's toot for each published post that has no
 * `mastodon:` line yet, and writes the line into the post's front matter.
 * The oldest matching toot wins: the announcement, not a later repost.
 * Drafts are skipped. Returns what was (or, with dryRun, would be) linked.
 */
export async function linkPosts(configPath, { dryRun = false, pages = 10, fetchImpl = fetch } = {}) {
  const config = loadConfig(configPath);
  if (!config.site.mastodon) {
    throw new ContentError(`${config.file}: "mastodon" (the site account) is needed to find toots.`);
  }
  const posts = readdirSync(config.postsDir)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => {
      const file = resolve(config.postsDir, name);
      const text = readFileSync(file, 'utf8');
      const { data } = splitFrontMatter(text, name);
      const path = `posts/${postSlug(name, data)}/`;
      // The real address and the previews': a toot published from canary still counts.
      const urls = [
        ...new Set([config.site.canonicalUrl, ...config.site.previewUrls].map((base) => new URL(path, base).href)),
      ];
      return { name, file, text, data, urls };
    })
    .filter((post) => !post.data.mastodon && post.data.draft !== true);
  if (!posts.length) return { linked: [], unlinked: [] };

  const { toots } = await accountToots(config.site.mastodon, { pages, fetchImpl });
  const linked = [];
  const unlinked = [];
  for (const post of posts) {
    const matches = toots.filter((toot) => linksTo(toot, post.urls));
    const toot = matches[matches.length - 1];
    const tootUrl = toot ? toot.url || toot.uri : null;
    if (!tootUrl) {
      unlinked.push(post.name);
      continue;
    }
    if (!dryRun) writeFileSync(post.file, addMastodonLine(post.text, tootUrl));
    linked.push({ post: post.name, toot: tootUrl });
  }
  return { linked, unlinked };
}
