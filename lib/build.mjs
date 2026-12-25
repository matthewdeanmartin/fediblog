import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContentError, loadSite } from './content.mjs';
import { atomFeed, rssFeed, sitemap } from './feeds.mjs';

/** The package root: the Angular workspace (angular.json, src/) ships inside it. */
export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function ngBin() {
  const require = createRequire(join(PACKAGE_ROOT, 'package.json'));
  return join(dirname(require.resolve('@angular/cli/package.json')), 'bin', 'ng.js');
}

function run(command, args, options) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', ...options });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolvePromise() : reject(new Error(`${args.slice(0, 2).join(' ')} exited with ${code}`)),
    );
  });
}

/**
 * Refuses to empty a folder that is not a previous fediblog build, so a
 * mistyped --out cannot delete someone's work.
 */
function prepareOut(out) {
  if (existsSync(out) && readdirSync(out).length) {
    if (!existsSync(join(out, 'atom.xml'))) {
      throw new ContentError(
        `${out} is not empty and does not look like a fediblog build (no atom.xml). Choose an empty folder.`,
      );
    }
    rmSync(out, { recursive: true, force: true });
  }
  mkdirSync(out, { recursive: true });
}

function themeCss(files, root) {
  return files
    .map((file) => `/* ${relative(root, file).replace(/\\/g, '/')} */\n${readFileSync(file, 'utf8')}`)
    .join('\n');
}

const GENERATOR = '<meta name="generator" content="fediblog">';

/**
 * Finishes one prerendered page:
 * - Links the theme. It is added here, not in src/index.html, because the
 *   critical-CSS step cannot see a file that does not exist yet.
 * - Wraps the body in Cloudflare's email_off markers. Fediverse handles
 *   (@me@example.social) look like email addresses, and Cloudflare's Email
 *   Address Obfuscation rewrites them into a span that a script decodes later.
 *   That script and hydration then both write the handle, so it shows twice.
 *   The markers sit outside the app's root element, where hydration never
 *   looks, and are inert anywhere else.
 */
export function finishPage(html, where = 'page', csp = null) {
  if (!html.includes(GENERATOR)) throw new Error(`${where}: generator meta tag missing`);
  const open = /<body[^>]*>/.exec(html);
  const close = html.lastIndexOf('</body>');
  if (!open || close < 0) throw new Error(`${where}: no <body>`);
  const start = open.index + open[0].length;
  return (
    html
      .slice(0, start)
      .replace(
        GENERATOR,
        `${GENERATOR}\n    <link rel="stylesheet" href="theme.css">` +
          (csp ? `\n    <meta http-equiv="Content-Security-Policy" content="${csp.replace(/"/g, '&quot;')}">` : ''),
      ) +
    '<!--email_off-->' +
    html.slice(start, close) +
    '<!--/email_off-->' +
    html.slice(close)
  );
}

function finishPages(dir, csp) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) finishPages(path, csp);
    else if (entry.name.endsWith('.html')) writeFileSync(path, finishPage(readFileSync(path, 'utf8'), path, csp));
  }
}

/** Every page the build must have written: missing ones mean a broken prerender. */
export function expectedPages(manifest) {
  return [
    'index.html',
    'archive/index.html',
    'auth/index.html',
    'publish/index.html',
    ...manifest.posts.map((post) => `${post.path}index.html`),
    ...manifest.tags.map((tag) => `tags/${tag.slug}/index.html`),
  ];
}

export async function build({ config: configPath, out, drafts = false, quiet = false, url, noindex = false }) {
  const { config, manifest } = loadSite(configPath, { drafts, url, noindex });
  const outDir = resolve(out);
  const work = mkdtempSync(join(tmpdir(), 'fediblog-'));
  try {
    const manifestFile = join(work, 'manifest.json');
    writeFileSync(manifestFile, JSON.stringify(manifest));
    const ngOut = join(work, 'ng');
    await run(process.execPath, [ngBin(), 'build', '--output-path', ngOut, '--base-href', manifest.site.basePath], {
      cwd: PACKAGE_ROOT,
      env: {
        ...process.env,
        FEDIBLOG_MANIFEST: manifestFile,
        NG_CLI_ANALYTICS: 'false',
        NG_FORCE_TTY: 'false',
      },
      stdio: quiet ? ['ignore', 'ignore', 'inherit'] : 'inherit',
    });
    prepareOut(outDir);
    cpSync(join(ngOut, 'browser'), outDir, { recursive: true });
    // Only the CSR fallback for unknown routes; a static host serves its own 404.
    rmSync(join(outDir, 'index.csr.html'), { force: true });
    finishPages(outDir, manifest.site.csp);
    if (config.staticDir) {
      if (!existsSync(config.staticDir)) {
        throw new ContentError(`Static folder not found: ${config.staticDir}`);
      }
      cpSync(config.staticDir, outDir, { recursive: true });
    }
    writeFileSync(join(outDir, 'theme.css'), themeCss(config.theme, config.root));
    writeFileSync(join(outDir, 'atom.xml'), atomFeed(manifest));
    writeFileSync(join(outDir, 'rss.xml'), rssFeed(manifest));
    // A noindex preview gets no sitemap: nothing in it should be crawled.
    if (!manifest.site.noindex) writeFileSync(join(outDir, 'sitemap.xml'), sitemap(manifest));
    const missing = expectedPages(manifest).filter((page) => !existsSync(join(outDir, page)));
    if (missing.length) {
      throw new Error(`Prerender did not write: ${missing.join(', ')}`);
    }
    return { outDir, manifest };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
