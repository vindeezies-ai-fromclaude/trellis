# Trellis shares

A static site that indexes public references people chose to share from their
local Trellis notebooks, by tag.

- **No database.** A share is a Markdown file in its author's public repository.
- **No accounts.** Anyone can browse and search.
- **No publishing by the site.** An agent proposes a share, a person approves
  that exact text, and the agent pushes it.

## How a share gets here

1. Someone keeps notes in a vault, a folder of `.md` files on their machine.
2. An agent points at the vault and offers to share a note that answers a real
   question.
3. It shows the exact text that would leave the machine and waits. Publishing
   needs the hash of the preview, so what goes public is what was approved.
4. The share becomes `shares/<slug>.md` in the author's public repository.
5. This site finds every repository with the **`trellis-share`** topic, reads
   its `shares/` folder, and builds a page per share and per tag.

Taking something down is a commit in that repository. It disappears from the
site at the next rebuild.

## The wire format

A published file is a normal Markdown note with frontmatter:

```markdown
---
title: A design system starts with the boring parts
slug: design-system-boring-parts
tags: [ui-development, design-systems]
author: anon
source: https://github.com/someone/their-vault
published: 2026-04-02T09:00:00.000Z
license: MIT
excerpt: The component library is the last thing you build, not the first.
---

The body, unchanged from the note.
```

Only these fields are published. Vault-only fields such as `id` and `aliases`
are dropped, HTML comments are stripped, and `[[wikilinks]]` are flattened to
plain text so a link to a *private* note cannot leak that note's title.

## Running it

```bash
node site/scripts/build.mjs             # fixtures, no network — for local work
node site/scripts/build.mjs --live      # discover repositories via the GitHub API
node site/scripts/build.mjs --fixtures  # force fixtures
```

All three write `site/dist/`.

The distinction matters more than it looks. A `--live` build that finds nothing
**fails**; it never silently falls back to the samples, because deploying them
would present fixture notes as if someone had published them. Fixtures are for
local work and for CI smoke tests only.

`SITE_BASE` prefixes every URL. A project site on GitHub Pages lives under
`/trellis`, not at the domain root, so hard-coded `/style.css` and `/s/...`
would 404 there. The Pages workflow passes `steps.pages.outputs.base_path`;
leave it empty for a user/org site at a domain root.

Deployment is GitHub Pages via `.github/workflows/pages.yml`, rebuilt hourly so
new shares appear without anyone pressing anything. The workflow runs
`configure-pages` before the build, so a repository with Pages switched off
fails at that step with a clear message instead of deploying a blank site.

## Layout

| Path | Role |
| --- | --- |
| `site/scripts/build.mjs` | discovery, Markdown rendering, page generation |
| `site/assets/style.css` | the whole visual design |
| `site/assets/search.js` | client-side search over `search-index.json` |
| `site/fixtures/` | sample shares for offline builds |
