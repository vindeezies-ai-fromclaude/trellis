'use strict';

// Git sync by delegating to the git the user already has installed.
//
// Shelling out rather than bundling a JavaScript git gives three things for
// free: SSH keys and the system credential helper work as they already are,
// nothing has to be re-implemented, and no access token is ever stored by the
// app. If git is missing the app says so and stays usable — sync is optional.

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const exec = promisify(execFile);

const TIMEOUT_MS = 120000;

async function run(cwd, args) {
  try {
    const { stdout, stderr } = await exec('git', args, {
      cwd,
      timeout: TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return { ok: true, stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim() };
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { ok: false, missing: true, error: 'git is not installed on this system' };
    }
    const detail = String(error.stderr || error.stdout || error.message || '').trim();
    return { ok: false, error: detail || 'git failed', stdout: String(error.stdout || '').trim() };
  }
}

async function isRepo(cwd) {
  const result = await run(cwd, ['rev-parse', '--is-inside-work-tree']);
  return result.ok && result.stdout === 'true';
}

async function status(cwd) {
  if (!(await isRepo(cwd))) {
    return {
      ok: true,
      isRepo: false,
      branch: '',
      remote: '',
      changes: [],
      ahead: 0,
      behind: 0,
      hasUpstream: false,
    };
  }

  const [branchResult, remoteResult, porcelain, counts] = await Promise.all([
    run(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']),
    run(cwd, ['remote', 'get-url', 'origin']),
    run(cwd, ['status', '--porcelain=v1']),
    run(cwd, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}']),
  ]);

  if (porcelain.missing || branchResult.missing) {
    return { ok: false, missing: true, error: 'git is not installed on this system' };
  }

  const changes = porcelain.ok && porcelain.stdout ? porcelain.stdout.split('\n') : [];
  let ahead = 0;
  let behind = 0;
  if (counts.ok && counts.stdout) {
    const [left, right] = counts.stdout.split(/\s+/).map((n) => Number.parseInt(n, 10) || 0);
    ahead = left;
    behind = right;
  }

  return {
    ok: true,
    isRepo: true,
    branch: branchResult.ok ? branchResult.stdout : '',
    remote: remoteResult.ok ? remoteResult.stdout.trim() : '',
    changes,
    changedCount: changes.length,
    ahead,
    behind,
    hasUpstream: counts.ok,
  };
}

async function init(cwd, remote) {
  const existing = await isRepo(cwd);
  if (!existing) {
    const created = await run(cwd, ['init', '-b', 'main']);
    if (!created.ok) {
      // Older git versions do not know -b.
      const fallback = await run(cwd, ['init']);
      if (!fallback.ok) return fallback;
    }
  }
  if (remote) return setRemote(cwd, remote);
  return { ok: true };
}

async function setRemote(cwd, remote) {
  const trimmed = String(remote || '').trim();
  if (!trimmed) return { ok: false, error: 'A remote URL is required' };

  const current = await run(cwd, ['remote', 'get-url', 'origin']);
  const args = current.ok ? ['remote', 'set-url', 'origin', trimmed] : ['remote', 'add', 'origin', trimmed];
  return run(cwd, args);
}

async function commit(cwd, message) {
  const text = String(message || '').trim() || `Trellis: ${new Date().toISOString()}`;
  const added = await run(cwd, ['add', '-A']);
  if (!added.ok) return added;

  const committed = await run(cwd, ['commit', '-m', text]);
  if (committed.ok) return committed;

  const combined = `${committed.error} ${committed.stdout || ''}`;
  if (/nothing to commit|no changes added/i.test(combined)) {
    return { ok: true, stdout: 'Nothing to commit' };
  }
  return committed;
}

async function pull(cwd) {
  const result = await run(cwd, ['pull', '--ff-only']);
  if (result.ok) return result;
  if (/diverged|non-fast-forward/i.test(result.error)) {
    return {
      ok: false,
      error:
        'This vault has diverged from the remote. Pull from a terminal with a merge, then try again.',
    };
  }
  return result;
}

async function push(cwd) {
  const result = await run(cwd, ['push']);
  if (result.ok) return result;
  if (/no upstream branch/i.test(result.error)) {
    const branch = await run(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (branch.ok) return run(cwd, ['push', '-u', 'origin', branch.stdout]);
  }
  return result;
}

module.exports = { status, init, setRemote, commit, pull, push, isRepo };
