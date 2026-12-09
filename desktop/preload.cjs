const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  saveMap: (content, options) => ipcRenderer.invoke('save-map', content, options),
  proficiency: {
    load: family => ipcRenderer.invoke('proficiency-load', family),
    save: (family, text) => ipcRenderer.invoke('proficiency-save', family, text)
  },
  maps: {
    list: () => ipcRenderer.invoke('maps-list'),
    read: relative => ipcRenderer.invoke('maps-read', relative)
  },
  // Lessons, kept outside map files by the main process.
  lessons: {
    get: (mapKey, nodeId) => ipcRenderer.invoke('lessons-get', mapKey, nodeId),
    list: mapKey => ipcRenderer.invoke('lessons-list', mapKey),
    absorb: (mapKey, nodes) => ipcRenderer.invoke('lessons-absorb', mapKey, nodes),
    status: () => ipcRenderer.invoke('lessons-status'),
    settings: next => ipcRenderer.invoke('lessons-settings', next),
    generate: (jobId, mapKey, nodeId, context, options) => ipcRenderer.invoke('lessons-generate', jobId, mapKey, nodeId, context, options),
    cancel: jobId => ipcRenderer.invoke('lessons-cancel', jobId),
    review: (mapKey, nodeId, change) => ipcRenderer.invoke('lessons-review', mapKey, nodeId, change),
    exportStore: () => ipcRenderer.invoke('lessons-export'),
    importStore: () => ipcRenderer.invoke('lessons-import'),
    onProgress: callback => ipcRenderer.on('lessons-progress', (_, jobId, progress) => callback(jobId, progress))
  },
  // Proficiency Checks, generated and graded by the main process. Questions arrive without their key.
  checks: {
    status: () => ipcRenderer.invoke('checks-status'),
    settings: next => ipcRenderer.invoke('checks-settings', next),
    list: mapKey => ipcRenderer.invoke('checks-list', mapKey),
    get: (mapKey, nodeId) => ipcRenderer.invoke('checks-get', mapKey, nodeId),
    getOne: (mapKey, nodeId, attemptId) => ipcRenderer.invoke('checks-get-one', mapKey, nodeId, attemptId),
    start: (jobId, mapKey, nodeId, context, options) => ipcRenderer.invoke('checks-start', jobId, mapKey, nodeId, context, options),
    cancel: jobId => ipcRenderer.invoke('checks-cancel', jobId),
    submit: (jobId, mapKey, nodeId, attemptId, responses) => ipcRenderer.invoke('checks-submit', jobId, mapKey, nodeId, attemptId, responses),
    abandon: (mapKey, nodeId, attemptId) => ipcRenderer.invoke('checks-abandon', mapKey, nodeId, attemptId),
    flag: (mapKey, nodeId, attemptId, questionId, note) => ipcRenderer.invoke('checks-flag', mapKey, nodeId, attemptId, questionId, note),
    setDemonstration: (mapKey, nodeId, items) => ipcRenderer.invoke('checks-demo', mapKey, nodeId, items),
    reviewItems: (mapKey, nodeId) => ipcRenderer.invoke('checks-review-items', mapKey, nodeId),
    onProgress: callback => ipcRenderer.on('checks-progress', (_, jobId, progress) => callback(jobId, progress))
  },
  // The AI Guide: requests go to the main process, which alone talks to Claude.
  guide: {
    status: () => ipcRenderer.invoke('guide-status'),
    retry: () => ipcRenderer.invoke('guide-retry'),
    setKey: key => ipcRenderer.invoke('guide-set-key', key),
    clearKey: () => ipcRenderer.invoke('guide-clear-key'),
    settings: next => ipcRenderer.invoke('guide-settings', next),
    turn: (id, request) => ipcRenderer.invoke('guide-turn', id, request),
    cancel: id => ipcRenderer.invoke('guide-cancel', id),
    memory: {
      load: family => ipcRenderer.invoke('guide-memory-load', family),
      save: (family, text) => ipcRenderer.invoke('guide-memory-save', family, text)
    },
    onStatus: callback => ipcRenderer.on('guide-status', (_, status) => callback(status)),
    onDelta: callback => ipcRenderer.on('guide-delta', (_, id, text) => callback(id, text))
  }
});
