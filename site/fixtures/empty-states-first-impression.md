---
title: Empty states are the interface most users meet first
slug: empty-states-first-impression
tags: [ui-development, onboarding]
author: anon
published: 2026-04-18T14:30:00.000Z
license: MIT
excerpt: Every new user sees your empty state before they see your well-designed populated state. So it deserves more than a grey placeholder.
---

# Empty states are the interface most users meet first

You design the populated screen because that is the one in the screenshots.
Every user, on every new account, meets the empty one first.

## What an empty state has to do

1. **Say what goes here.** Not "No items" — "No projects yet".
2. **Say why it is empty.** First use, or a filter that matched nothing, or a
   permission. These are three different screens and conflating them is why
   people think their data vanished.
3. **Offer the one action that fills it.** A single primary button, not three.

## The filter case is the one that costs trust

A table that says "No results" after someone has narrowed a filter reads as
data loss if the surrounding layout does not make the filter obvious. Show the
active filters beside the message, and a way to clear them.

## Do not put a mascot in it

Illustration is not a substitute for information. The empty state is a
sentence, an action, and maybe a hint about what a filled one will look like.
Anything more is decoration standing where an explanation should be.

```text
No projects yet
Projects hold the notes and tasks for one piece of work.

[ New project ]
```
