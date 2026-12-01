// The only bridge between the windows and the main process. The renderers are sandboxed and
// load no remote content; they get this narrow API and nothing else.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const EVENTS = new Set([
  'mode', 'referents', 'config', 'display', 'blank', 'toast', 'mark', 'thread:reset', 'focus',
  'answer:start', 'answer:first', 'answer:text', 'answer:status', 'answer:done', 'answer:error', 'context', 'context:plan',
  'settings:changed', 'local:progress', 'imageModels:progress',
  'act:offer', 'act:progress', 'act:done', 'act:error', 'act:hide', 'idle:hover',
  'layer:identified', 'cu:preview', 'cu:status', 'cu:stopped',
  'organize:plan', 'organize:done',
  'activeFiles:update', 'archive:pending', 'archive:archived', 'archive:cancelled',
  'ppt:blueprint', 'imgstudio:state', 'sheetstudio:state', 'diff:result',
  'cu:workflow', 'cu:stepStatus', 'archive:memory',
]);

contextBridge.exposeInMainWorld('zhidian', {
  on(channel, fn) {
    if (!EVENTS.has(channel)) throw new Error(`unknown channel ${channel}`);
    ipcRenderer.on('c:' + channel, (_e, payload) => fn(payload));
  },
  rpcDone: (id, value) => ipcRenderer.send('c:rpc', { id, value }),
  pin: (p) => ipcRenderer.invoke('c:pin', p),
  ask: (p) => ipcRenderer.send('c:ask', p),
  ocr: (p) => ipcRenderer.send('c:ocr', p),
  captureCopy: (p) => ipcRenderer.invoke('c:capture:copy', p),
  captureSave: (p) => ipcRenderer.invoke('c:capture:save', p),
  stop: () => ipcRenderer.send('c:stop'),
  contextRun: (request) => ipcRenderer.invoke('c:context:run', request),
  resolveFiles: (request) => ipcRenderer.invoke('c:context:resolveFiles', request),
  contextExecute: (id) => ipcRenderer.invoke('c:context:execute', id),
  contextCancel: () => ipcRenderer.send('c:context:cancel'),
  // v0.6+ Local model quick switch & Interactive Studios (Contract E)
  local: {
    switchInstalledModel: (modelId) => ipcRenderer.invoke('c:local:switchInstalledModel', modelId),
  },
  ppt: {
    draft: (req) => ipcRenderer.invoke('c:ppt:draft', req),
    refine: (req) => ipcRenderer.invoke('c:ppt:refine', req),
    audit: (req) => ipcRenderer.invoke('c:ppt:audit', req),
    attachImage: (req) => ipcRenderer.invoke('c:ppt:attachImage', req),
    appendSlides: (req) => ipcRenderer.invoke('c:ppt:appendSlides', req),
    undo: (req) => ipcRenderer.invoke('c:ppt:undo', req),
    export: (req) => ipcRenderer.invoke('c:ppt:export', req),
  },
  imgstudio: {
    open: (req) => ipcRenderer.invoke('c:imgstudio:open', req),
    preview: (req) => ipcRenderer.invoke('c:imgstudio:preview', req),
    undo: (req) => ipcRenderer.invoke('c:imgstudio:undo', req),
    export: (req) => ipcRenderer.invoke('c:imgstudio:export', req),
    sendToPpt: (req) => ipcRenderer.invoke('c:imgstudio:sendToPpt', req),
  },
  sheetstudio: {
    open: (req) => ipcRenderer.invoke('c:sheetstudio:open', req),
    transform: (req) => ipcRenderer.invoke('c:sheetstudio:transform', req),
    undo: (req) => ipcRenderer.invoke('c:sheetstudio:undo', req),
    exportXlsx: (req) => ipcRenderer.invoke('c:sheetstudio:exportXlsx', req),
    sendToPpt: (req) => ipcRenderer.invoke('c:sheetstudio:sendToPpt', req),
  },
  diff: {
    compare: (req) => ipcRenderer.invoke('c:diff:compare', req),
    export: (req) => ipcRenderer.invoke('c:diff:export', req),
    sendToPpt: (req) => ipcRenderer.invoke('c:diff:sendToPpt', req),
  },
  // v0.6 Layer/Process recognition & hybrid Computer Use
  layer: {
    identifyBox: (box) => ipcRenderer.invoke('c:layer:identifyBox', box),
    matchClipboard: () => ipcRenderer.invoke('c:layer:matchClipboard'),
    select: (req) => ipcRenderer.invoke('c:layer:select', req),
  },
  computerUse: {
    plan: (req) => ipcRenderer.invoke('c:cu:plan', req),
    approve: (stepId) => ipcRenderer.invoke('c:cu:approve', stepId),
    cancel: () => ipcRenderer.send('c:cu:cancel'),
    autonomous: (req) => ipcRenderer.invoke('c:cu:autonomous', req),
    stop: () => ipcRenderer.send('c:cu:stop'),
    planWorkflow: (req) => ipcRenderer.invoke('c:cu:planWorkflow', req),
    updateWorkflowStep: (req) => ipcRenderer.invoke('c:cu:updateWorkflowStep', req),
    runWorkflowStep: (reqOrId, stepIndex, opts) => {
      const payload = (reqOrId && typeof reqOrId === 'object' && !Array.isArray(reqOrId))
        ? reqOrId
        : { workflowId: reqOrId, stepIndex, ...(opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : { allowHighRisk: opts === true }) };
      return ipcRenderer.invoke('c:cu:runWorkflowStep', payload);
    },
    runWorkflowAll: (reqOrId, opts) => {
      const payload = (reqOrId && typeof reqOrId === 'object' && !Array.isArray(reqOrId))
        ? reqOrId
        : { workflowId: reqOrId, ...(opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {}) };
      return ipcRenderer.invoke('c:cu:runWorkflowAll', payload);
    },
  },
  // v0.6 Box-Select File Auto-Organize
  organize: {
    plan: (files) => ipcRenderer.invoke('c:organize:plan', files),
    apply: (req) => ipcRenderer.invoke('c:organize:apply', req),
    undo: (txId) => ipcRenderer.invoke('c:organize:undo', txId),
    history: () => ipcRenderer.invoke('c:organize:history'),
  },
  // v0.6 Active Running Files & Auto-Archive
  archive: {
    activeFiles: () => ipcRenderer.invoke('c:archive:activeFiles'),
    pending: () => ipcRenderer.invoke('c:archive:pending'),
    history: () => ipcRenderer.invoke('c:archive:history'),
    now: (jobId) => ipcRenderer.invoke('c:archive:now', jobId),
    changeCategory: (jobId, category) => ipcRenderer.invoke('c:archive:changeCategory', { jobId, category }),
    cancel: (jobId) => ipcRenderer.invoke('c:archive:cancel', jobId),
    undo: (entryId) => ipcRenderer.invoke('c:archive:undo', entryId),
    pickRootDir: () => ipcRenderer.invoke('c:archive:pickRootDir'),
    query: (req) => ipcRenderer.invoke('c:archive:query', req),
    digestToPpt: (req) => ipcRenderer.invoke('c:archive:digestToPpt', req),
  },
  // v0.6 Skills & ONNX Image Models
  skills: {
    list: () => ipcRenderer.invoke('c:skills:list'),
    toggle: (id, enabled) => ipcRenderer.invoke('c:skills:toggle', { id, enabled }),
    save: (spec) => ipcRenderer.invoke('c:skills:save', spec),
    delete: (id) => ipcRenderer.invoke('c:skills:delete', id),
  },
  imageModels: {
    status: () => ipcRenderer.invoke('c:imageModels:status'),
    install: (opts) => ipcRenderer.invoke('c:imageModels:install', opts),
    cancel: () => ipcRenderer.send('c:imageModels:cancel'),
    remove: (id) => ipcRenderer.invoke('c:imageModels:remove', id),
  },
  unpin: (handle) => ipcRenderer.send('c:unpin', handle),
  clear: () => ipcRenderer.send('c:clear'),
  newThread: () => ipcRenderer.send('c:newThread'),
  via: (which) => ipcRenderer.send('c:via', which),
  reask: (which) => ipcRenderer.send('c:reask', which),
  exit: () => ipcRenderer.send('c:exit'),
  beat: () => ipcRenderer.send('c:beat'),
  rects: (rects) => ipcRenderer.send('c:rects', rects),
  idleContent: (has) => ipcRenderer.send('c:idleContent', has),
  copy: (text) => ipcRenderer.send('c:copy', text),
  openSettings: (focus) => ipcRenderer.send('c:openSettings', focus),
  referentImage: (handle) => ipcRenderer.invoke('c:referentImage', handle),
  act: {
    run: (id, action, param) => ipcRenderer.send('c:act:run', { id, action, param }),
    open: (id) => ipcRenderer.send('c:act:open', id),
    reveal: (id) => ipcRenderer.send('c:act:reveal', id),
    copy: (id) => ipcRenderer.send('c:act:copy', id),
    dismiss: (id) => ipcRenderer.send('c:act:dismiss', id),
  },
  settings: {
    get: () => ipcRenderer.invoke('c:settings:get'),
    update: (patch) => ipcRenderer.invoke('c:settings:update', patch),
    install: (opts) => ipcRenderer.invoke('c:local:install', opts),
    removeModel: (modelId) => ipcRenderer.invoke('c:local:remove', modelId),
    openLocalDir: () => ipcRenderer.send('c:local:openDir'),
    pickLocalDir: () => ipcRenderer.invoke('c:local:pickDir'),
    setLocalDir: (directory) => ipcRenderer.invoke('c:local:setDir', directory),
    cancelInstall: () => ipcRenderer.send('c:local:cancel'),
    start: () => ipcRenderer.invoke('c:local:start'),
    probe: (url) => ipcRenderer.invoke('c:local:probe', url),
    openPermission: () => ipcRenderer.send('c:settings:openPermission'),
    seen: () => ipcRenderer.send('c:settings:seen'),
    tryPointing: () => ipcRenderer.send('c:settings:tryPointing'),
    pickFiles: () => ipcRenderer.send('c:settings:pickFiles'),
    dropFiles: (files) => {
      const paths = Array.from(files ?? [])
        .map((f) => {
          if (typeof f === 'string') return f;
          try {
            return webUtils.getPathForFile(f);
          } catch {
            return '';
          }
        })
        .filter(Boolean);
      return ipcRenderer.invoke('c:settings:dropFiles', paths);
    },
    actClipboard: () => ipcRenderer.invoke('c:settings:actClipboard'),
    cloud: {
      update: (patch) => ipcRenderer.invoke('c:cloud:update', patch),
      test: () => ipcRenderer.invoke('c:cloud:test'),
      profile: (action, args) => ipcRenderer.invoke('c:cloud:profile', action, args),
      models: () => ipcRenderer.invoke('c:cloud:models'),
    },
  },
});
