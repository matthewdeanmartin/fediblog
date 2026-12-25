/**
 * Mastodon addresses a post can carry in its front matter.
 *
 * A post's `mastodon` field is the public URL of the status that announced it,
 * for example https://mastodon.social/@mawkingbird/113497012345678901. Replies
 * to that status are the post's comments.
 */

/**
 * Splits a status URL into its server and status id.
 * Accepts the web form (/@user/<id>) and the ActivityPub form
 * (/users/<user>/statuses/<id>). Returns null for anything else.
 */
export function parseStatusUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const parts = url.pathname.split('/').filter(Boolean);
  let id = null;
  if (parts.length === 2 && parts[0].startsWith('@') && /^\d+$/.test(parts[1])) {
    id = parts[1];
  } else if (parts.length === 4 && parts[0] === 'users' && parts[2] === 'statuses' && /^\d+$/.test(parts[3])) {
    id = parts[3];
  }
  if (!id) return null;
  return { server: url.origin, id, url: url.href };
}

/** `@user@server.example` → { user, host }, or null. */
export function parseHandle(value) {
  const match = /^@?([\w.-]+)@([\w.-]+\.[a-z]{2,})$/i.exec(String(value ?? '').trim());
  return match ? { user: match[1], host: match[2].toLowerCase() } : null;
}

function base64Url(text) {
  return Buffer.from(text, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * The Mawkingbird link for a status. Mawkingbird resolves the status through
 * a signed-in reader's own server, so they can reply as themselves; a reader
 * who is not signed in sees it read-only. The address format is Mawkingbird's
 * `anonymous-status.` route reference: base64url JSON of {server, id, originalUrl}.
 */
export function mawkingbirdStatusLink(status, appOrigin = 'https://mawkingbird.com') {
  const ref = base64Url(JSON.stringify({ server: status.server, id: status.id, originalUrl: status.url }));
  return `${appOrigin.replace(/\/+$/, '')}/statuses/anonymous-status.${ref}`;
}

function comparable(url) {
  return String(url)
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/[#?].*$/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

/**
 * Does this toot link to the post (its preview card, a link in it, or its
 * text)? Keep in step with linksTo in src/app/fediverse.ts, which the browser
 * uses; test/mastodon.test.mjs checks both give the same answers.
 */
export function linksTo(status, postUrls) {
  return [postUrls].flat().some((postUrl) => linksOne(status, postUrl));
}

function linksOne(status, postUrl) {
  const target = comparable(postUrl);
  const candidates = [status.card?.url ?? ''];
  for (const match of (status.content ?? '').matchAll(/href="([^"]+)"/g)) {
    candidates.push(match[1].replace(/&amp;/g, '&'));
  }
  if (candidates.some((url) => url && comparable(url) === target)) return true;
  // Text without markup, for servers that shorten link text in the HTML. The
  // address must end there: posts/a must not match posts/ab.
  const text = (status.content ?? '').replace(/<[^>]+>/g, ' ').toLowerCase();
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[\\s/])${escaped}/?(?=$|[\\s?#)\\]…,.!])`).test(text);
}

/**
 * An account's public toots, newest first, read anonymously (no replies, no
 * boosts). `pages` of 40 each.
 */
export async function accountToots(handle, { pages = 10, fetchImpl = fetch } = {}) {
  const parsed = parseHandle(handle);
  if (!parsed) throw new Error(`Not a Mastodon handle: ${handle}`);
  const origin = `https://${parsed.host}`;
  const get = async (path) => {
    const response = await fetchImpl(`${origin}${path}`, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`${origin}${path}: HTTP ${response.status}`);
    return response.json();
  };
  const account = await get(`/api/v1/accounts/lookup?acct=${encodeURIComponent(parsed.user)}`);
  const toots = [];
  let maxId = '';
  for (let page = 0; page < pages; page += 1) {
    const query = new URLSearchParams({ exclude_replies: 'true', exclude_reblogs: 'true', limit: '40' });
    if (maxId) query.set('max_id', maxId);
    const batch = await get(`/api/v1/accounts/${encodeURIComponent(account.id)}/statuses?${query}`);
    toots.push(...batch);
    if (batch.length < 40) break;
    maxId = batch[batch.length - 1].id;
  }
  return { origin, toots };
}
