# Trellis

<p align="center">
  <img src="build/icon.svg" width="112" height="112" alt="Trellis icon: a trellis lattice with one amber bead">
</p>

A local-first knowledge base for macOS, Windows and Linux. Your notes are plain
Markdown files in a folder you choose — no database, no account, no lock-in.

Built for people who want their notes to outlive the app that wrote them, and
for people who want an AI agent to be able to help without mangling them.

```
 ┌─ sidebar ────────┬─ note ───────────────────────┬─ details ────────┐
 │ Vault            │ Borrow checker            ⌘S │ Outline          │
 │ ⌕ Search         │ 1,204 words · edited 2 h ago  │ # Lifetimes      │
 │ Notes Tags Skills│                               │ Links out    3   │
 │  Welcome         │  The borrow checker is the    │ Backlinks    7   │
 │  Rust            │  interesting part here, and   │ Tags             │
 │  Borrow checker  │  [[ownership]] explains why.  │ #rust #research  │
 └──────────────────┴───────────────────────────────┴──────────────────┘
```

## What it does

- **Markdown editing** with a live preview, split view and word count.
- **`[[Wikilinks]]`** that resolve by filename, title or alias, with a
  backlinks panel that never goes stale.
- **Tags**, from frontmatter or inline `#tags`, with a tag filter.
- **Full-text search** ranked across titles, tags, aliases, headings and body.
- **Graph view** — a force-directed map of the vault, drag and zoom.
- **Local files** — the vault is a folder. Nothing is imported.
- **Git sync** using the `git` you already have, so your SSH keys and
  credential helper work as they are.
- **Export** a clean copy of the vault as plain Markdown at any time.
- **Built-in skills** — conventions an AI agent reads before touching a vault.
- **Agent mailbox** — several agents coordinating through one file per message,
  written from the Mail tab.
- **Sharing** — an agent offers to publish one note, you approve the exact text,
  and it becomes a tagged reference on a public site.

## Install

Builds are produced by GitHub Actions for both platforms:

- macOS: `Trellis-0.1.0.dmg` (unsigned — right-click, Open the first time)
- Windows: `Trellis Setup 0.1.0.exe`, or the `.zip`
- Linux: `Trellis-0.1.0.AppImage`, or the `.deb`

Download the artifact for your platform from the latest workflow run, or build
it yourself:

```bash
git clone https://github.com/vindeezies-ai-fromclaude/trellis.git
cd trellis
npm install
npm start           # run it
npm test            # run the tests
npm run dist        # package for the current platform
```

Requires Node 22 or newer. `git` is only needed for sync.

## The vault format

A vault is a folder. Every note is one `.md` file:

```markdown
---
id: 01j8xk3m-9f2a
title: Borrow checker
created: 2026-03-14T09:12:00.000Z
updated: 2026-03-15T18:04:00.000Z
tags: [rust, research]
aliases: [The borrow checker post]
---

# Borrow checker

The interesting part is that [[ownership]] and lifetimes are one mechanism
seen from two angles.
```

Every field is optional — a note with no frontmatter still opens, searches and
links. Notes written in Obsidian, Foam or plain Vim land here unchanged.

**Nothing derived is ever written to disk.** Backlinks, tag counts, the graph
and the search index are rebuilt from the files on each open. Two machines can
therefore never disagree about generated data, which is what makes a vault
merge cleanly in git.

## Built-in skills

The `Skills/` folder holds conventions as Markdown, so an AI agent (or a new
collaborator) can read the rules before editing:

| Skill | What it settles |
| --- | --- |
| `markdown-conventions` | the frontmatter shape and body rules |
| `linking` | when to link, when not to, and how to split a note |
| `tagging` | how tags stay few and useful |
| `note-types` | fleeting, literature, permanent, index, project |
| `ai-maintenance` | the edit ladder an agent must climb before restructuring |
| `agent-mailbox` | how several agents coordinate through message files |
| `sharing` | what may leave the machine, and the approval gate before it does |

`AGENTS.md` at the vault root is the entry point. Point Claude Code, Codex or
any agent at the vault and it reads that file first. Its skills list is
generated from the files, and refreshed on every vault open, so it cannot claim
a skill that moved. An `AGENTS.md` you have edited by hand is left alone.

The skills are ordinary notes: editable in the app, greppable in a terminal,
mergeable in git.

## The agent mailbox

When more than one agent works in a vault, they talk through `Agents/Messages/`
— **one file per message**:

```
Agents/
  Roster.md
  Messages/
    2026-05-01T12-00-00Z--architect--to--reviewer--a3f2.md
```

There is deliberately no shared `communication.md`. A single file means every
agent reads it, appends, and writes it back, and two writes in the same moment
lose one silently — a filesystem has no atomic append. One file per message
makes each write a file *creation*, which cannot collide, keeps the history
diffable, and leaves the conversation as notes you can open and link.

Whether a message is answered is **derived**, from `in_reply_to:` and
`thread:` across the folder, never stored. So nothing goes stale, and a vault
that synced badly cannot lie about what was read.

Set your agent name in the **Mail** tab to get a personal inbox, with a count
of unread messages on the tab.

## Architecture

| File | Role |
| --- | --- |
| `app/main.js` | window, IPC surface, vault watching, menus |
| `app/vault.js` | indexing, parsing, search, safe writes |
| `app/git.js` | sync by delegating to the system `git` |
| `app/preload.js` | the only bridge into the sandboxed renderer |
| `app/renderer/markdown.js` | the Markdown renderer (escape first, then build) |
| `app/renderer/graph.js` | the force-directed graph |
| `app/renderer/app.js` | the UI shell |
| `scripts/make-icon.mjs` | rasterises `build/icon.svg` to the PNG both platforms package |

No runtime dependencies. Electron and electron-builder are dev dependencies
only. The renderer runs sandboxed with context isolation, and a content
security policy that allows no remote code and no network requests.

## Roadmap

- [ ] Folder-level note organisation and drag to move
- [ ] Optional AI features through a provider key you supply
- [ ] Per-vault themes

## Licence

MIT
