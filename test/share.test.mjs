import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// share.mjs publishes to the internet, so these tests are deliberately only
// about the parts that cannot: the preview, and the two refusals. Publishing
// itself needs a real shares repository and is not touched here.

const SHARE = join(dirname(fileURLToPath(import.meta.url)), '..', 'app', 'templates', 'Agents', 'Tools', 'share.mjs');

function freshVault(files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'trellis-share-'));
  for (const [rel, content] of Object.entries(files)) {
    writeFileSync(join(root, rel), content, 'utf8');
  }
  return root;
}

function run(args, cwd) {
  const result = spawnSync(process.execPath, [SHARE, ...args], { cwd, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '' };
}

const NOTE = [
  '---',
  'id: secret-id-01',
  'title: Private note',
  'tags: [rust]',
  'aliases: [Secret alias]',
  '---',
  '',
  'See [[Some Private Note]] for the rest.',
  '',
].join('\n');

test('a preview prints what would leave, and writes nothing', () => {
  const root = freshVault({ 'Private.md': NOTE });
  const before = readdirSync(root).sort();

  const result = run([join(root, 'Private.md'), '--tag', 'UI-Development'], root);

  assert.equal(result.status, 2, 'a preview must not publish on its own');
  assert.match(result.stdout, /#ui-development/, 'the new tag is lowercased and shown');
  assert.match(result.stdout, /hash\s+:/, 'the approval hash is shown');
  assert.deepEqual(readdirSync(root).sort(), before, 'the preview wrote nothing');
});

test('a preview drops private fields and leaves no live link', () => {
  const root = freshVault({ 'Private.md': NOTE });
  const result = run([join(root, 'Private.md')], root);

  assert.equal(result.stdout.includes('secret-id-01'), false, 'id must not leave');
  assert.equal(result.stdout.includes('Secret alias'), false, 'aliases must not leave');
  assert.equal(result.stdout.includes('[['), false, 'a wikilink must not leave as a link');
});

test('publishing without a preview hash is refused', () => {
  const root = freshVault({ 'Note.md': '# Note\n\nText.\n' });
  const result = run([join(root, 'Note.md'), '--yes'], root);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /needs --hash/);
});

test('a note edited after the preview is not published', () => {
  const root = freshVault({ 'Note.md': '# Note\n\nText.\n' });
  const preview = run([join(root, 'Note.md')], root);
  assert.equal(preview.status, 2);

  writeFileSync(join(root, 'Note.md'), '# Note\n\nEdited after the approval.\n', 'utf8');
  const result = run([join(root, 'Note.md'), '--yes', '--hash', '000000000000'], root);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /changed since it was previewed/);
});
