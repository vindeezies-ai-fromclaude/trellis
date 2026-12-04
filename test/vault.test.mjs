import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const vault = require('../app/vault.js');

// app/ is a CommonJS package, so the vault is required rather than imported.

function freshVault(files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'trellis-'));
  for (const [rel, content] of Object.entries(files)) {
    const target = join(root, rel);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, 'utf8');
  }
  return root;
}

const BORROW = `---
id: n1
title: Borrow checker
tags: [rust]
aliases: [The borrow checker post]
---

# Borrow checker

See [[ownership]] and #research for the rest.
`;

test('frontmatter, inline tags, links and backlinks are indexed', async () => {
  const root = freshVault({ 'Borrow checker.md': BORROW, 'ownership.md': '# Ownership\n' });
  const index = await vault.buildIndex(root);

  const note = index.notes.find((entry) => entry.path === 'Borrow checker.md');
  assert.ok(note, 'the note was not indexed');
  assert.equal(note.title, 'Borrow checker');
  assert.deepEqual(note.tags, ['research', 'rust']);
  assert.deepEqual(note.linksOut, ['ownership.md']);

  const ownership = index.notes.find((entry) => entry.path === 'ownership.md');
  assert.deepEqual(ownership.backlinks, ['Borrow checker.md']);
});

test('a link resolves through an alias, and a broken one does not', async () => {
  const root = freshVault({
    'Borrow checker.md': BORROW,
    'ownership.md': 'See [[The borrow checker post]] and [[Nowhere]].\n',
  });
  const index = await vault.buildIndex(root);
  const ownership = index.notes.find((entry) => entry.path === 'ownership.md');
  assert.deepEqual(ownership.linksOut, ['Borrow checker.md']);
});

test('search ranks a title hit above a body mention', async () => {
  const root = freshVault({
    'Borrow checker.md': BORROW,
    'Ownership.md': '# Ownership\n\nThe borrow checker appears once here.\n',
  });
  const index = await vault.buildIndex(root);
  const results = vault.searchNotes(index, 'borrow');
  assert.ok(results.length >= 2, 'both notes mention the word');
  assert.equal(results[0].path, 'Borrow checker.md');
});

test('a message is one file named for when, who and a salt', async () => {
  const root = freshVault();
  const sent = await vault.sendMessage(root, {
    from: 'Architect',
    to: 'reviewer',
    thread: 'v0.2 design',
    body: 'Should the graph layout move off the main thread?',
  });

  assert.match(
    sent.path,
    /^Agents\/Messages\/\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ--architect--to--reviewer--[0-9a-f]{4}\.md$/
  );

  const raw = readFileSync(join(root, sent.path), 'utf8');
  assert.match(raw, /^from: architect$/m);
  assert.match(raw, /^to: reviewer$/m);
  assert.match(raw, /^in_reply_to: $/m);

  const index = await vault.buildIndex(root);
  const message = index.notes[0];
  assert.equal(message.isMessage, true);
  assert.equal(message.from, 'architect');
  assert.equal(message.to, 'reviewer');
  assert.equal(message.inReplyTo, '');
  assert.equal(message.id, sent.id);
  assert.equal(message.thread, 'v0.2 design');
});

test('a reply names the message it answers and repeats the thread', async () => {
  const root = freshVault();
  const question = await vault.sendMessage(root, {
    from: 'architect',
    to: 'reviewer',
    thread: 'v0.2 design',
    body: 'Should the layout move off the main thread?',
  });
  const answer = await vault.sendMessage(root, {
    from: 'reviewer',
    to: 'architect',
    thread: 'v0.2 design',
    inReplyTo: question.id,
    body: 'Yes — it blocks typing otherwise.',
  });

  const index = await vault.buildIndex(root);
  const reply = index.notes.find((note) => note.id === answer.id);
  assert.equal(reply.inReplyTo, question.id);
  assert.equal(reply.thread, 'v0.2 design');
});

test('two messages in the same second never share a name', async () => {
  const root = freshVault();
  const first = await vault.sendMessage(root, { from: 'architect', to: 'writer', body: 'One.' });
  const second = await vault.sendMessage(root, { from: 'architect', to: 'writer', body: 'Two.' });
  assert.notEqual(first.path, second.path);
});

test('a message cannot be addressed outside the mailbox', async () => {
  const root = freshVault();
  const send = (message) => vault.sendMessage(root, message);

  await assert.rejects(send({ from: 'architect', to: '../../etc/passwd', body: 'x' }));
  await assert.rejects(send({ from: 'architect', to: 'reviewer', body: '   ' }));
  await assert.rejects(send({ from: '', to: 'reviewer', body: 'x' }));
  await assert.rejects(
    send({ from: 'architect', to: 'reviewer', body: 'x', inReplyTo: '../escape' })
  );
});

test('the roster lists working agents, not retired ones', async () => {
  const root = freshVault({
    'Agents/Roster.md': [
      '# Agent roster',
      '',
      '| Agent | Role | Status |',
      '| --- | --- | --- |',
      '| `architect` | structure, conventions | idle |',
      '| `writer` | prose and editing | busy |',
      '',
      '## Retired agent',
      '',
      '| Retired agent | Last active |',
      '| --- | --- |',
      '| `old-hand` | 2026-01-02 |',
      '',
    ].join('\n'),
  });

  assert.deepEqual(await vault.rosterNames(root), ['architect', 'writer']);
  assert.deepEqual(await vault.rosterNames(freshVault()), []);
});
