---
name: markdown-conventions
description: The file and frontmatter shape of every note in this vault. Read this before creating or restructuring a note.
type: skill
---

# Markdown conventions

## The note shape

```markdown
---
id: 01j8xk3m-9f2a
title: The exact sentence a person would say
created: 2026-03-14T09:12:00.000Z
updated: 2026-03-15T18:04:00.000Z
tags: [research, rust]
aliases: [The borrow checker post]
---

# The exact sentence a person would say

One paragraph of context, then the body.
```

## Field rules

| Field | Rule |
| --- | --- |
| `id` | Opaque, stable, never reused. Renaming a note must not change it. |
| `title` | Human-readable, carries spaces and capitals. The filename does not. |
| `created` | ISO 8601. Never change it. |
| `updated` | ISO 8601. Trellis maintains this on save. |
| `tags` | Inline array or dash list. Lowercase, hyphenated. |
| `aliases` | Other names the note is known by. Links resolve against these too. |

All fields are optional. A note with no frontmatter is still a valid note, so
never add frontmatter to someone else's file just to tidy it — add it when you
are already editing the note for another reason.

## Body rules

- **Filenames** are lowercase, hyphenated, ASCII where possible: `borrow-checker.md`.
- **One `#` H1**, matching `title`. The H1 is what a plain-text reader sees.
- **Headings go in order.** Do not jump from `#` to `###`; it breaks outlines.
- **Blank line before and after** headings, lists, tables and code fences.
- **Wrap prose at a sentence boundary, not a column.** One paragraph is one
  line in the source: this keeps diffs readable in git.
- **Code fences always get a language**, even if it is `text`.

## Why the shape is this strict

Trellis reads `title`, `tags` and `aliases` without a YAML dependency, and it
rebuilds every backlink from `[[...]]` on each open. A note that follows this
shape is searchable, linked and reachable by URL-free name. A note that does
not still opens — it is just less connected.
