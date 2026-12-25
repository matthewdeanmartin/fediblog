---
title: Writing a post
description: Posts are Markdown files with front matter. This one has no toot yet, so its comments are not open.
date: 2026-12-24T12:00:00Z
tags: [Writing]
---

A post is one Markdown file. The date prefix in the file name is optional.

```markdown
---
title: Hello, fediverse
description: One or two sentences for the index, feeds and link previews.
date: 2026-11-07
tags: [Announcements]
---

Markdown body.
```

GitHub-flavoured Markdown works, tables included:

| Command          | What it does                                      |
| ---------------- | ------------------------------------------------- |
| `fediblog check` | Validates the config and every post               |
| `fediblog build` | Prerenders the site, feeds and sitemap            |
| `fediblog link`  | Writes each post's toot URL into its front matter |

This post has no `mastodon:` line. The page looks through the site account's
recent toots for one that links here and finds none, so it says comments aren't
open yet.
