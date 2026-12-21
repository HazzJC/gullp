const { contextBridge, ipcRenderer, webUtils } = require('electron')
const listen = (channel, cb) => {
  const listener = (_event, ...args) => cb(...args)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}
const api = {
  platform: process.platform,
  filePath: (file) => webUtils.getPathForFile(file),
  progress: (cb) => listen('progress', cb),
  onInbox: (cb) => listen('inbox-update', cb),
  onPlayback: (cb) => listen('playback', cb),
  onDevices: (cb) => listen('devices', cb),
  onHeadStart: (cb) => listen('head-start', cb),
  onOpenFile: (cb) => {
    const unsubscribe = listen('open-file', cb)
    ipcRenderer.send('open-ready')
    return unsubscribe
  },
  drag: (id) => ipcRenderer.send('drag', id),
}
for (const channel of [
  'status',
  'devices',
  'load',
  'choose',
  'proxy',
  'playable',
  'scan',
  'highlights',
  'waveform',
  'encode',
  'headStart',
  'encodeSplit',
  'batchEncode',
  'cancel',
  'save',
  'saveAll',
  'copy',
  'reset',
  'reveal',
  'discard',
  'inbox',
  'pickInboxDir',
  'removeInboxDir',
  'contextMenu',
  'setContextMenu',
  'captionStatus',
  'downloadCaptions',
  'removeCaptions',
  'setCaptionModel',
  'transcribe',
  'saveSrt',
  'getConfig',
  'setConfig',
])
  api[channel] = (...args) => ipcRenderer.invoke(channel, ...args)
contextBridge.exposeInMainWorld('gull', api)
