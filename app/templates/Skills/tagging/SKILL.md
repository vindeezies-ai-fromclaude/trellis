---
name: tagging
description: How tags are chosen and kept few. Read before adding a tag to any note.
type: skill
---

# Tagging

## The rule

A tag is a **filter you would actually use**, not a category that happens to
fit. If you would never open the tag to see everything under it, it should be
a link or nothing.

Aim for 5–15 tags across a whole vault. Past that, tags stop being filters and
become noise.

## Shape

- Lowercase, hyphenated: `#machine-learning`, not `#MachineLearning`.
- Nested with a slash when there is a real hierarchy: `#project/trellis`.
  Trellis does not expand the parent automatically, so use nesting only when
  you want the specific child.
- No plurals-versus-singular split. Pick `#book` and stay with it.
- No tags that restate the folder. A note in `Projects/` does not need
  `#project`.

## Where tags go

Prefer the frontmatter `tags:` list for tags that describe the note as a
whole. Use inline `#tags` only when a tag fires on one sentence, because
inline tags are about a passage, not the document.

```markdown
---
tags: [research, rust]
---

The borrow checker is the interesting part here. #opinion
```

## Merging tags

If two tags mean the same thing, keep the one with more notes, add the other
to it, and remove the loser from every note in the same change. A rename
across the vault is a mechanical edit: it should not arrive bundled with new
prose.
