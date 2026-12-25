---
title: What a build contains
description: Prerendered pages, feeds, a sitemap and a strict Content-Security-Policy.
date: 2026-12-23T12:00:00Z
tags: [Hosting, Writing]
---

`fediblog build` writes a folder of static files that any host can serve, at any
base path. This demo is on GitHub Pages under `/fediblog/`.

- A page for the index, each post, each tag and the archive. All of them work
  without JavaScript.
- [Atom](atom.xml) and [RSS](rss.xml) feeds and a [sitemap](sitemap.xml).
- Canonical URLs, Open Graph cards, structured data and the `fediverse:creator`
  tag that credits your account in Mastodon link previews.
- A Content-Security-Policy that allows only the site's own scripts.

The [demo's source](https://github.com/matthewdeanmartin/fediblog/tree/main/demo)
is a config file, three posts, a theme and an icon.
