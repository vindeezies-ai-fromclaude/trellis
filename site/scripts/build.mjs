#!/usr/bin/env node
// Builds the static site from every public repository carrying TRELLIS_TOPIC.
//
// There is no database. A share is a Markdown file in someone's public repo,
// and this script is the only thing that turns shares into pages. That is what
// makes "taking it down" a git revert the author controls, rather than a
// request to an organisation that has to agree.
//
// Two modes:
//   - no GITHUB_TOKEN: builds from fixtures in ./fixtures, so the site can be
//     developed, reviewed and deployed before anyone has published anything.
//   - with GITHUB_TOKEN: asks the GitHub API which repos carry the topic.

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const OUT = join(ROOT, 'dist');

const TOKEN = process.env.GITHUB_TOKEN || '';
const TOPIC = process.env.TRELLIS_TOPIC || 'trellis-share';
const USER_AGENT = 'trellis-site-builder';

// A project site on GitHub Pages is served from a subpath (/trellis), not from
// the domain root. Every link is built from this so the site works in both
// places: "" for a user site, "/trellis" for a project site.
const BASE = (process.env.SITE_BASE || '').replace(/\/+$/, '');
const url = (path) => `${BASE}/${String(path).replace(/^\/+/, '')}`;

// ---------------------------------------------------------------- markdown

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ESCAPES[c]);

function splitFrontmatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/);
  if (!match) return { data: {}, body: raw };
  return { data: parseFields(match[1]), body: raw.slice(match[0].length) };
}

function unquote(value) {
  const text = String(value).trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1);
  }
  return text;
}

function parseFields(block) {
  const data = {};
  let current = null;
  for (const line of block.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;

    const item = line.match(/^\s*-\s+(.*)$/);
    if (item && current) {
      if (!Array.isArray(data[current])) data[current] = [];
      data[current].push(unquote(item[1]));
      continue;
    }

    const pair = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!pair) continue;
    current = pair[1];
    const value = pair[2].trim();

    if (value === '') data[current] = '';
    else if (value.startsWith('[') && value.endsWith(']')) {
      data[current] = value.slice(1, -1).split(',').map(unquote).filter(Boolean);
    } else data[current] = unquote(value);
  }
  return data;
}

function slugify(text) {
  return (
    String(text)
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9\s-]/g, '')
      .trim()
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .toLowerCase()
      .slice(0, 80) || 'share'
  );
}

function inline(text) {
  const codes = [];
  let html = text.replace(/`([^`\n]+)`/g, (_m, code) => {
    codes.push(code);
    return `\u0000C${codes.length - 1}\u0000`;
  });

  html = html.replace(/\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, label, href) => {
    const safe = /^(https?:|#|\/|\.\/)/i.test(href);
    return safe ? `<a href="${href}" rel="noreferrer">${label || href}</a>` : label;
  });
  html = html
    .replace(/\*\*([^\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+?)\*/g, '$1<em>$2</em>')
    .replace(/~~([^\n]+?)~~/g, '<del>$1</del>');
  html = html.replace(/(^|[\s(])#([\p{L}_][\p{L}\p{N}_/-]*)/gu, (_m, lead, tag) => {
    const slug = slugify(tag);
    return `${lead}<a class="tag" href="${url(`t/${slug}/`)}">#${tag}</a>`;
  });

  return html.replace(/\u0000C(\d+)\u0000/g, (_m, i) => `<code>${codes[Number(i)]}</code>`);
}

function renderMarkdown(body) {
  const lines = escapeHtml(body).split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const fence = line.match(/^\s*(```|~~~)\s*([\w-]*)\s*$/);
    if (fence) {
      const marker = fence[1];
      const language = fence[2];
      const buffer = [];
      i += 1;
      while (i < lines.length && !new RegExp(`^\\s*${marker}\\s*$`).test(lines[i])) {
        buffer.push(lines[i]);
        i += 1;
      }
      i += 1;
      const cls = language ? ` class="language-${language}"` : '';
      out.push(`<pre><code${cls}>${buffer.join('\n')}</code></pre>`);
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = Math.min(6, heading[1].length + 1); // the page owns h1
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push('<hr>');
      i += 1;
      continue;
    }

    if (/^\s*>/.test(line)) {
      const buffer = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        buffer.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      out.push(`<blockquote>${renderMarkdown(buffer.join('\n'))}</blockquote>`);
      continue;
    }

    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, ''));
        i += 1;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map((item) => `<li>${inline(item)}</li>`).join('')}</${tag}>`);
      continue;
    }

    const paragraph = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !/^\s*(#{1,6}\s|```|>|([-*+]|\d+[.)])\s)/.test(lines[i])) {
      paragraph.push(lines[i]);
      i += 1;
    }
    out.push(`<p>${paragraph.map(inline).join('<br>')}</p>`);
  }

  return out.join('\n');
}

// ---------------------------------------------------------------- sources

async function github(path) {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': USER_AGENT,
      ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub ${path} responded ${response.status} ${response.statusText}`);
  }
  return response.json();
}

async function rawFile(repo, branch, path) {
  const url = `https://raw.githubusercontent.com/${repo}/${branch}/${path}`;
  const response = await fetch(url, { headers: { 'user-agent': USER_AGENT } });
  if (!response.ok) return null;
  return response.text();
}

// Repositories carrying the topic. Public, unauthenticated browsing still works
// without a token at a lower rate limit; a token only raises it.
async function discoverRepos() {
  const items = [];
  const seen = new Set();
  let page = 1;

  for (;;) {
    const body = await github(
      `/search/repositories?q=${encodeURIComponent(`topic:${TOPIC}`)}&per_page=100&page=${page}`
    );
    for (const repo of body.items || []) {
      if (seen.has(repo.full_name)) continue;
      seen.add(repo.full_name);
      items.push(repo);
    }
    if (!body.items || body.items.length < 100) break;
    page += 1;
    if (page > 10) break;
  }

  return items;
}

async function collectLive() {
  const repos = await discoverRepos();
  const shares = [];

  for (const repo of repos) {
    const branch = repo.default_branch || 'main';
    let listing;
    try {
      listing = await github(`/repos/${repo.full_name}/contents/shares?ref=${branch}`);
    } catch {
      continue; // no shares folder
    }
    if (!Array.isArray(listing)) continue;

    for (const entry of listing) {
      if (entry.type !== 'file' || !entry.name.toLowerCase().endsWith('.md')) continue;
      if (entry.name.startsWith('.')) continue;

      const text = await rawFile(repo.full_name, branch, entry.path);
      if (!text) continue;
      shares.push({
        source: repo.full_name,
        htmlUrl: repo.html_url,
        stars: repo.stargazers_count || 0,
        path: entry.path,
        raw: text,
      });
    }
  }

  return shares;
}

// Offline mode: read fixtures so the site can be built before anything exists.
function collectFixtures() {
  const dir = join(ROOT, 'fixtures');
  if (!existsSync(dir)) return [];

  return readdirSync(dir)
    .filter((name) => name.endsWith('.md'))
    .map((name) => ({
      source: 'fixtures',
      htmlUrl: '',
      stars: 0,
      path: `fixtures/${name}`,
      raw: readFileSync(join(dir, name), 'utf8'),
    }));
}

// ---------------------------------------------------------------- model

function normalise(entry) {
  const { data, body } = splitFrontmatter(entry.raw);
  const title = String(data.title || '').trim() || 'Untitled share';
  const slug = String(data.slug || '').trim() || slugify(title);

  const tags = (Array.isArray(data.tags) ? data.tags : String(data.tags || '').split(','))
    .map((tag) => String(tag).trim().toLowerCase().replace(/^#/, ''))
    .filter(Boolean);

  // A repo can hold many shares, so the page id has to include the source.
  const id = `${slugify(entry.source)}--${slug}`;

  return {
    id,
    slug,
    title,
    tags: [...new Set(tags)].sort(),
    author: String(data.author || '').trim() || entry.source.split('/')[0],
    source: entry.source,
    htmlUrl: entry.htmlUrl,
    sourceUrl: data.source ? String(data.source) : '',
    published: String(data.published || ''),
    license: String(data.license || ''),
    excerpt: String(data.excerpt || '').replace(/\s+/g, ' ').trim(),
    body,
    html: renderMarkdown(body),
    words: body.split(/\s+/).filter(Boolean).length,
  };
}

// ---------------------------------------------------------------- templates

const LAYOUT = ({ title, description, body, search = true }) => `<!doctype html>
<html lang="en" data-base="${BASE}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="stylesheet" href="${url('style.css')}">
<link rel="icon" href="${url('icon.svg')}" type="image/svg+xml">
</head>
<body>
<header class="top">
  <a class="brand" href="${url('')}">
    <svg viewBox="0 0 48 48" aria-hidden="true"><path d="M12 40V16h8v24M28 40V16h8v24M12 22h24M12 30h24"/></svg>
    <span>Trellis shares</span>
  </a>
  ${search ? `<input id="search" type="search" placeholder="Search titles, tags, text" autocomplete="off">` : ''}
</header>
<main>${body}</main>
<footer class="foot">
  <p>Shared from local notebooks with <a href="https://github.com/vindeezies-ai-fromclaude/trellis">Trellis</a>. Every share is a Markdown file in its author's repository, published only after they approved that exact text.</p>
</footer>
<script src="${url('search.js')}" defer></script>
</body>
</html>`;

function shareCard(share) {
  return `<a class="card" href="${url(`s/${share.id}/`)}">
  <h2>${escapeHtml(share.title)}</h2>
  <p>${escapeHtml(share.excerpt || share.body.slice(0, 160).replace(/\s+/g, ' '))}</p>
  <div class="meta">
    <span>${escapeHtml(share.author)}</span>
    ${share.tags.slice(0, 4).map((tag) => `<span class="chip">#${escapeHtml(tag)}</span>`).join('')}
  </div>
</a>`;
}

// ---------------------------------------------------------------- build

function write(relative, content) {
  const target = join(OUT, relative);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, 'utf8');
}

function copy(from, to) {
  write(to, readFileSync(from, 'utf8'));
}

async function build() {
  const forceFixtures = process.argv.includes('--fixtures');
  const wantLive = !forceFixtures && (process.argv.includes('--live') || Boolean(TOKEN));

  let entries = [];
  let mode = 'fixtures';

  if (wantLive) {
    try {
      entries = await collectLive();
      mode = 'live';
    } catch (error) {
      // Never fall back to fixtures in a live build: the samples would deploy
      // as though somebody had published them.
      console.error(`Discovery failed: ${error.message}`);
      process.exit(1);
    }
    if (!entries.length) {
      console.error(
        `No repositories carry the "${TOPIC}" topic yet. Nothing to deploy. ` +
          'Publish a note with Agents/Tools/share.mjs, or run with --fixtures for a preview.'
      );
      process.exit(1);
    }
  } else {
    entries = collectFixtures();
    if (!entries.length) {
      console.error('No fixtures to build from and no live data requested.');
      process.exit(1);
    }
  }

  const shares = entries.map(normalise).sort((a, b) => b.published.localeCompare(a.published));

  const byTag = new Map();
  for (const share of shares) {
    for (const tag of share.tags) {
      if (!byTag.has(tag)) byTag.set(tag, []);
      byTag.get(tag).push(share);
    }
  }

  // A page id is only unique across sources, but a share slug on its own may
  // not be — refuse to silently overwrite instead of losing a page.
  const byId = new Map();
  for (const share of shares) {
    if (byId.has(share.id)) {
      console.warn(`Two shares resolve to ${share.id}; keeping the first.`);
      continue;
    }
    byId.set(share.id, share);
  }

  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  copy(join(ROOT, 'assets', 'style.css'), 'style.css');
  copy(join(ROOT, 'assets', 'search.js'), 'search.js');
  copy(join(ROOT, 'assets', 'icon.svg'), 'icon.svg');
  write('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${url('sitemap.xml')}\n`);

  write(
    'index.html',
    LAYOUT({
      title: 'Trellis shares — references by tag',
      description: 'Public references shared from local notebooks, indexed by tag.',
      body: `
<section class="lede">
  <h1>References people chose to share</h1>
  <p>Written offline, in plain Markdown, published only after the author approved the exact text. Browse by tag, or search.</p>
</section>
<section>
  <h2 class="section-head">Tags</h2>
  <div class="tags">${[...byTag.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([tag, list]) => `<a class="chip big" href="${url(`t/${slugify(tag)}/`)}">#${escapeHtml(tag)} <span>${list.length}</span></a>`)
    .join('')}</div>
</section>
<section>
  <h2 class="section-head">Latest</h2>
  <div class="grid">${shares.slice(0, 30).map(shareCard).join('') || '<p class="empty">Nothing published yet. Share a note from a vault to fill this page.</p>'}</div>
</section>
<section>
  <h2 class="section-head">How sharing works</h2>
  <ol class="steps">
    <li>Someone keeps notes in a folder on their own machine.</li>
    <li>An agent reads them, and offers to share one that answers a real question.</li>
    <li>It shows the exact text, and waits. <strong>Nothing is published without that yes.</strong></li>
    <li>The share becomes a Markdown file in the author's public repository.</li>
    <li>This site indexes every repository carrying the <code>${escapeHtml(TOPIC)}</code> topic.</li>
  </ol>
  <p class="note">There is no database here and no account to make. Taking a share down is a commit its author controls, and it disappears at the next rebuild.</p>
</section>`,
    })
  );

  for (const [tag, list] of byTag) {
    write(
      `t/${slugify(tag)}/index.html`,
      LAYOUT({
        title: `#${tag} — Trellis shares`,
        description: `${list.length} shared references tagged #${tag}.`,
        body: `
<a class="back" href="${url('')}">All tags</a>
<h1 class="page-head">#${escapeHtml(tag)}</h1>
<p class="sub">${list.length} shared reference${list.length === 1 ? '' : 's'}.</p>
<div class="grid">${list.map(shareCard).join('')}</div>`,
      })
    );
  }

  for (const share of byId.values()) {
    write(
      `s/${share.id}/index.html`,
      LAYOUT({
        title: `${share.title} — Trellis shares`,
        description: share.excerpt || share.title,
        body: `
<article class="share">
  <a class="back" href="${url('')}">All shares</a>
  <h1>${escapeHtml(share.title)}</h1>
  <div class="meta wide">
    <span class="by">${escapeHtml(share.author)}</span>
    ${share.tags.map((tag) => `<a class="chip" href="${url(`t/${slugify(tag)}/`)}">#${escapeHtml(tag)}</a>`).join('')}
    ${share.published ? `<span class="when">${escapeHtml(share.published.slice(0, 10))}</span>` : ''}
  </div>
  <div class="prose">${share.html}</div>
  <footer class="share-foot">
    <p>${share.words} words${share.license ? ` · ${escapeHtml(share.license)}` : ''}${
      share.htmlUrl ? ` · <a href="${share.htmlUrl}">the repository it lives in</a>` : ''
    }</p>
  </footer>
</article>`,
      })
    );
  }

  // Search index: small enough to ship whole, so search works offline and with
  // no server. Generated from the same model as the pages.
  const index = shares.map((share) => ({
    id: share.id,
    title: share.title,
    tags: share.tags,
    author: share.author,
    excerpt: share.excerpt,
    text: share.body.replace(/\s+/g, ' ').slice(0, 1600),
  }));
  write('search-index.json', JSON.stringify(index));

  write(
    'sitemap.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      [
        url(''),
        ...[...byId.keys()].map((id) => url(`s/${id}/`)),
        ...[...byTag.keys()].map((tag) => url(`t/${slugify(tag)}/`)),
      ]
        .map((location) => `  <url><loc>${location}</loc></url>`)
        .join('\n') +
      `\n</urlset>\n`
  );

  console.log(
    `Built ${byId.size} shares, ${byTag.size} tags from ${mode}${mode === 'fixtures' ? ' (fixtures — run with --live for real data)' : ''}.`
  );
}

build().catch((error) => {
  console.error(`build failed: ${error.message}`);
  process.exit(1);
});
