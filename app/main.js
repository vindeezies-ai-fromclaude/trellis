'use strict';

const { app, BrowserWindow, Menu, ipcMain, dialog, shell, protocol } = require('electron');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');

const vault = require('./vault');
const git = require('./git');

const TEMPLATES_DIR = path.join(__dirname, 'templates');
const RENDERER_DIR = path.join(__dirname, 'renderer');

// The interface is served from a real origin rather than file://, so module
// imports, relative URLs and the content security policy all behave the way
// they would on the web.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'trellis',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

let mainWindow = null;
let settings = { vaultPath: '', recent: [] };
let currentIndex = null;
let watcher = null;
let watchTimer = null;

// ---------------------------------------------------------------- settings

function settingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings() {
  try {
    const raw = fs.readFileSync(settingsPath(), 'utf8');
    const parsed = JSON.parse(raw);
    settings = {
      vaultPath: typeof parsed.vaultPath === 'string' ? parsed.vaultPath : '',
      recent: Array.isArray(parsed.recent) ? parsed.recent.filter((p) => typeof p === 'string') : [],
    };
  } catch {
    settings = { vaultPath: '', recent: [] };
  }
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), 'utf8');
  } catch (error) {
    console.error('Could not save settings:', error.message);
  }
}

// ---------------------------------------------------------------- vault state

function requireVault() {
  if (!settings.vaultPath || !currentIndex) throw new Error('No vault is open');
  return settings.vaultPath;
}

function payload() {
  return {
    ...vault.toClientIndex(currentIndex),
    settings: { vaultPath: settings.vaultPath, recent: settings.recent },
    platform: process.platform,
    version: app.getVersion(),
  };
}

async function openVault(root) {
  await vault.seedVault(root, TEMPLATES_DIR);
  currentIndex = await vault.buildIndex(root);
  // A fresh vault ships with the template — with an empty skills list. Fill it
  // in from what actually landed in the folder.
  try {
    await generateAgentsFile(root, currentIndex);
  } catch {
    // A read-only vault still opens; the entry point is simply stale.
  }
  settings.vaultPath = root;
  settings.recent = [root, ...settings.recent.filter((p) => p !== root)].slice(0, 8);
  saveSettings();
  watchVault(root);
  return payload();
}

async function rescan() {
  const root = requireVault();
  currentIndex = await vault.buildIndex(root);
  return payload();
}

function stopWatching() {
  if (watcher) {
    try {
      watcher.close();
    } catch {
      /* already closed */
    }
    watcher = null;
  }
  if (watchTimer) {
    clearTimeout(watchTimer);
    watchTimer = null;
  }
}

function watchVault(root) {
  stopWatching();
  try {
    // Recursive watching is supported on macOS and on Linux with Node 20+.
    watcher = fs.watch(root, { recursive: true }, (eventType, filename) => {
      if (filename && String(filename).split(path.sep).includes('.git')) return;
      if (watchTimer) clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        watchTimer = null;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('vault:changed');
        }
      }, 400);
    });
  } catch {
    // A filesystem without recursive watching still works; the renderer can
    // rescan by hand (Cmd/Ctrl+R) and every write refreshes the index anyway.
    watcher = null;
  }
}

// ---------------------------------------------------------------- agents file

// Rebuilt from the vault's own files. Called by the menu item and on every
// vault open, so the entry point an agent reads never claims a skill that
// moved and never misses one that was added.
async function generateAgentsFile(root, index) {
  const found = index || currentIndex;
  const skills = found ? found.notes.filter((note) => note.isSkill && !note.isMessage) : [];
  const list = skills.length
    ? skills
        .map((note) => {
          const folder = note.path.replace(/\/SKILL\.md$/i, '').split('/').pop();
          const summary = (note.excerpt || '').replace(/\s+/g, ' ').slice(0, 96).trim();
          return `- \`${note.path}\` — ${folder}: ${summary}`;
        })
        .join('\n')
    : '- No skills found yet. Add folders under `Skills/`.';

  const templatePath = path.join(TEMPLATES_DIR, 'AGENTS.md');
  let template = '';
  try {
    template = await fsp.readFile(templatePath, 'utf8');
  } catch {
    template = '# Agent guide\n\nRead the skills listed at the end before editing this vault.\n';
  }

  const generated = template.includes('<!-- skills -->')
    ? template.replace('<!-- skills -->', list)
    : `${template}\n\n## Skills in this vault\n\n${list}\n`;

  const target = vault.resolveInside(root, 'AGENTS.md');

  // Never clobber an AGENTS.md the user has edited by hand: only refresh one
  // that still looks like the generated file.
  try {
    const existing = await fsp.readFile(target, 'utf8');
    const untouched =
      existing.includes('<!-- skills -->') ||
      /^## Skills in this vault$/m.test(existing) ||
      existing === template;
    if (!untouched) return 'AGENTS.md';
  } catch {
    // Missing: write it.
  }

  await fsp.writeFile(target, generated, 'utf8');
  return 'AGENTS.md';
}

// ---------------------------------------------------------------- IPC

function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (error) {
      return { ok: false, error: error && error.message ? error.message : String(error) };
    }
  });
}

function handleGit(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      const root = requireVault();
      const result = await fn(root, ...args);
      if (result && result.ok) return { ok: true, data: result.stdout || true };
      return {
        ok: false,
        error: (result && result.error) || 'git failed',
        missing: Boolean(result && result.missing),
      };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
}

function registerIpc() {
  handle('app:version', async () => app.getVersion());

  handle('vault:current', async () => {
    if (!settings.vaultPath) return null;
    try {
      await fsp.access(settings.vaultPath);
    } catch {
      settings.vaultPath = '';
      saveSettings();
      return null;
    }
    return openVault(settings.vaultPath);
  });

  handle('vault:choose', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a folder for your vault',
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: 'Use this folder',
    });
    if (result.canceled || !result.filePaths.length) return null;
    return openVault(result.filePaths[0]);
  });

  handle('vault:rescan', async () => rescan());

  handle('vault:reveal', async () => {
    const root = requireVault();
    await shell.openPath(root);
    return true;
  });

  handle('vault:export', async () => {
    const root = requireVault();
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose where to save the Markdown copy',
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: 'Export here',
    });
    if (result.canceled || !result.filePaths.length) return null;
    const stamp = new Date().toISOString().slice(0, 10);
    const destination = path.join(result.filePaths[0], `trellis-export-${stamp}`);
    const count = await vault.exportCopy(root, destination);
    return { destination, count };
  });

  handle('notes:read', async (rel) => {
    const root = requireVault();
    const content = await vault.readNote(root, rel);
    return { path: rel, content };
  });

  handle('notes:write', async (rel, content) => {
    const root = requireVault();
    const written = await vault.writeNote(root, rel, content);
    return { path: rel, content: written };
  });

  handle('notes:create', async (title) => {
    const root = requireVault();
    const created = await vault.createNote(root, title);
    currentIndex = await vault.buildIndex(root);
    const content = await vault.readNote(root, created);
    return { path: created, content, index: vault.toClientIndex(currentIndex) };
  });

  handle('notes:rename', async (rel, title) => {
    const root = requireVault();
    const renamed = await vault.renameNote(root, rel, title);
    currentIndex = await vault.buildIndex(root);
    return { path: renamed, index: vault.toClientIndex(currentIndex) };
  });

  handle('notes:remove', async (rel) => {
    const root = requireVault();
    await shell.trashItem(vault.resolveInside(root, rel));
    currentIndex = await vault.buildIndex(root);
    return { index: vault.toClientIndex(currentIndex) };
  });

  handle('notes:open-external', async (href) => {
    const url = String(href || '');
    if (!/^(https?:|mailto:)/i.test(url)) throw new Error('Only http, https and mailto links open externally');
    await shell.openExternal(url);
    return true;
  });

  handle('search:query', async (text) => {
    requireVault();
    return vault.searchNotes(currentIndex, String(text || ''));
  });

  handle('skills:list', async () => {
    requireVault();
    return currentIndex.notes
      .filter((note) => note.isSkill)
      .map((note) => ({
        path: note.path,
        title: note.title,
        excerpt: note.excerpt,
        headings: note.headings.slice(0, 4).map((h) => h.text),
      }));
  });

  handle('skills:agents', async () => {
    const root = requireVault();
    const written = await generateAgentsFile(root);
    currentIndex = await vault.buildIndex(root);
    return { path: written, index: vault.toClientIndex(currentIndex) };
  });

  handle('mail:roster', async () => {
    const root = requireVault();
    return vault.rosterNames(root);
  });

  handle('mail:send', async (message) => {
    const root = requireVault();
    const payload = message || {};
    const to = String(payload.to || '').trim().toLowerCase();
    const known = await vault.rosterNames(root);
    // A message to a name that is not on the roster waits in a file nobody
    // opens. Refuse rather than letting an agent invent a recipient.
    if (known.length && to !== 'all' && !known.includes(to)) {
      throw new Error(`No agent called “${to}” in Agents/Roster.md — known: ${known.join(', ')}`);
    }
    const sent = await vault.sendMessage(root, payload);
    currentIndex = await vault.buildIndex(root);
    return { ...sent, index: vault.toClientIndex(currentIndex) };
  });

  handleGit('git:status', async (root) => {
    const status = await git.status(root);
    if (!status.ok) return status;
    return { ok: true, stdout: status };
  });

  handleGit('git:init', (root, remote) => git.init(root, remote || ''));
  handleGit('git:set-remote', (root, remote) => git.setRemote(root, remote));
  handleGit('git:commit', (root) => {
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    return git.commit(root, `Trellis: notes ${stamp}`);
  });
  handleGit('git:pull', (root) => git.pull(root));
  handleGit('git:push', (root) => git.push(root));
}

// ---------------------------------------------------------------- window

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'New Note',
          accelerator: 'CmdOrCtrl+N',
          click: () => mainWindow && mainWindow.webContents.send('menu:command', 'new-note'),
        },
        {
          label: 'Search',
          accelerator: 'CmdOrCtrl+K',
          click: () => mainWindow && mainWindow.webContents.send('menu:command', 'search'),
        },
        { type: 'separator' },
        {
          label: 'Open Vault…',
          accelerator: 'CmdOrCtrl+O',
          click: () => mainWindow && mainWindow.webContents.send('menu:command', 'open-vault'),
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerAppProtocol() {
  protocol.handle('trellis', async (request) => {
    let relative = 'index.html';
    try {
      const url = new URL(request.url);
      relative = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    } catch {
      return new Response('Bad request', { status: 400 });
    }

    const target = path.join(RENDERER_DIR, relative);
    if (!target.startsWith(RENDERER_DIR + path.sep)) {
      return new Response('Not found', { status: 404 });
    }

    try {
      const body = await fsp.readFile(target);
      const type = CONTENT_TYPES[path.extname(target).toLowerCase()] || 'application/octet-stream';
      return new Response(body, { headers: { 'content-type': type } });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

function createWindow() {
  // Generated by scripts/make-icon.mjs; only used unpackaged, where the
  // packaged app takes its icon from the bundle instead.
  const devIcon = path.join(__dirname, '..', 'build', 'icon.png');

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 760,
    minHeight: 520,
    show: false,
    backgroundColor: '#14150f',
    icon: !app.isPackaged && fs.existsSync(devIcon) ? devIcon : undefined,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 16 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.loadURL('trellis://app/index.html');

  mainWindow.on('closed', () => {
    mainWindow = null;
    stopWatching();
  });

  // Links that try to open a new window go to the user's browser instead.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

// ---------------------------------------------------------------- lifecycle

app.whenReady().then(() => {
  loadSettings();
  registerAppProtocol();
  registerIpc();
  buildMenu();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', stopWatching);
