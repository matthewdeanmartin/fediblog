#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { ContentError, loadSite } from '../lib/content.mjs';
import { build } from '../lib/build.mjs';
import { linkPosts } from '../lib/link.mjs';

const USAGE = `fediblog: a static blog whose comments are Mastodon replies

Usage:
  fediblog build --config fediblog.config.json --out dist/news [--drafts] [--quiet]
                 [--url https://example.com/preview/news/ --noindex]
  fediblog check --config fediblog.config.json [--drafts]
  fediblog link --config fediblog.config.json [--dry-run]

build  Prerenders every page, then writes theme.css, atom.xml, rss.xml and sitemap.xml.
check  Validates the config and every post without building.
link   Finds the site account's toot for each post without a "mastodon:" line
       and writes that line into the post's front matter.

--url      Publish at another address than the config's "url" (previews).
--noindex  Mark every page noindex and write no sitemap.
`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: 'string', default: 'fediblog.config.json' },
      out: { type: 'string' },
      drafts: { type: 'boolean', default: false },
      quiet: { type: 'boolean', default: false },
      url: { type: 'string' },
      noindex: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command] = positionals;
  if (values.help || !command) {
    process.stdout.write(USAGE);
    return command || values.help ? 0 : 2;
  }
  if (command === 'check') {
    const { manifest } = loadSite(values.config, { drafts: values.drafts });
    const withThread = manifest.posts.filter((post) => post.mastodon).length;
    console.log(
      `fediblog: ${manifest.posts.length} post(s), ${manifest.tags.length} tag(s), ${withThread} with a Mastodon thread.`,
    );
    return 0;
  }
  if (command === 'link') {
    const { linked, unlinked } = await linkPosts(values.config, { dryRun: values['dry-run'] });
    const verb = values['dry-run'] ? 'would link' : 'linked';
    for (const { post, toot } of linked) console.log(`fediblog: ${verb} ${post} → ${toot}`);
    if (unlinked.length) console.log(`fediblog: no toot yet for ${unlinked.join(', ')}`);
    if (!linked.length && !unlinked.length) console.log('fediblog: every post already has its toot.');
    return 0;
  }
  if (command === 'build') {
    if (!values.out) throw new ContentError('build needs --out <folder>.');
    const { outDir, manifest } = await build(values);
    console.log(`fediblog: built ${manifest.posts.length} post(s) into ${outDir}`);
    return 0;
  }
  throw new ContentError(`Unknown command "${command}".\n\n${USAGE}`);
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error instanceof ContentError ? `fediblog: ${error.message}` : error);
    process.exit(1);
  },
);
