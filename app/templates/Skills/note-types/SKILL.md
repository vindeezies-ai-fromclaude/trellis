---
name: note-types
description: The handful of note shapes this vault uses, and when to reach for each.
type: skill
---

# Note types

Five shapes cover almost everything. Do not invent a sixth without a reason
you can write down.

## Fleeting note

Capture, no structure, one line is fine. Lives in `Inbox/`. Gets deleted or
promoted within a week — an inbox that only grows is a diary.

## Literature note

What someone else said, in your words, with the source at the top.

```markdown
---
tags: [literature]
source: https://example.com/the-post
---

# What the post actually argues

The claim, in one sentence.
```

The body is what you understood, never a copy of the original. If you need the
original, link it. Quoting long passages into a vault makes it a worse mirror
of the web, not a better notebook.

## Permanent note

One idea, written as a claim someone could disagree with. The title is the
claim: "Naming is the load-bearing part of the design", not "Naming notes".
Its body says what it rests on, and links the notes it builds on.

## Index note

A map of content for one area. Starts with a sentence saying what the area is
about, then a short, curated list of links with one clause each on why they
are there. An index note is edited by hand; it is not generated, because the
selection is the value.

```markdown
# Rust

Notes on the language itself, not on the projects using it.

- [[Borrow checker]] — the mental model I actually use
- [[Ownership and temporaries]] — the case that broke my model
```

## Project note

Something with a finish line. Has an owner, a state, and a next action, and it
gets archived when it is done rather than deleted.

## Choosing

If you cannot tell which shape a note is, it is probably two notes. Split it
before adding more to it.
