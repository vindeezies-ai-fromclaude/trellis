---
name: linking
description: How to connect notes so the graph and backlinks stay useful. Read before adding links or splitting a note.
type: skill
---

# Linking

## The syntax

```markdown
[[Borrow checker]]                 link to a note by title
[[borrow-checker]]                 by filename — same note
[[Borrow checker|the compiler]]    shown as different text
[[Borrow checker#Lifetimes]]       a link to a heading inside it
[[Borrow checker^quote-3]]         a link to a block by its anchor
```

Link targets resolve against, in order: filename, title, alias. So renaming a
file does not break a link written against the title, and adding an alias is
the cheap way to make a note findable under a second name.

## When to link

Link when the sentence would make a reader want the other note:

- "This is the same trade-off as [[eventual consistency]]." — yes.
- "See [[Borrow checker]] for more." — no. That is a table of contents, and
  Trellis already shows backlinks.

A link in the middle of a sentence carries meaning. A pile of links at the
bottom carries none, and it rots.

## When not to link

- Do not link every mention of a word. Link the first meaningful mention, in
  the sentence where the connection is actually being made.
- Do not create a note just to hold a link. A note earns its existence by
  having content.
- Do not link to a note you have not read. A wrong link costs more than a
  missing one.

## Anchors

Heading links survive editing the body but not renaming the heading. Block
anchors (`^id`) survive both. Use a heading link for something structural,
such as a whole section, and a block anchor for a single claim you want to
quote somewhere else.

## Splitting a note

When a note outgrows one idea:

1. Create the new note with the section's own title.
2. Move the section across, unchanged.
3. Leave one line in the original: a sentence ending in the new link, not a
   bare `[[link]]` on its own line.
4. Check the backlinks panel of both notes afterwards. Anything that pointed
   at the old note now points at a note that no longer covers that ground.
