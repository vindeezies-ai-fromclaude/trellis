---
title: A design system starts with the boring parts
slug: design-system-boring-parts
tags: [ui-development, design-systems]
author: anon
source: https://github.com/vindeezies-ai-fromclaude/trellis
published: 2026-04-02T09:00:00.000Z
license: MIT
excerpt: The component library is the last thing you build, not the first. Spacing, type scale and colour decisions are what make the rest cheap.
---

# A design system starts with the boring parts

Most design system projects begin with a button. The button is the most
comfortable artefact to argue about, so it absorbs weeks, and the decisions
that would have made every later component cheap stay unmade.

## What to settle first

- **A spacing scale.** Eight values, no freehand pixels. Everything else
  derives from it, including the padding inside the button nobody has built.
- **A type scale.** Ratios, not sizes. Three or four steps is enough for an
  interface that is not a magazine.
- **Colour roles, not colours.** `surface`, `surface-raised`, `ink`, `ink-muted`,
  `accent`. A palette with names like `blue-400` forces every component to
  decide, which means they all decide differently.
- **One radius.** Two, if you truly need a distinct one for pills.

Once those four exist, adding a component is mostly assembly, and two people
building different components produce things that look related.

## The order that actually works

1. Tokens, as plain CSS custom properties. No build step, no theme provider.
2. Three components that already exist in the product, rebuilt on the tokens.
3. The documentation page for those three.
4. Only then, the component library.

## A warning about adoption

A design system nobody uses is a style guide. Ship it by rebuilding real
screens with it in the same week you publish it, or the old styles win by
inertia — they are already on screen, and yours is a branch.

> The measure of a design system is not how many components it has. It is how
> many screens were changed to use it in the month after it landed.
