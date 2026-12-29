const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('telnet', {
  connect: (host, port) => ipcRenderer.invoke('telnet:connect', host, port),
  write: (data) => ipcRenderer.invoke('telnet:write', data),
  disconnect: () => ipcRenderer.invoke('telnet:disconnect'),
  onData: (cb) => ipcRenderer.on('telnet:data', (_e, d) => cb(d)),
  onClose: (cb) => ipcRenderer.on('telnet:close', (_e, d) => cb(d)),
});
EOF