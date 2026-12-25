# TODO

Open work for fediblog. Newest items at the bottom of each section.

## Publish

- [x] Create the GitHub repository and push this checkout.
- [x] Add CI on the new repository: `npm ci` then `npm run check` (typecheck,
      unit tests, example build and browser check, which needs
      `npx playwright install chromium firefox`).
- [ ] Publish 0.1.0 to npm (the owner does this). Check `npm pack --dry-run`:
      only bin/, lib/, src/, angular.json, tsconfig.json, README, LICENSE.
- [ ] Mawkingbird: switch `news/package.json` from the vendored tarball to
      `fediblog@0.1.0` from npm, refresh its lockfile and delete `news/vendor/`.
- [ ] After publishing, bring back the engine credit. The footer used to say
      "Comments are Mastodon replies. Built with fediblog." It was removed
      2026-11-07 because it linked to an npm page that doesn't exist yet.
      Make it optional (`"credit": false`) and link the GitHub repository.
      The Atom feed's `<generator>` lost its `uri` for the same reason.

## Features

- [ ] Per-post share images (`og:image` generated per post). From the
      Mawkingbird owner's answers, 2026-11-07.
- [ ] Sign-in: PKCE (`code_challenge`) for servers that support it, as well as
      the client secret.
- [ ] Sign-in: a character limit read from the reader's server
      (`/api/v2/instance` `configuration.statuses.max_characters`); today
      the reply box only counts.
- [ ] hreflang alternates for translated posts (`lang` per post exists).
- [ ] Optional analytics hook (Mawkingbird uses GoatCounter in the app).
- [x] `fediblog link`: finds each post's toot and writes the `mastodon:` line
      into its front matter (2026-11-07, at the Mawkingbird owner's request).
