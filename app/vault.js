'use strict';

// Vault: everything that touches the notes on disk.
//
// The vault is nothing but a folder of Markdown files. Nothing derived is ever
// written back into it — backlinks, tags, the link graph and the search index
// are all rebuilt from the files on each load. That is what keeps a vault
// mergeable with git: two machines can never disagree about generated data.

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', '.trash', '.obsidian', '.trellis']);
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_DEPTH = 10;

// ---------------------------------------------------------------- paths

function resolveInside(root, rel) {
  const base = path.resolve(root);
  const abs = path.resolve(base, rel);
  if (abs !== base && !abs.startsWith(base + path.sep)) {
    throw new Error('Path is outside the vault');
  }
  return abs;
}

function toPosix(rel) {
  return rel.split(path.sep).join('/');
}

async function walkMarkdown(root, rel = '', depth = 0, out = []) {
  if (depth > MAX_DEPTH) return out;
  let entries;
  try {
    entries = await fsp.readdir(path.join(root, rel), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const name = entry.name;
    if (name.startsWith('.')) continue;
    const childRel = rel ? `${rel}/${name}` : name;
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(name)) continue;
      await walkMarkdown(root, childRel, depth + 1, out);
    } else if (entry.isFile() && name.toLowerCase().endsWith('.md')) {
      out.push(childRel);
    }
  }
  return out;
}

// ---------------------------------------------------------------- frontmatter

function unquote(value) {
  const v = value.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1).replace(/\\"/g, '"');
  }
  return v;
}

// A deliberately small YAML reader: flat keys, inline arrays and dash lists.
// Anything it does not understand is ignored rather than reported as an error,
// so a vault written by another editor still opens.
function parseFrontmatterBlock(text) {
  const data = {};
  let currentKey = null;

  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;

    const listItem = line.match(/^\s*-\s+(.*)$/);
    if (listItem && currentKey) {
      if (!Array.isArray(data[currentKey])) data[currentKey] = [];
      data[currentKey].push(unquote(listItem[1]));
      continue;
    }

    const pair = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!pair) continue;

    const key = pair[1];
    const rawValue = pair[2].trim();
    currentKey = key;

    if (rawValue === '') {
      data[key] = '';
    } else if (rawValue.startsWith('[') && rawValue.endsWith(']')) {
      data[key] = rawValue
        .slice(1, -1)
        .split(',')
        .map((s) => unquote(s))
        .filter((s) => s !== '');
    } else {
      data[key] = unquote(rawValue);
    }
  }

  return data;
}

function splitFrontmatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/);
  if (!match) return { data: {}, body: raw, hasFrontmatter: false };
  return {
    data: parseFrontmatterBlock(match[1]),
    body: raw.slice(match[0].length),
    hasFrontmatter: true,
  };
}

function setFrontmatterField(raw, field, value) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/);
  if (!match) return raw;
  const block = match[1];
  const re = new RegExp(`^${field}\\s*:.*$`, 'm');
  const line = `${field}: ${value}`;
  const nextBlock = re.test(block) ? block.replace(re, line) : `${block}\n${line}`;
  return raw.replace(match[0], `---\n${nextBlock}\n---\n`);
}

// ---------------------------------------------------------------- parsing

function asList(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) {
    return value.split(',').map((v) => v.trim()).filter(Boolean);
  }
  return [];
}

function stripFences(md) {
  return md.replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1[^\n]*$/gm, '');
}

function stripInlineCode(md) {
  return md.replace(/`[^`\n]*`/g, ' ');
}

function firstHeading(body) {
  const match = stripFences(body).match(/^#[ \t]+(.+)$/m);
  return match ? match[1].trim() : '';
}

function headingsOf(body) {
  const out = [];
  for (const line of stripFences(body).split(/\r?\n/)) {
    const match = line.match(/^(#{1,6})[ \t]+(.+?)\s*$/);
    if (match) out.push({ level: match[1].length, text: match[2] });
  }
  return out;
}

function inlineTags(body) {
  const text = stripInlineCode(stripFences(body));
  const re = /(?:^|[\s([])#([\p{L}\p{N}_][\p{L}\p{N}_/-]*)/gu;
  const tags = new Set();
  let match;
  while ((match = re.exec(text)) !== null) tags.add(match[1]);
  return [...tags];
}

function outgoingLinks(body) {
  const text = stripInlineCode(stripFences(body));
  const re = /\[\[([^\]\n]+)\]\]/g;
  const links = [];
  const seen = new Set();
  let match;
  while ((match = re.exec(text)) !== null) {
    const inner = match[1];
    const pipe = inner.indexOf('|');
    const label = pipe === -1 ? '' : inner.slice(pipe + 1).trim();
    let target = pipe === -1 ? inner : inner.slice(0, pipe);
    const bracket = target.search(/[#^]/);
    if (bracket !== -1) target = target.slice(0, bracket);
    target = target.trim();
    if (!target || seen.has(target)) continue;
    seen.add(target);
    links.push({ target, label, anchor: match[0].startsWith('[[#') ? inner : '' });
  }
  return links;
}

function toPlainText(body) {
  return body
    .replace(/^[ \t]*(```|~~~)[^\n]*$/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => label || target)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}[ \t]+/gm, '')
    .replace(/[*_~`>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function baseWithoutExtension(rel) {
  return path.posix.basename(rel).replace(/\.md$/i, '');
}

function parseNote(rel, raw, stat) {
  const { data, body } = splitFrontmatter(raw);
  const headings = headingsOf(body);
  const plain = toPlainText(body);
  const title =
    (typeof data.title === 'string' && data.title.trim()) ||
    headings.find((h) => h.level === 1)?.text ||
    baseWithoutExtension(rel);

  const tags = [...new Set([...asList(data.tags), ...inlineTags(body)])].sort((a, b) =>
    a.localeCompare(b)
  );

  return {
    path: rel,
    id: typeof data.id === 'string' ? data.id : '',
    title,
    tags,
    aliases: asList(data.aliases),
    created: typeof data.created === 'string' ? data.created : '',
    updated: typeof data.updated === 'string' ? data.updated : '',
    from: typeof data.from === 'string' ? data.from : '',
    to: typeof data.to === 'string' ? data.to : '',
    thread: typeof data.thread === 'string' ? data.thread : '',
    inReplyTo: typeof data.in_reply_to === 'string' ? data.in_reply_to : '',
    sent: typeof data.sent === 'string' ? data.sent : '',
    mtime: stat ? stat.mtimeMs : 0,
    size: stat ? stat.size : raw.length,
    headings,
    excerpt: plain.slice(0, 200),
    plain,
    links: outgoingLinks(body),
    linksOut: [],
    backlinks: [],
    isSkill: /^skills\//i.test(rel),
    isMessage: /^agents\/messages\//i.test(rel),
  };
}

// ---------------------------------------------------------------- index

async function buildIndex(root) {
  const files = await walkMarkdown(root);
  const notes = [];

  for (const rel of files) {
    const abs = resolveInside(root, rel);
    let raw;
    let stat;
    try {
      stat = await fsp.stat(abs);
      if (stat.size > MAX_FILE_BYTES) continue;
      raw = await fsp.readFile(abs, 'utf8');
    } catch {
      continue;
    }
    notes.push(parseNote(toPosix(rel), raw, stat));
  }

  const lookup = new Map();
  const addKey = (key, rel) => {
    const normalised = String(key || '').trim().toLowerCase();
    if (!normalised || lookup.has(normalised)) return;
    lookup.set(normalised, rel);
  };

  for (const note of notes) {
    addKey(baseWithoutExtension(note.path), note.path);
    addKey(note.path.replace(/\.md$/i, ''), note.path);
    addKey(note.title, note.path);
    for (const alias of note.aliases) addKey(alias, note.path);
  }

  const byPath = new Map(notes.map((note) => [note.path, note]));

  for (const note of notes) {
    note.linksOut = note.links
      .map((link) => lookup.get(link.target.toLowerCase()) || null)
      .filter((target) => target && target !== note.path);
    note.linksOut = [...new Set(note.linksOut)];
  }

  for (const note of notes) {
    for (const target of note.linksOut) {
      const destination = byPath.get(target);
      if (destination) destination.backlinks.push(note.path);
    }
  }

  for (const note of notes) note.backlinks.sort();

  notes.sort((a, b) => a.path.localeCompare(b.path));
  return { vaultPath: root, builtAt: Date.now(), notes };
}

// The renderer needs the shape of the vault, not every word in it.
function toClientIndex(index) {
  return {
    vaultPath: index.vaultPath,
    builtAt: index.builtAt,
    notes: index.notes.map((note) => ({
      path: note.path,
      id: note.id,
      title: note.title,
      tags: note.tags,
      aliases: note.aliases,
      created: note.created,
      updated: note.updated,
      mtime: note.mtime,
      size: note.size,
      headings: note.headings,
      excerpt: note.excerpt,
      linksOut: note.linksOut,
      backlinks: note.backlinks,
      isSkill: note.isSkill,
      isMessage: note.isMessage,
      from: note.from,
      to: note.to,
      thread: note.thread,
      inReplyTo: note.inReplyTo,
      sent: note.sent,
    })),
  };
}

function tagCounts(index) {
  const counts = new Map();
  for (const note of index.notes) {
    for (const tag of note.tags) counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

// ---------------------------------------------------------------- search

function countOccurrences(haystack, needle) {
  if (!needle) return 0;
  let count = 0;
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return count;
    count += 1;
    from = at + needle.length;
    if (count >= 50) return count;
  }
}

function snippetFor(plain, terms) {
  const lower = plain.toLowerCase();
  let at = -1;
  for (const term of terms) {
    const found = lower.indexOf(term);
    if (found !== -1 && (at === -1 || found < at)) at = found;
  }
  if (at === -1) return plain.slice(0, 140);
  const start = Math.max(0, at - 60);
  const end = Math.min(plain.length, at + 120);
  return `${start > 0 ? '…' : ''}${plain.slice(start, end).trim()}${end < plain.length ? '…' : ''}`;
}

function searchNotes(index, query) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];

  const results = [];
  for (const note of index.notes) {
    const title = note.title.toLowerCase();
    const filename = baseWithoutExtension(note.path).toLowerCase();
    const tags = note.tags.join(' ').toLowerCase();
    const aliases = note.aliases.join(' ').toLowerCase();
    const headings = note.headings.map((h) => h.text).join(' ').toLowerCase();
    const plain = note.plain.toLowerCase();

    let score = 0;
    let matched = false;

    for (const term of terms) {
      let termScore = 0;
      if (title.includes(term)) termScore += 12;
      if (filename.includes(term)) termScore += 8;
      if (tags.includes(term)) termScore += 7;
      if (aliases.includes(term)) termScore += 6;
      if (headings.includes(term)) termScore += 4;
      termScore += Math.min(countOccurrences(plain, term), 10);
      if (termScore > 0) matched = true;
      score += termScore;
    }

    if (!matched) continue;
    results.push({
      path: note.path,
      title: note.title,
      tags: note.tags,
      score,
      snippet: snippetFor(note.plain, terms),
    });
  }

  results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return results.slice(0, 80);
}

// ---------------------------------------------------------------- writes

function slugify(title) {
  const slug = String(title)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .toLowerCase()
    .slice(0, 80)
    .replace(/^-|-$/g, '');
  return slug || 'untitled';
}

function newId() {
  return `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

async function uniquePath(root, slug) {
  let candidate = `${slug}.md`;
  let counter = 2;
  for (;;) {
    try {
      await fsp.access(resolveInside(root, candidate));
      candidate = `${slug}-${counter}.md`;
      counter += 1;
    } catch {
      return candidate;
    }
  }
}

async function createNote(root, title) {
  const cleanTitle = String(title || '').trim() || 'Untitled';
  const rel = await uniquePath(root, slugify(cleanTitle));
  const stamp = new Date().toISOString();
  const content = [
    '---',
    `id: ${newId()}`,
    `title: ${cleanTitle}`,
    `created: ${stamp}`,
    `updated: ${stamp}`,
    'tags: []',
    'aliases: []',
    '---',
    '',
    `# ${cleanTitle}`,
    '',
  ].join('\n');
  await fsp.writeFile(resolveInside(root, rel), content, 'utf8');
  return rel;
}

async function readNote(root, rel) {
  return fsp.readFile(resolveInside(root, rel), 'utf8');
}

async function writeNote(root, rel, content) {
  const abs = resolveInside(root, rel);
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  const next =
    /^---\r?\n[\s\S]*?\r?\n---/.test(content) && /^updated\s*:/m.test(content)
      ? setFrontmatterField(content, 'updated', new Date().toISOString())
      : content;
  await fsp.writeFile(abs, next, 'utf8');
  return next;
}

async function renameNote(root, rel, title) {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('A note needs a title');
  const dir = path.posix.dirname(rel);
  const slug = slugify(cleanTitle);
  const wanted = dir === '.' ? `${slug}.md` : `${dir}/${slug}.md`;
  if (wanted === rel) return rel;

  const from = resolveInside(root, rel);
  let to = resolveInside(root, wanted);
  let counter = 2;
  for (;;) {
    try {
      await fsp.access(to);
      const next = `${slug}-${counter}.md`;
      to = resolveInside(root, dir === '.' ? next : `${dir}/${next}`);
      counter += 1;
    } catch {
      break;
    }
  }
  await fsp.rename(from, to);
  return toPosix(path.relative(root, to));
}

// ---------------------------------------------------------------- mailbox
//
// One message is one file, named for when it was sent, who sent it, who it is
// for and a salt. A write is therefore a file *creation*, which two agents can
// do at the same moment without either losing the other's message — a single
// shared transcript could not, because a filesystem has no atomic append.

const AGENT_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function cleanAgentName(value) {
  const name = String(value || '').trim().toLowerCase();
  if (!AGENT_NAME.test(name) || name.length > 40) {
    throw new Error(
      `“${String(value || '').trim()}” is not an agent name — use lowercase letters, digits and hyphens`
    );
  }
  return name;
}

// ISO 8601 with - instead of :, as the mailbox skill describes: a colon shows
// as / in Finder and confuses a shell.
function filenameStamp(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/:/g, '-');
}

// Our frontmatter reader is deliberately flat, but another editor may parse the
// same file properly: a value containing : or # unquoted would become a
// different key. Quote only the values that need it.
function yamlString(value) {
  const text = String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!/[:#'"[\]{}]/.test(text)) return text;
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

async function sendMessage(root, message) {
  const from = cleanAgentName(message && message.from);
  const to = cleanAgentName(message && message.to);
  const body = String((message && message.body) || '').trim();
  if (!body) throw new Error('A message needs a few words in it');

  const thread = String((message && message.thread) || '').trim();
  const inReplyTo = String((message && message.inReplyTo) || '').trim();
  if (inReplyTo && !/^[a-z0-9][a-z0-9-]*$/i.test(inReplyTo)) {
    throw new Error('That in_reply_to is not a message id');
  }

  const now = new Date();
  const directory = resolveInside(root, 'Agents/Messages');
  await fsp.mkdir(directory, { recursive: true });

  const stamp = filenameStamp(now);
  const prefix = `${stamp}--${from}--to--${to}--`;

  // A salt, not the timestamp, is what changes when a name is taken, so two
  // messages from the same agent in the same second stay distinct.
  let id = '';
  for (let attempt = 0; attempt < 32 && !id; attempt += 1) {
    const salt = crypto.randomBytes(2).toString('hex');
    const candidate = `${prefix}${salt}`;
    try {
      await fsp.access(path.join(directory, `${candidate}.md`));
    } catch {
      id = candidate;
    }
  }
  if (!id) throw new Error('Could not find a free message name — try again');

  const heading = body.match(/^#[ \t]+(.+)$/m);
  const firstLine = heading ? heading[1] : body.split(/\r?\n/)[0];
  const title = yamlString(String(firstLine || '').slice(0, 72) || 'Message');

  const content = [
    '---',
    `id: ${id}`,
    `title: ${title}`,
    `from: ${from}`,
    `to: ${to}`,
    `sent: ${now.toISOString()}`,
    `thread: ${yamlString(thread)}`,
    `in_reply_to: ${yamlString(inReplyTo)}`,
    '---',
    '',
    body,
    '',
  ].join('\n');

  const rel = `Agents/Messages/${id}.md`;
  await fsp.writeFile(resolveInside(root, rel), content, 'utf8');
  return { path: rel, id };
}

// The roster is the list of agents that exist. A message addressed to a name
// that is not on it waits forever in a file nobody opens, so the app refuses
// that rather than letting an agent invent a recipient.
async function rosterNames(root) {
  let raw = '';
  try {
    raw = await fsp.readFile(resolveInside(root, 'Agents/Roster.md'), 'utf8');
  } catch {
    return [];
  }

  const names = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    // Only the table of working agents has a status in its last cell; the
    // retired table has two columns and is therefore skipped.
    if (cells.length < 3) continue;
    if (!/^(idle|busy|done)$/i.test(cells[cells.length - 1])) continue;
    const name = cells[0].replace(/`/g, '').trim().toLowerCase();
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

// ---------------------------------------------------------------- seeding

async function exists(target) {
  try {
    await fsp.access(target);
    return true;
  } catch {
    return false;
  }
}

async function seedVault(root, templatesDir) {
  const skills = path.join(root, 'Skills');
  if (!(await exists(skills)) && (await exists(path.join(templatesDir, 'Skills')))) {
    await fsp.cp(path.join(templatesDir, 'Skills'), skills, { recursive: true });
  }

  const agents = path.join(root, 'Agents');
  if (!(await exists(agents)) && (await exists(path.join(templatesDir, 'Agents')))) {
    await fsp.cp(path.join(templatesDir, 'Agents'), agents, { recursive: true });
  }
  // git does not track empty directories, so the mailbox folder is created on
  // demand rather than shipped: an agent writing the first message makes it.
  if (await exists(agents)) {
    await fsp.mkdir(path.join(agents, 'Messages'), { recursive: true });
  }

  const agentsFile = path.join(root, 'AGENTS.md');
  if (!(await exists(agentsFile))) {
    const template = path.join(templatesDir, 'AGENTS.md');
    if (await exists(template)) await fsp.copyFile(template, agentsFile);
  }

  // The welcome note is only seeded into a vault with no notes of the user's
  // own. Skills and the agent roster are scaffolding, not notes.
  const notes = await walkMarkdown(root);
  const userNotes = notes.filter((rel) => {
    const lower = rel.toLowerCase();
    return !lower.startsWith('skills/') && !lower.startsWith('agents/');
  });
  if (!userNotes.length) {
    const welcome = path.join(templatesDir, 'Welcome.md');
    if (await exists(welcome)) {
      await fsp.copyFile(welcome, path.join(root, 'Welcome.md'));
    }
  }
}

async function exportCopy(root, destination) {
  let copied = 0;
  await fsp.cp(root, destination, {
    recursive: true,
    filter: (source) => {
      const name = path.basename(source);
      const skip = name === '.git' || name === 'node_modules' || name === 'dist' || name === '.trash';
      if (!skip) copied += 1;
      return !skip;
    },
  });
  return copied;
}

module.exports = {
  buildIndex,
  toClientIndex,
  tagCounts,
  searchNotes,
  createNote,
  readNote,
  writeNote,
  renameNote,
  sendMessage,
  rosterNames,
  seedVault,
  exportCopy,
  resolveInside,
  slugify,
};
