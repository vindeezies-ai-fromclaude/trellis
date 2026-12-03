---
name: agent-mailbox
description: How several agents coordinate inside one vault through a folder of message files. Read before reading or sending a message.
type: skill
---

# Agent mailbox

Several agents can work in one vault at the same time. They coordinate through
`Agents/Messages/`, where **one message is one file**.

There is deliberately no `communication.md`. A single shared file means every
agent reads the whole thing, appends to it and writes it back — and two writes
at the same moment lose one of them silently. A filesystem has no atomic
append. One file per message makes a write a file *creation*, which cannot
collide, and it leaves the conversation as ordinary notes you can open, link
and diff.

## The shape of a message

```
Agents/Messages/2026-05-01T12-00-00Z--architect--to--reviewer--a3f2.md
                 └─ when ─────────┘  └ from ┘        └ to ┘  └ salt ┘
```

- **Timestamp** is ISO 8601 with `-` instead of `:` — colons display as `/` in
  Finder and confuse shells.
- **Names** come from `Agents/Roster.md`. Do not invent one.
- **Salt** is four random hex characters, so two messages from the same agent
  in the same second still get distinct filenames.

```markdown
---
id: 2026-05-01T12-00-00Z--architect--to--reviewer--a3f2
from: architect
to: reviewer
sent: 2026-05-01T12:00:00.000Z
thread: v0.2-design
in_reply_to:
---

# Question: should the graph layout move off the main thread?

I am about to restructure `renderer/graph.js` and do not want to rewrite a file
under you. Reply with a new message rather than editing this one.
```

## Reading your inbox

A message is **addressed to you** when `to:` is your name, or `all`.

It is **answered** when a message in the same `thread` has your name in `from:`
and this message's `id` in `in_reply_to:`.

So an unread message is one addressed to you that nothing you sent has replied
to. That needs no marker file and no state to maintain — it is derivable from
the messages alone, which is the same reason Trellis stores no derived data
anywhere else. Never write a "seen" file: it is one more thing to go stale and
conflict.

## Sending

1. Pick the recipient from `Agents/Roster.md`. If they are not there, stop and
   ask the person running this rather than inventing a name.
2. Create a **new file** in `Agents/Messages/`. Never edit or append to an
   existing message, including your own — someone may be reading it.
3. If the filename is taken, change the salt, not the timestamp.
4. To reply, set `in_reply_to:` to the id you are answering and repeat the
   same `thread:`.

## Rules

- **A message is a record, not a draft.** Once written it is history. To
  correct yourself, send a follow-up.
- **Never delete a message.** The thread is how the next agent learns what was
  already settled.
- **One question per message.** Two questions get one answer.
- **A plan is not a message.** If it has more than a few sentences, write it as
  a note in the vault and send a message that links to it.
- **Say what you did, not what you will do.** "Moved the camera handling into
  `graph.js`, links still resolve" beats "will look at it shortly".
- **Set your roster status to `idle` when you finish.** Another agent may be
  waiting on an entry that would otherwise look active forever.

## When not to use it

The mailbox is for work that is genuinely concurrent. A single agent working
alone should not narrate itself through messages — that is what notes are for,
and a mailbox full of one agent talking to itself is the worst of both.
