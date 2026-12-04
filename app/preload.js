'use strict';

// The only bridge between the sandboxed renderer and the filesystem.
// Every call is a narrow, named operation — the renderer never gets a file
// handle, a path joiner or arbitrary fs access.

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('trellis', {
  platform: process.platform,
  version: () => invoke('app:version'),

  vault: {
    choose: () => invoke('vault:choose'),
    current: () => invoke('vault:current'),
    reveal: () => invoke('vault:reveal'),
    exportCopy: () => invoke('vault:export'),
    rescan: () => invoke('vault:rescan'),
    onChanged: (callback) => {
      const handler = () => callback();
      ipcRenderer.on('vault:changed', handler);
      return () => ipcRenderer.removeListener('vault:changed', handler);
    },
  },

  notes: {
    read: (rel) => invoke('notes:read', rel),
    write: (rel, content) => invoke('notes:write', rel, content),
    create: (title) => invoke('notes:create', title),
    rename: (rel, title) => invoke('notes:rename', rel, title),
    remove: (rel) => invoke('notes:remove', rel),
    openExternal: (href) => invoke('notes:open-external', href),
  },

  search: {
    query: (text) => invoke('search:query', text),
  },

  mail: {
    roster: () => invoke('mail:roster'),
    send: (message) => invoke('mail:send', message),
  },

  skills: {
    list: () => invoke('skills:list'),
    regenerateAgents: () => invoke('skills:agents'),
  },

  git: {
    status: () => invoke('git:status'),
    init: (remote) => invoke('git:init', remote),
    setRemote: (remote) => invoke('git:set-remote', remote),
    commit: (message) => invoke('git:commit', message),
    pull: () => invoke('git:pull'),
    push: () => invoke('git:push'),
  },

  onMenuCommand: (callback) => {
    const handler = (_event, command) => callback(command);
    ipcRenderer.on('menu:command', handler);
    return () => ipcRenderer.removeListener('menu:command', handler);
  },
});
