import { renderMarkdown } from './markdown.js';
import { GraphView } from './graph.js';

const api = window.trellis;
const $ = (selector) => document.querySelector(selector);

const state = {
  index: null,
  notes: [],
  byPath: new Map(),
  linkLookup: null,
  activePath: null,
  content: '',
  savedContent: '',
  view: 'read',
  tab: 'notes',
  agent: '',
  query: '',
  results: null,
  dirty: false,
  saveTimer: null,
  searchTimer: null,
  refreshTimer: null,
  refreshing: false,
  git: null,
};

// ------------------------------------------------------------------ helpers

const debounce = (fn, wait) => {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
};

let toastTimer = null;
function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('is-visible'), 2600);
}

function relativeTime(timestamp) {
  if (!timestamp) return '';
  const seconds = Math.round((Date.now() - timestamp) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  if (seconds < 86400 * 30) return `${Math.round(seconds / 86400)} d ago`;
  return new Date(timestamp).toLocaleDateString();
}

function baseName(path) {
  return path.split('/').pop().replace(/\.md$/i, '');
}

function words(text) {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

// ------------------------------------------------------------------ dialog

function openDialog({ title, message = '', value = '', placeholder = '', okLabel = 'Save', withInput = true }) {
  return new Promise((resolve) => {
    const dialog = $('#dialog');
    const input = $('#dialog-input');
    $('#dialog-title').textContent = title;
    const messageElement = $('#dialog-message');
    messageElement.textContent = message;
    messageElement.hidden = !message;
    $('#dialog-ok').textContent = okLabel;
    input.hidden = !withInput;
    input.value = value;
    input.placeholder = placeholder;
    dialog.returnValue = 'cancel';

    const onClose = () => {
      dialog.removeEventListener('close', onClose);
      if (dialog.returnValue !== 'ok') return resolve(null);
      resolve(withInput ? input.value : true);
    };
    dialog.addEventListener('close', onClose);
    dialog.showModal();
    if (withInput) {
      input.focus();
      input.select();
    } else {
      $('#dialog-ok').focus();
    }
  });
}

const askText = (options) => openDialog({ ...options, withInput: true });
const askConfirm = (options) => openDialog({ ...options, withInput: false });

// ------------------------------------------------------------------ index

function applyIndex(index) {
  state.index = index;
  state.notes = index.notes || [];
  state.byPath = new Map(state.notes.map((note) => [note.path, note]));
  state.linkLookup = null;
  renderList();
  renderPanel();
  updateMessageBadge();
  if (graph && !$('#graph-view').hidden) graph.setData(state.notes);
}

// ------------------------------------------------------------ mailbox

function messages() {
  return state.notes
    .filter((note) => note.isMessage)
    .sort((a, b) => b.mtime - a.mtime);
}

function normName(value) {
  return String(value || '').trim().toLowerCase();
}

function messageId(message) {
  return message.id || message.path.split('/').pop().replace(/\.md$/i, '');
}

function messageFrom(message) {
  return message.from || messageId(message).split('--')[1] || '';
}

function messageTo(message) {
  return message.to || messageId(message).split('--')[2] || '';
}

function isAnswered(message) {
  const id = normName(messageId(message));
  const thread = normName(message.thread);

  return state.notes.some((other) => {
    if (!other.isMessage) return false;
    if (normName(other.inReplyTo) !== id) return false;
    const otherThread = normName(other.thread);
    // `thread` is optional; when either side left it out, the reply is enough.
    if (!thread || !otherThread) return true;
    return otherThread === thread;
  });
}

function inbox() {
  const me = normName(state.agent);
  if (!me) return [];
  return messages().filter((message) => {
    const to = normName(messageTo(message));
    if (to !== me && to !== 'all') return false;
    return !isAnswered(message);
  });
}

function updateMessageBadge() {
  const count = inbox().length;
  const tab = document.querySelector('.tab[data-tab="messages"]');
  if (!tab) return;

  // The element is kept and hidden rather than removed: a removed badge would
  // never come back when the next message arrives.
  let badge = tab.querySelector('.badge');
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'badge';
    tab.append(badge);
  }
  badge.textContent = String(count);
  badge.hidden = count === 0;
}

function setAgent(name) {
  state.agent = String(name || '').trim();
  localStorage.setItem('trellis.agent', state.agent);
  updateMessageBadge();
  renderList();
}

function resolver() {
  if (!state.linkLookup) {
    const map = new Map();
    const add = (key, path) => {
      const normalised = String(key || '').trim().toLowerCase();
      if (normalised && !map.has(normalised)) map.set(normalised, path);
    };
    for (const note of state.notes) {
      add(note.title, note.path);
      add(note.path, note.path);
      add(note.path.replace(/\.md$/i, ''), note.path);
      add(baseName(note.path), note.path);
      for (const alias of note.aliases || []) add(alias, note.path);
    }
    state.linkLookup = map;
  }
  return (name) => state.linkLookup.get(String(name || '').trim().toLowerCase()) || null;
}

async function refreshIndex() {
  if (state.refreshing) return;
  state.refreshing = true;
  try {
    const result = await api.vault.rescan();
    if (result.ok) applyIndex(result.data);
  } finally {
    state.refreshing = false;
  }
}

// Saving happens on every pause in typing; a full rescan of a large vault is
// too expensive to run that often.
const refreshSoon = debounce(() => refreshIndex(), 1400);

// ------------------------------------------------------------------ payload

function applyPayload(payload) {
  document.body.dataset.loaded = 'true';
  applyIndex(payload);
  $('#vault-name').textContent = (payload.settings.vaultPath || '').split('/').filter(Boolean).pop() || 'Vault';
  $('#vault-name').title = payload.settings.vaultPath || '';
  $('#empty-hint').textContent = `${payload.notes.length} notes · Trellis ${payload.version}`;

  const stillThere = state.activePath && state.byPath.has(state.activePath);
  if (stillThere) {
    openNote(state.activePath, { keepScroll: true });
  } else {
    const first = state.notes.find((note) => !note.isSkill && !note.isMessage);
    if (first) openNote(first.path);
    else showEmpty();
  }
  refreshGit();
}

function showWelcome() {
  document.body.dataset.loaded = 'false';
  state.activePath = null;
  showEmpty();
  $('#note-list').innerHTML = '<p class="list-empty">Open a folder of Markdown files to begin.</p>';
}

function showEmpty() {
  $('#app').dataset.hasNote = 'false';
  $('#preview').innerHTML = '';
  $('#editor').value = '';
  $('#doc-title').textContent = 'No note selected';
  $('#doc-meta').textContent = '';
  renderPanel();
}

// ------------------------------------------------------------------ notes

async function openNote(path, { keepScroll = false } = {}) {
  if (!path) return;
  if (state.dirty) await save();
  const result = await api.notes.read(path);
  if (!result.ok) {
    toast(result.error);
    await refreshIndex();
    return;
  }
  state.activePath = path;
  state.content = result.data.content;
  state.savedContent = result.data.content;
  state.dirty = false;

  const editor = $('#editor');
  editor.value = state.content;
  $('#app').dataset.hasNote = 'true';
  if (!keepScroll) {
    editor.scrollTop = 0;
    $('#preview').scrollTop = 0;
  }

  renderPreview();
  renderTitle();
  renderPanel();
  markActive();
}

function renderTitle() {
  const note = state.byPath.get(state.activePath);
  $('#doc-title').textContent = note ? note.title : baseName(state.activePath || '');
  updateMeta();
}

function updateMeta() {
  const parts = [];
  if (state.dirty) parts.push('Unsaved');
  const count = words(state.content);
  parts.push(`${count} ${count === 1 ? 'word' : 'words'}`);
  const note = state.byPath.get(state.activePath);
  if (note && note.mtime) parts.push(`edited ${relativeTime(note.mtime)}`);
  if (note && note.backlinks.length) {
    parts.push(`${note.backlinks.length} backlink${note.backlinks.length === 1 ? '' : 's'}`);
  }
  $('#doc-meta').textContent = parts.join(' · ');
}

function renderPreview() {
  const resolveLink = resolver();
  const note = state.byPath.get(state.activePath);
  const html = renderMarkdown(state.content, { resolveLink });
  const preview = $('#preview');
  const scroll = preview.scrollTop;
  preview.innerHTML = html;
  preview.scrollTop = scroll;

  if (note) {
    for (const anchor of preview.querySelectorAll('.wikilink')) {
      const name = anchor.dataset.wikilink;
      if (!name) continue;
      const target = resolveLink(name);
      anchor.classList.toggle('is-missing', !target);
    }
  }
}

function scheduleSave() {
  state.dirty = true;
  updateMeta();
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(save, 600);
}

async function save() {
  clearTimeout(state.saveTimer);
  if (!state.activePath || !state.dirty) return;
  const path = state.activePath;
  const content = state.content;
  const result = await api.notes.write(path, content);
  if (!result.ok) {
    toast(result.error);
    return;
  }
  if (state.activePath === path) {
    state.savedContent = content;
    state.dirty = false;
    updateMeta();
  }
  refreshSoon();
}

async function createNote(title) {
  const result = await api.notes.create(title || 'Untitled');
  if (!result.ok) {
    toast(result.error);
    return;
  }
  applyIndex(result.data.index);
  await openNote(result.data.path);
  $('#editor').focus();
}

async function renameNote() {
  if (!state.activePath) return;
  const note = state.byPath.get(state.activePath);
  const next = await askText({
    title: 'Rename note',
    message: 'The file is renamed to match, so links keep working.',
    value: note ? note.title : '',
    okLabel: 'Rename',
  });
  if (!next || !next.trim()) return;
  const result = await api.notes.rename(state.activePath, next.trim());
  if (!result.ok) {
    toast(result.error);
    return;
  }
  applyIndex(result.data.index);
  await openNote(result.data.path);
}

async function duplicateNote() {
  if (!state.activePath) return;
  const note = state.byPath.get(state.activePath);
  const title = `${note ? note.title : 'Note'} copy`;
  const created = await api.notes.create(title);
  if (!created.ok) {
    toast(created.error);
    return;
  }
  const written = await api.notes.write(created.data.path, state.content);
  if (!written.ok) toast(written.error);
  applyIndex(created.data.index);
  await refreshIndex();
  await openNote(created.data.path);
}

async function deleteNote() {
  if (!state.activePath) return;
  const note = state.byPath.get(state.activePath);
  const confirmed = await askConfirm({
    title: 'Move to trash?',
    message: `“${note ? note.title : 'This note'}” goes to the system trash, so it can be restored.`,
    okLabel: 'Move to trash',
  });
  if (!confirmed) return;
  clearTimeout(state.saveTimer);
  state.dirty = false;
  const result = await api.notes.remove(state.activePath);
  if (!result.ok) {
    toast(result.error);
    return;
  }
  state.activePath = null;
  applyIndex(result.data.index);
  const next = state.notes.find((entry) => !entry.isSkill && !entry.isMessage);
  if (next) await openNote(next.path);
  else showEmpty();
}

// ------------------------------------------------------------------ list

function noteItem(note, { search = false } = {}) {
  const button = document.createElement('button');
  button.className = 'note-item';
  if (note.path === state.activePath) button.classList.add('is-active');
  if (search) button.classList.add('is-search');
  button.dataset.path = note.path;

  const title = document.createElement('span');
  title.className = 'note-item-title';
  title.textContent = note.title;
  button.append(title);

  const meta = document.createElement('span');
  meta.className = 'note-item-meta';

  // Messages show who wrote to whom; a hand-written one may only carry that in
  // its filename, which messageFrom/messageTo already fall back to.
  if (note.isMessage) {
    const from = messageFrom(note);
    const to = messageTo(note);
    const when = note.mtime ? relativeTime(note.mtime) : '';
    meta.textContent = [from && to ? `${from} → ${to}` : from || to, when].filter(Boolean).join(' · ');
  } else if (search) {
    if (note.tags.length) meta.textContent = note.tags.slice(0, 3).map((tag) => `#${tag}`).join(' ');
  } else {
    const bits = [];
    if (note.tags.length) bits.push(note.tags.slice(0, 3).map((tag) => `#${tag}`).join(' '));
    if (note.mtime) bits.push(relativeTime(note.mtime));
    meta.textContent = bits.join(' · ');
  }

  if (meta.textContent) button.append(meta);

  if (search && note.snippet) {
    const snippet = document.createElement('span');
    snippet.className = 'snippet';
    snippet.textContent = note.snippet;
    button.append(snippet);
  }

  button.addEventListener('click', () => {
    openNote(note.path);
    if (window.innerWidth <= 860) toggleSidebar(false);
  });
  button.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    state.activePath = note.path;
    markActive();
    openNoteMenu(event.clientX, event.clientY);
  });
  return button;
}

function renderList() {
  const list = $('#note-list');
  list.innerHTML = '';

  if (state.query && state.results !== null) {
    if (!state.results.length) {
      list.innerHTML = '<p class="list-empty">No notes match that search.</p>';
      return;
    }
    for (const result of state.results) list.append(noteItem(result, { search: true }));
    return;
  }

  if (state.tab === 'tags') {
    const counts = new Map();
    for (const note of state.notes) {
      for (const tag of note.tags) counts.set(tag, (counts.get(tag) || 0) + 1);
    }
    if (!counts.size) {
      list.innerHTML = '<p class="list-empty">No tags yet. Add #tags to a note, or a tags: list in its frontmatter.</p>';
      return;
    }
    const wrap = document.createElement('div');
    wrap.className = 'tag-list';
    for (const [tag, count] of [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
      const pill = document.createElement('button');
      pill.className = 'tag-pill';
      pill.innerHTML = `<span></span> <span class="count"></span>`;
      pill.firstChild.textContent = `#${tag}`;
      pill.lastChild.textContent = String(count);
      pill.addEventListener('click', () => {
        $('#search-input').value = tag;
        state.query = tag;
        runSearch(tag);
      });
      wrap.append(pill);
    }
    list.append(wrap);
    return;
  }

  if (state.tab === 'messages') {
    renderMailbox(list);
    return;
  }

  const notes = state.notes
    .filter((note) => {
      if (note.isMessage) return false;
      return state.tab === 'skills' ? note.isSkill : !note.isSkill;
    })
    .sort((a, b) => b.mtime - a.mtime);

  if (!notes.length) {
    list.innerHTML =
      state.tab === 'skills'
        ? '<p class="list-empty">No skills found. Skills live in the Skills/ folder as SKILL.md files.</p>'
        : '<p class="list-empty">This vault is empty. Press New note to write the first one.</p>';
    return;
  }
  for (const note of notes) list.append(noteItem(note));
}

function messageItem(message, { incoming }) {
  const button = document.createElement('button');
  button.className = 'note-item is-message';
  if (message.path === state.activePath) button.classList.add('is-active');
  button.dataset.path = message.path;

  const head = document.createElement('span');
  head.className = 'note-item-title';
  head.textContent = `${incoming ? 'from' : 'to'} ${incoming ? messageFrom(message) : messageTo(message)}`;
  button.append(head);

  const meta = document.createElement('span');
  meta.className = 'note-item-meta';
  const bits = [message.title];
  if (message.thread) bits.push(`#${message.thread}`);
  meta.textContent = bits.filter(Boolean).join(' · ');
  button.append(meta);

  const foot = document.createElement('span');
  foot.className = 'snippet';
  foot.textContent = message.excerpt || '';
  button.append(foot);

  const answered = isAnswered(message);
  if (!answered) {
    const dot = document.createElement('span');
    dot.className = 'unread';
    dot.title = 'No reply yet';
    button.append(dot);
  }

  button.addEventListener('click', () => {
    openNote(message.path);
    if (window.innerWidth <= 860) toggleSidebar(false);
  });
  return button;
}

function renderMailbox(list) {
  if (!state.agent) {
    list.innerHTML = '';
    const prompt = document.createElement('div');
    prompt.className = 'list-empty';
    prompt.innerHTML =
      'Agents coordinate through message files. Set your agent name to see a personal inbox.<br><br>Names come from <code>Agents/Roster.md</code>.';
    const button = document.createElement('button');
    button.className = 'text-button';
    button.style.marginTop = '10px';
    button.textContent = 'Set agent name…';
    button.addEventListener('click', async () => {
      const name = await askText({
        title: 'Which agent are you?',
        message: 'Your inbox is messages addressed to this name that nothing has answered yet. It is stored on this device only.',
        placeholder: 'architect',
        okLabel: 'Set name',
      });
      if (name !== null) setAgent(name);
    });
    prompt.append(button);
    list.append(prompt);
    return;
  }

  const unread = inbox();
  const all = messages();
  const outgoing = all.filter((message) => normName(messageFrom(message)) === normName(state.agent));

  const heading = (text, count) => {
    const element = document.createElement('p');
    element.className = 'list-heading';
    element.textContent = count === undefined ? text : `${text} (${count})`;
    return element;
  };

  if (!all.length) {
    list.innerHTML = '<p class="list-empty">No messages yet. Agents write them into Agents/Messages/.</p>';
    return;
  }

  list.append(heading(`Inbox for ${state.agent}`, unread.length));
  if (unread.length) {
    for (const message of unread) list.append(messageItem(message, { incoming: true }));
  } else {
    const empty = document.createElement('p');
    empty.className = 'list-empty slim';
    empty.textContent = 'Nothing waiting on a reply.';
    list.append(empty);
  }

  if (outgoing.length) {
    list.append(heading('Sent', outgoing.length));
    for (const message of outgoing) list.append(messageItem(message, { incoming: false }));
  }

  const compose = document.createElement('button');
  compose.className = 'primary compose-button';
  compose.textContent = 'New message';
  compose.addEventListener('click', () => openCompose());
  list.append(compose);

  const footer = document.createElement('div');
  footer.className = 'list-footer';
  const label = document.createElement('span');
  label.textContent = `Reading as ${state.agent}`;
  const change = document.createElement('button');
  change.className = 'text-button';
  change.textContent = 'Change';
  change.addEventListener('click', async () => {
    const name = await askText({
      title: 'Which agent are you?',
      message: 'Your inbox is messages addressed to this name that nothing has answered yet. It is stored on this device only.',
      value: state.agent,
      okLabel: 'Set name',
    });
    if (name !== null) setAgent(name || '');
  });
  footer.append(label, change);
  list.append(footer);
}

// ---------------------------------------------------------------- compose

async function openCompose({ replyTo = null } = {}) {
  if (!state.agent) {
    toast('Set your agent name first — a message needs a sender');
    return;
  }

  const dialog = $('#compose');
  const form = $('#compose-form');
  const to = $('#compose-to');
  const thread = $('#compose-thread');
  const body = $('#compose-body');
  const note = $('#compose-note');

  const roster = await api.mail.roster();
  const names = $('#agent-names');
  names.innerHTML = '';
  for (const name of roster.ok ? roster.data : []) {
    const option = document.createElement('option');
    option.value = name;
    names.append(option);
  }

  $('#compose-title').textContent = replyTo ? 'Reply' : 'New message';
  to.value = replyTo ? messageFrom(replyTo) : '';
  thread.value = replyTo ? replyTo.thread || messageId(replyTo) : '';
  body.value = '';
  note.textContent = replyTo
    ? `Answers “${replyTo.title}”. The thread is repeated so the reply stays in the same conversation.`
    : `Sent as ${state.agent}. The message becomes one file in Agents/Messages/.`;
  note.hidden = false;

  $('#compose-cancel').onclick = () => dialog.close('cancel');

  // preventDefault keeps the dialog open when the write fails, so a name that
  // is not on the roster does not throw away the words just typed.
  form.onsubmit = async (event) => {
    event.preventDefault();
    const result = await api.mail.send({
      from: state.agent,
      to: to.value,
      thread: thread.value,
      inReplyTo: replyTo ? messageId(replyTo) : '',
      body: body.value,
    });
    if (!result.ok) {
      toast(result.error);
      return;
    }
    dialog.close('sent');
    if (state.tab !== 'messages') {
      state.tab = 'messages';
      for (const tab of document.querySelectorAll('.tab')) {
        tab.classList.toggle('is-active', tab.dataset.tab === 'messages');
      }
    }
    applyIndex(result.data.index);
    await openNote(result.data.path);
    toast('Message sent');
  };

  dialog.showModal();
  (replyTo ? body : to).focus();
}

function markActive() {
  for (const item of document.querySelectorAll('.note-item')) {
    item.classList.toggle('is-active', item.dataset.path === state.activePath);
  }
}

function runSearch(text) {
  const query = text.trim();
  state.query = query;
  if (!query) {
    state.results = null;
    renderList();
    return;
  }
  api.search.query(query).then((result) => {
    if (!result.ok) {
      toast(result.error);
      return;
    }
    if (state.query !== query) return;
    state.results = result.data;
    renderList();
  });
}

// ------------------------------------------------------------------ panel

function outlineButton(item, level, text) {
  const button = document.createElement('button');
  button.className = `outline-item level-${level}`;
  button.textContent = text;
  button.addEventListener('click', () => {
    const preview = $('#preview');
    const heading = [...preview.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(
      (element) => element.textContent.trim() === text
    );
    if (heading) heading.scrollIntoView({ block: 'start', behavior: 'smooth' });
    else if (state.view === 'write') toast('Switch to Read or Split to jump by heading');
  });
  return button;
}

function renderPanel() {
  const note = state.activePath ? state.byPath.get(state.activePath) : null;

  const outline = $('#panel-outline');
  outline.innerHTML = '';
  if (note && note.headings.length) {
    for (const heading of note.headings) {
      outline.append(outlineButton(note, heading.level, heading.text));
    }
  } else {
    outline.innerHTML = '<p class="panel-empty">No headings yet.</p>';
  }

  const links = $('#panel-links');
  links.innerHTML = '';
  const outgoing = note ? note.linksOut : [];
  $('#out-count').textContent = note ? String(outgoing.length) : '';
  if (outgoing.length) {
    for (const target of outgoing) {
      const entry = state.byPath.get(target);
      const button = document.createElement('button');
      button.className = 'panel-link';
      button.textContent = entry ? entry.title : target;
      button.addEventListener('click', () => openNote(target));
      links.append(button);
    }
  } else {
    links.innerHTML = '<p class="panel-empty">No outgoing links.</p>';
  }

  const backlinks = $('#panel-backlinks');
  backlinks.innerHTML = '';
  const incoming = note ? note.backlinks : [];
  $('#back-count').textContent = note ? String(incoming.length) : '';
  if (incoming.length) {
    for (const source of incoming) {
      const entry = state.byPath.get(source);
      const button = document.createElement('button');
      button.className = 'panel-link';
      button.textContent = entry ? entry.title : source;
      button.addEventListener('click', () => openNote(source));
      backlinks.append(button);
    }
  } else {
    backlinks.innerHTML = '<p class="panel-empty">Nothing links here yet.</p>';
  }

  const messageSection = $('#panel-message');
  const messageBody = $('#panel-message-body');
  messageBody.innerHTML = '';
  if (note && note.isMessage) {
    messageSection.hidden = false;
    const rows = [
      ['From', messageFrom(note)],
      ['To', messageTo(note)],
      ['Thread', note.thread],
    ].filter(([, value]) => value);
    for (const [key, value] of rows) {
      const line = document.createElement('p');
      line.className = 'panel-row';
      const name = document.createElement('span');
      name.className = 'panel-key';
      name.textContent = key;
      const text = document.createElement('span');
      text.textContent = value;
      line.append(name, text);
      messageBody.append(line);
    }
    const waiting = !isAnswered(note);
    const reply = document.createElement('button');
    reply.className = 'text-button';
    reply.textContent = waiting ? 'Reply…' : 'Reply again…';
    reply.addEventListener('click', () => openCompose({ replyTo: note }));
    messageBody.append(reply);
  } else {
    messageSection.hidden = true;
  }

  const tags = $('#panel-tags');
  tags.innerHTML = '';
  if (note && note.tags.length) {
    const wrap = document.createElement('div');
    wrap.className = 'tag-list';
    for (const tag of note.tags) {
      const pill = document.createElement('button');
      pill.className = 'tag-pill';
      pill.textContent = `#${tag}`;
      pill.addEventListener('click', () => {
        $('#search-input').value = tag;
        $('#search-input').focus();
        state.query = tag;
        runSearch(tag);
      });
      wrap.append(pill);
    }
    tags.append(wrap);
  } else {
    tags.innerHTML = '<p class="panel-empty">No tags.</p>';
  }
}

// ------------------------------------------------------------------ views

function setView(view) {
  state.view = view;
  $('#app').dataset.view = view;
  for (const button of document.querySelectorAll('#view-toggle button')) {
    button.classList.toggle('is-active', button.dataset.view === view);
  }
  localStorage.setItem('trellis.view', view);
}

function toggleSidebar(force) {
  const app = $('#app');
  const visible = app.dataset.sidebar !== 'hidden';
  const next = typeof force === 'boolean' ? force : !visible;
  app.dataset.sidebar = next ? 'visible' : 'hidden';
}

function togglePanel() {
  const app = $('#app');
  const hidden = app.dataset.panel === 'hidden';
  app.dataset.panel = hidden ? 'visible' : 'hidden';
}

// ------------------------------------------------------------------ graph

let graph = null;

function openGraph() {
  const view = $('#graph-view');
  view.hidden = false;
  if (!graph) graph = new GraphView($('#graph-canvas'), { onOpen: (path) => { closeGraph(); openNote(path); } });
  graph.resize();
  graph.setData(state.notes);
  const links = state.notes.reduce((total, note) => total + note.linksOut.length, 0);
  $('#graph-stats').textContent = `${state.notes.length} notes · ${links} links · scroll to zoom, drag to move`;
}

function closeGraph() {
  $('#graph-view').hidden = true;
}

// ------------------------------------------------------------------ git

async function refreshGit() {
  const result = await api.git.status();
  const dot = $('#git-dot');
  const label = $('#git-label');
  dot.className = 'dot';

  if (!result.ok) {
    label.textContent = result.missing ? 'git not installed' : 'Sync unavailable';
    state.git = null;
    return;
  }
  const status = result.data;
  state.git = status;
  if (!status.isRepo) {
    label.textContent = 'Sync off';
    return;
  }
  if (!status.remote) {
    label.textContent = 'No remote';
    dot.classList.add('is-on');
    return;
  }
  dot.classList.add('is-on');
  if (status.changedCount) {
    dot.classList.add('is-dirty');
    label.textContent = `${status.changedCount} change${status.changedCount === 1 ? '' : 's'}`;
  } else if (status.ahead) {
    label.textContent = `${status.ahead} to push`;
  } else if (status.behind) {
    label.textContent = `${status.behind} to pull`;
  } else {
    label.textContent = status.branch ? `${status.branch} · clean` : 'Clean';
  }
}

async function syncVault() {
  const status = await api.git.status();
  if (!status.ok) {
    toast(status.missing ? 'git is not installed on this system' : status.error);
    return;
  }

  if (!status.data.isRepo || !status.data.remote) {
    const remote = await askText({
      title: status.data.isRepo ? 'Set the git remote' : 'Connect this vault to git',
      message:
        'Paste the URL of the repository this vault should sync with. Trellis uses the git already installed on your system, so your SSH keys and credential helper work as they are.',
      placeholder: 'git@github.com:you/my-vault.git',
      okLabel: 'Connect',
    });
    if (!remote || !remote.trim()) return;
    const connected = status.data.isRepo
      ? await api.git.setRemote(remote.trim())
      : await api.git.init(remote.trim());
    if (!connected.ok) {
      toast(connected.error);
      return;
    }
  }

  toast('Syncing…');
  const commit = await api.git.commit('');
  if (!commit.ok) {
    toast(commit.error);
    refreshGit();
    return;
  }
  const pull = await api.git.pull();
  if (!pull.ok) {
    toast(pull.error);
    refreshGit();
    return;
  }
  const push = await api.git.push();
  if (!push.ok) {
    toast(push.error);
    refreshGit();
    return;
  }
  toast('Vault synced');
  await refreshIndex();
  refreshGit();
}

// ------------------------------------------------------------------ menus

function openMenu(element, x, y) {
  element.hidden = false;
  const rect = element.getBoundingClientRect();
  element.style.left = `${Math.min(x, window.innerWidth - rect.width - 12)}px`;
  element.style.top = `${Math.min(y, window.innerHeight - rect.height - 12)}px`;
}

function closeMenus() {
  $('#vault-menu').hidden = true;
  $('#note-menu').hidden = true;
}

function openNoteMenu(x, y) {
  closeMenus();
  openMenu($('#note-menu'), x, y);
}

async function handleVaultAction(action) {
  closeMenus();
  if (action === 'open') {
    const result = await api.vault.choose();
    if (result.ok && result.data) applyPayload(result.data);
    return;
  }
  if (action === 'reveal') {
    const result = await api.vault.reveal();
    if (!result.ok) toast(result.error);
    return;
  }
  if (action === 'export') {
    const result = await api.vault.exportCopy();
    if (!result.ok) {
      toast(result.error);
      return;
    }
    if (result.data) toast(`Copied ${result.data.count} files to ${result.data.destination}`);
    return;
  }
  if (action === 'agents') {
    const result = await api.skills.regenerateAgents();
    if (!result.ok) {
      toast(result.error);
      return;
    }
    applyIndex(result.data.index);
    toast('AGENTS.md rebuilt from the skills in this vault');
    return;
  }
  if (action === 'rescan') {
    await refreshIndex();
    toast('Rescanned the folder');
    return;
  }
  if (action === 'sync') {
    await syncVault();
  }
}

async function handleNoteAction(action) {
  closeMenus();
  if (action === 'rename') await renameNote();
  if (action === 'duplicate') await duplicateNote();
  if (action === 'delete') await deleteNote();
}

// ------------------------------------------------------------------ wiring

function bindEvents() {
  $('#btn-new-note').addEventListener('click', () => createNote('Untitled'));
  $('#btn-choose-vault').addEventListener('click', async () => {
    const result = await api.vault.choose();
    if (result.ok && result.data) applyPayload(result.data);
  });
  $('#btn-learn-more').addEventListener('click', () => {
    toast('A vault is just a folder of .md files. Trellis reads and writes it in place.');
  });
  $('#vault-name').addEventListener('click', async () => {
    const result = await api.vault.choose();
    if (result.ok && result.data) applyPayload(result.data);
  });

  $('#btn-actions').addEventListener('click', (event) => {
    event.stopPropagation();
    const menu = $('#vault-menu');
    if (!menu.hidden) return closeMenus();
    const rect = event.currentTarget.getBoundingClientRect();
    openMenu(menu, rect.right - 220, rect.bottom + 6);
  });

  $('#vault-menu').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (button) handleVaultAction(button.dataset.action);
  });

  $('#note-menu').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (button) handleNoteAction(button.dataset.action);
  });

  document.addEventListener('click', (event) => {
    if (!event.target.closest('.menu') && !event.target.closest('#btn-actions')) closeMenus();
  });

  $('#tabs').addEventListener('click', (event) => {
    const button = event.target.closest('.tab');
    if (!button) return;
    state.tab = button.dataset.tab;
    state.query = '';
    state.results = null;
    $('#search-input').value = '';
    for (const tab of document.querySelectorAll('.tab')) tab.classList.toggle('is-active', tab === button);
    renderList();
  });

  const searchInput = $('#search-input');
  searchInput.addEventListener('input', debounce(() => runSearch(searchInput.value), 160));
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      searchInput.value = '';
      runSearch('');
      searchInput.blur();
    }
    if (event.key === 'Enter') {
      const first = document.querySelector('.note-item');
      if (first) first.click();
    }
  });

  $('#editor').addEventListener('input', (event) => {
    state.content = event.target.value;
    scheduleSave();
    renderPreview();
  });

  $('#editor').addEventListener('keydown', (event) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      const start = event.target.selectionStart;
      const end = event.target.selectionEnd;
      event.target.value = `${event.target.value.slice(0, start)}  ${event.target.value.slice(end)}`;
      event.target.selectionStart = start + 2;
      event.target.selectionEnd = start + 2;
      state.content = event.target.value;
      scheduleSave();
    }
  });

  $('#preview').addEventListener('click', async (event) => {
    const tag = event.target.closest('.tag');
    if (tag) {
      event.preventDefault();
      const name = tag.dataset.tag;
      $('#search-input').value = name;
      state.query = name;
      runSearch(name);
      return;
    }

    const anchor = event.target.closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (href === '#' || anchor.classList.contains('wikilink')) {
      event.preventDefault();
      const name = anchor.dataset.wikilink || '';
      if (!name) return;
      const target = resolver()(name);
      if (target) {
        await openNote(target);
        return;
      }
      const created = await api.notes.create(name);
      if (!created.ok) {
        toast(created.error);
        return;
      }
      applyIndex(created.data.index);
      await openNote(created.data.path);
      toast(`Created “${name}”`);
      return;
    }

    const external = /^(https?:|mailto:)/i.test(href);
    if (external) {
      event.preventDefault();
      await api.notes.openExternal(href);
      return;
    }

    if (href.endsWith('.md')) {
      event.preventDefault();
      const target = resolver()(href.replace(/^\.\//, '').replace(/\.md$/i, ''));
      if (target) await openNote(target);
    }
  });

  $('#doc-title').addEventListener('click', () => renameNote());

  for (const button of document.querySelectorAll('#view-toggle button')) {
    button.addEventListener('click', () => setView(button.dataset.view));
  }

  $('#btn-sidebar').addEventListener('click', () => toggleSidebar());
  $('#btn-panel').addEventListener('click', () => togglePanel());
  $('#btn-graph').addEventListener('click', () => {
    if ($('#graph-view').hidden) openGraph();
    else closeGraph();
  });
  $('#btn-close-graph').addEventListener('click', closeGraph);
  $('#git-chip').addEventListener('click', () => syncVault());
  $('#dialog-cancel').addEventListener('click', () => {
    const dialog = $('#dialog');
    dialog.returnValue = 'cancel';
    dialog.close();
  });

  window.addEventListener('beforeunload', () => {
    if (state.dirty && state.activePath) api.notes.write(state.activePath, state.content);
  });

  document.addEventListener('keydown', (event) => {
    const meta = event.metaKey || event.ctrlKey;
    if (event.key === 'Escape') {
      closeMenus();
      if (!$('#graph-view').hidden) closeGraph();
      return;
    }
    if (!meta) return;
    // New note and search live in the application menu, so their accelerators
    // are handled there and must not fire twice here.
    const key = event.key.toLowerCase();
    if (key === 's') {
      event.preventDefault();
      save();
    } else if (key === 'e') {
      event.preventDefault();
      setView(state.view === 'write' ? 'read' : state.view === 'read' ? 'split' : 'write');
    } else if (key === 'g') {
      event.preventDefault();
      if ($('#graph-view').hidden) openGraph();
      else closeGraph();
    }
  });
}

function bindIpc() {
  const onExternalChange = debounce(() => {
    if (state.refreshing) return;
    refreshIndex();
  }, 500);
  const onGitCheck = debounce(() => refreshGit(), 4000);

  api.vault.onChanged(() => {
    onExternalChange();
    onGitCheck();
  });

  if (api.onMenuCommand) {
    api.onMenuCommand(async (command) => {
      if (command === 'new-note') createNote('Untitled');
      if (command === 'search') {
        $('#search-input').focus();
        $('#search-input').select();
      }
      if (command === 'open-vault') {
        const result = await api.vault.choose();
        if (result.ok && result.data) applyPayload(result.data);
      }
    });
  }
}

async function start() {
  document.documentElement.dataset.platform = api.platform;
  state.agent = localStorage.getItem('trellis.agent') || '';
  const savedView = localStorage.getItem('trellis.view');
  setView(savedView === 'write' || savedView === 'split' ? savedView : 'read');
  $('#app').dataset.panel = window.innerWidth > 1100 ? 'visible' : 'hidden';
  $('#app').dataset.sidebar = 'visible';
  $('#search-hint').textContent = api.platform === 'darwin' ? '⌘K' : 'Ctrl K';

  bindEvents();
  bindIpc();

  const result = await api.vault.current();
  if (result.ok && result.data) applyPayload(result.data);
  else showWelcome();
}

start();
