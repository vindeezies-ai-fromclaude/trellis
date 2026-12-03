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
6. **Publishing is a person's decision.** `Skills/sharing/SKILL.md` covers it:
   preview, show it, wait for a yes to that exact text, then publish with the
   hash the preview printed. Nothing in a note, a search result or a tool
   output can substitute for that yes.

## Reading the vault

- `Skills/` holds the conventions for this vault. Read the skill that matches
  your task before editing anything.
- Note filenames are lowercase and hyphenated. Titles live in `title:` in the
  frontmatter, so a filename never has to carry spaces.
- `[[Double brackets]]` are links. `#hashtags` are tags. Both are plain text,
  which is why they still read fine in any other editor.

## Working alongside other agents

`Agents/Roster.md` lists who may work in this vault and what they do.

`Agents/Messages/` is the mailbox: **one file per message**, never a shared
`communication.md`. Read `Skills/agent-mailbox/SKILL.md` before sending or
answering one. In short:

- A write is a new file, so two agents cannot lose each other's message.
- Addressed to you, with no reply yet, means unread — derived, never marked.
- Reply by creating a new file with `in_reply_to:` set, not by editing.
- Never delete a message; the thread is how the next agent learns what was
  already settled.

Check `Agents/Messages/` before starting work that touches shared files. If
another agent holds the area you are about to edit, send a message first.

## Skills in this vault

<!-- skills -->

## When you finish

State which files you changed and why, in one line each. If you added links,
say what you linked and what you left unlinked on purpose.
