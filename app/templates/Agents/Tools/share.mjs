#!/usr/bin/env node
// Publish one note from this vault to a public shares repository.
//
// Two safety properties, both deliberate:
//
//   1. Nothing is written until a human has seen exactly what would leave the
//      machine. Running without --yes only prints the file.
//   2. Publishing needs the hash of the bytes that were printed, so the note
//      cannot be edited between the approval and the push. If the file changed,
//      the hash no longer matches and nothing happens.
//
// The target repo is a normal git clone, so credentials are whatever git already
// uses here. No token is read, stored or passed around by this script.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const TOOL_DIR = dirname(fileURLToPath(import.meta.url));
const VAULT = resolve(TOOL_DIR, '..', '..');
const SHARE_DIR = join(VAULT, '.share');
const SHARES_DIR = join(SHARE_DIR, 'shares');

const HELP = `Share one note from this vault.

  node Agents/Tools/share.mjs --init <clone-url>    connect a public shares repo
  node Agents/Tools/share.mjs <note.md>             preview what would be published
  node Agents/Tools/share.mjs <note.md> --yes --hash <hash>
                                                    publish exactly that preview

Options:
  --tag <name>    add a tag (repeatable); tags already in the note are kept
  --license <id>  licence for the shared copy (default MIT)
`;

// ---------------------------------------------------------------- arguments

function parseArgs(argv) {
  const args = { notes: [], tags: [], license: 'MIT' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--init') args.init = argv[++i];
    else if (arg === '--tag') args.tags.push(argv[++i]);
    else if (arg === '--license') args.license = argv[++i] || 'MIT';
    else if (arg === '--yes') args.yes = true;
    else if (arg === '--hash') args.hash = argv[++i];
    else if (arg === '--help' || arg === '-h') args.help = true;
    else args.notes.push(arg);
  }
  return args;
}

// ---------------------------------------------------------------- frontmatter

function unquote(value) {
  const text = String(value).trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1);
  }
  return text;
}

function splitFrontmatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/);
  if (!match) return { data: {}, body: raw };
  return { data: parseFields(match[1]), body: raw.slice(match[0].length) };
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

function asList(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) {
    return value.split(',').map((v) => v.trim()).filter(Boolean);
  }
  return [];
}

// ---------------------------------------------------------------- sanitising

function slugify(text) {
  return (
    String(text)
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .toLowerCase()
      .slice(0, 70)
      .replace(/^-|-$/g, '') || 'shared-note'
  );
}

// A link to a note that is not being published leaks that note's title. Every
// wikilink becomes plain text: the label if there is one, the target if not.
function flattenLinks(body) {
  return body.replace(/\[\[([^\]\n]+)\]\]/g, (_match, inner) => {
    const pipe = inner.indexOf('|');
    const label = pipe === -1 ? '' : inner.slice(pipe + 1).trim();
    const target = (pipe === -1 ? inner : inner.slice(0, pipe)).trim();
    const name = target.replace(/[#^].*$/, '').trim();
    return label || name || target;
  });
}

function plainText(body) {
  return body
    .replace(/^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1[^\n]*$/gm, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}[ \t]+/gm, '')
    .replace(/[*_~`>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function gitValue(args, cwd) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function remoteOf(cwd) {
  const url = gitValue(['remote', 'get-url', 'origin'], cwd);
  if (!url) return '';
  return url
    .replace(/^git@github\.com:/, 'https://github.com/')
    .replace(/\.git$/, '');
}

function authorOf() {
  return (
    gitValue(['config', 'user.name'], VAULT) ||
    gitValue(['config', 'user.name'], process.cwd()) ||
    'anonymous'
  );
}

function buildShare(notePath, args) {
  const absolute = resolve(process.cwd(), notePath);
  if (!existsSync(absolute)) throw new Error(`No such note: ${notePath}`);

  const raw = readFileSync(absolute, 'utf8');
  const { data, body: rawBody } = splitFrontmatter(raw);

  // Comments are where people leave notes to themselves.
  const body = flattenLinks(rawBody.replace(/<!--[\s\S]*?-->/g, '')).trim();

  const title = String(data.title || '').trim() || basename(absolute, '.md');
  const slug = slugify(title);
  const tags = [...new Set([...asList(data.tags), ...args.tags].map((tag) => tag.toLowerCase().replace(/^#/, '')).filter(Boolean))].sort();

  const excerpt = plainText(body).slice(0, 180);
  const source = remoteOf(VAULT);

  const frontmatter = [
    '---',
    `title: ${title}`,
    `slug: ${slug}`,
    `tags: [${tags.join(', ')}]`,
    `author: ${authorOf()}`,
    ...(source ? [`source: ${source}`] : []),
    `published: ${new Date().toISOString()}`,
    `license: ${args.license}`,
    `excerpt: ${excerpt.replace(/\s+/g, ' ')}`,
    '---',
    '',
  ].join('\n');

  const content = `${frontmatter}${body}\n`;
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 12);
  return { slug, title, tags, body, content, hash, file: join(SHARES_DIR, `${slug}.md`) };
}

// ---------------------------------------------------------------- git

function run(args, cwd, label) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    const detail = String(error.stderr || error.message || '').trim();
    throw new Error(`${label} failed: ${detail}`);
  }
}

function initShareRepo(url) {
  if (!url) throw new Error('--init needs the clone URL of the public shares repository');
  if (existsSync(SHARE_DIR)) throw new Error('.share already exists — remove it to reconnect');

  run(['clone', url, SHARE_DIR], VAULT, 'git clone');
  mkdirSync(SHARES_DIR, { recursive: true });
  writeFileSync(join(SHARES_DIR, '.gitkeep'), '');
  run(['add', '-A'], SHARE_DIR, 'git add');
  try {
    run(['commit', '-m', 'Set up the shares folder'], SHARE_DIR, 'git commit');
    run(['push'], SHARE_DIR, 'git push');
  } catch {
    // An empty repo with a first commit already there is fine.
  }

  // The share clone must never end up inside the vault's own history: it is a
  // separate repository, and syncing a vault cannot carry a public copy of it.
  const gitignore = join(VAULT, '.gitignore');
  const line = '.share/';
  const existing = existsSync(gitignore) ? readFileSync(gitignore, 'utf8') : '';
  if (!existing.split(/\r?\n/).includes(line)) {
    appendFileSync(gitignore, `${existing.endsWith('\n') || !existing ? '' : '\n'}${line}\n`, 'utf8');
  }

  console.log(`Connected ${url}`);
  console.log(`Shares are written to ${SHARES_DIR}`);
  console.log('Make sure that repository is public, and give it the topic "trellis-share".');
}

function publish(share) {
  if (!existsSync(SHARE_DIR)) {
    throw new Error('No shares repository yet. Run --init <clone-url> first.');
  }

  mkdirSync(SHARES_DIR, { recursive: true });
  writeFileSync(share.file, share.content, 'utf8');

  run(['add', `shares/${share.slug}.md`], SHARE_DIR, 'git add');
  try {
    run(['commit', '-m', `share: ${share.title}`], SHARE_DIR, 'git commit');
  } catch {
    throw new Error('Nothing to publish: this share is already at that content.');
  }
  run(['push'], SHARE_DIR, 'git push');

  console.log(`Published ${share.slug}`);
  console.log(`  ${share.content.split('\n').length} lines, ${share.body.split(/\s+/).length} words`);
  console.log('  It appears on the site after the next index rebuild.');
}

// ---------------------------------------------------------------- main

function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log(HELP);
    return;
  }
  if (args.init !== undefined) {
    initShareRepo(args.init);
    return;
  }
  if (!args.notes.length) {
    console.log(HELP);
    process.exitCode = 1;
    return;
  }

  const share = buildShare(args.notes[0], args);

  if (!args.yes) {
    console.log('');
    console.log('================= THIS IS EXACTLY WHAT WOULD BE PUBLISHED =================');
    console.log(share.content);
    console.log('===========================================================================');
    console.log('');
    console.log(`destination : .share/shares/${share.slug}.md`);
    console.log(`tags        : ${share.tags.length ? share.tags.map((t) => `#${t}`).join(' ') : '(none — add --tag)'}`);
    console.log(`hash        : ${share.hash}`);
    console.log('');
    console.log('Show the block above to the person and ask whether to publish it.');
    console.log(`Only if they say yes, run: --yes --hash ${share.hash}`);
    process.exitCode = 2;
    return;
  }

  if (!args.hash) {
    throw new Error('Publishing needs --hash from a preview. Show the preview first.');
  }
  if (args.hash !== share.hash) {
    throw new Error(
      `The note changed since it was previewed (hash ${share.hash}, expected ${args.hash}). Preview it again and ask again.`
    );
  }

  publish(share);
}

try {
  main();
} catch (error) {
  console.error(`share: ${error.message}`);
  process.exitCode = 1;
}
