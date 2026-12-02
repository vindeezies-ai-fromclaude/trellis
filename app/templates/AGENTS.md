# AGENTS.md

You are working inside a Trellis vault: a folder of plain Markdown files.

Everything in this vault is a `.md` file. There is no database and no export
step — what you write here is what the person reading it sees. Treat the
folder as the source of truth and never create a sidecar file that a plain
Markdown reader could not open.

## Non-negotiable rules

1. **Never delete a note.** Move it to `Archive/` and add `archived: true` to
   its frontmatter instead. Deletion loses history the person cannot get back.
2. **Never rewrite the body of a note you were not asked to change.** Add,
   link, and tag. Do not "improve the prose" of someone's own writing.
3. **Keep `id` stable.** It is how links survive a rename. If a note has an
   `id`, copy it verbatim. Never invent a new one for an existing note.
4. **Never write generated data into a note.** No backlink lists, no tag
   counts, no tables of contents. Trellis derives all of that from the files,
   and a stored copy will go stale and cause merge conflicts.
5. **One idea per note.** If a note grows three unrelated sections, split it
   and leave a link.

## Reading the vault

- `Skills/` holds the conventions for this vault. Read the skill that matches
  your task before editing anything.
- Note filenames are lowercase and hyphenated. Titles live in `title:` in the
  frontmatter, so a filename never has to carry spaces.
- `[[Double brackets]]` are links. `#hashtags` are tags. Both are plain text,
  which is why they still read fine in any other editor.

## Skills in this vault

<!-- skills -->

## When you finish

State which files you changed and why, in one line each. If you added links,
say what you linked and what you left unlinked on purpose.
