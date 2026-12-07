// Sandboxed Electron preloads must use CommonJS.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require('electron');
const actions = new Set(['state', 'import', 'music', 'defaultMusic', 'generate', 'cancel', 'export', 'edit', 'googleSetup', 'googleConnect', 'chatgptConnect', 'disconnect', 'manageUsage', 'googleGuide', 'clear']);
contextBridge.exposeInMainWorld('yearloom', {
  call: (action, payload) => {
    if (!actions.has(action)) return Promise.reject(new Error('Unsupported action'));
    return ipcRenderer.invoke('yearloom:action', action, payload);
  },
  subscribe: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('yearloom:state', listener);
    return () => ipcRenderer.removeListener('yearloom:state', listener);
  },
});
