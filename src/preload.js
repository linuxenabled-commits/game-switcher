const { contextBridge, ipcRenderer } = require('electron');
const INVOKE = new Set(['state:get', 'stats:get', 'games:refresh', 'games:updateAll', 'games:closeAll', 'game:launch', 'game:close', 'game:suspend',
  'game:resume', 'game:focus', 'game:set', 'game:fav', 'game:verify', 'game:uninstall', 'game:folder', 'game:details', 'game:cover', 'game:remove',
  'col:add', 'col:rename', 'settings:set', 'manual:add', 'folder:add', 'folder:remove', 'game:unignore','export:library', 'export:stats', 'export:share',
  'backup:export', 'backup:import', 'diag:copy', 'launcher:open', 'ui:bigpicture', 'update:state', 'update:check', 'update:download', 'update:install']);
const SEND = new Set(['ctx:game', 'ctx:collection', 'ui:open-library', 'ui:open-detail', 'ui:hide-tray', 'ui:toggle-mini', 'ui:quit', 'prompt:result']);
const EVENTS = new Set(['state', 'toast', 'tray:shown', 'sfx', 'ui:detail', 'ui:fullscreen', 'ui:rename-collection', 'update']);

contextBridge.exposeInMainWorld('api', {
  call: (ch, ...args) => (INVOKE.has(ch) ? ipcRenderer.invoke(ch, ...args) : Promise.reject(new Error('blocked channel ' + ch))),
  send: (ch, ...args) => { if (SEND.has(ch)) ipcRenderer.send(ch, ...args); },
  on: (ch, cb) => { if (EVENTS.has(ch)) ipcRenderer.on(ch, (_, p) => cb(p)); },
});
