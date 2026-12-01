// Compact settings with persistent model downloads inside advanced settings.
import {
  applySettingsStaticI18n,
  getLang,
  isEn,
  setLang,
  t,
  translateBackendText,
  translateCategory,
  translateModelBlurb,
  translateModelLabel,
  translateSkillMeta,
  translateSourceLabel,
  translateThemeDesc,
  translateThemeLabel,
} from './i18n.js';

const api = window.zhidian.settings;
const $ = (id) => document.getElementById(id);
let view = null;
let chosen = '';
let installing = false;
let installPending = false; // the request from this window has not settled yet
let directoryDraft = null; // null follows the saved path; a draft survives unrelated updates
let directoryBusy = false;
let directoryMessage = '';
let directoryError = false;
let discoveredCloud = [];
let discoveredLocal = [];
let cloudEndpoint = '';
let localEndpoint = '';
let deleteProfileId = '';
let deleteProfileTimer = 0;
let removeImageModelId = '';
let removeImageModelTimer = 0;
let deleteKeyArmed = false;
let deleteKeyTimer = 0;
let deleteKeyProfileId = '';
let deleteSkillId = '';
let deleteSkillTimer = 0;
const LOCAL_PRESETS = { ollama: 'http://127.0.0.1:11434/v1', lmstudio: 'http://127.0.0.1:1234/v1' };

function showImageModelError(text) {
  const node = $('imgerror');
  if (!node) return;
  const msg = text ? translateBackendText(String(text)) : '';
  node.hidden = !msg;
  node.textContent = msg;
}

function showSkillError(text) {
  const node = $('skillerror');
  if (!node) return;
  const msg = text ? translateBackendText(String(text)) : '';
  node.hidden = !msg;
  node.textContent = msg;
}

function syncKeyDeleteButton() {
  const btn = $('ckdel');
  if (!btn) return;
  btn.classList.toggle('confirm', deleteKeyArmed);
  btn.textContent = deleteKeyArmed ? t('确认删除密钥', 'Confirm Delete Key') : t('删除', 'Delete');
}

const visionLabel = (vision) => (vision === true
  ? t('支持图片', 'Vision')
  : vision === false
    ? t('仅文字', 'Text-only')
    : t('能力未知', 'Unknown'));
function modelOptions(select, models, selected, empty) {
  select.replaceChildren(Object.assign(document.createElement('option'), { value: '', textContent: empty }), ...models.map((m) => Object.assign(document.createElement('option'), { value: m.id, textContent: `${m.label || m.id} · ${visionLabel(m.vision)}` })));
  select.value = models.some((m) => m.id === selected) ? selected : '';
}

const gb = (bytes) => (bytes > 0 ? (bytes / 1e9).toFixed(2) + ' GB' : t('本地生成', 'Local build'));
const mb = (bytes) => (bytes > 0 ? Math.round(bytes / (1024 * 1024)) + ' MB' : '—');
const pill = (node, text, cls) => {
  node.textContent = text;
  node.className = 'pill ' + (cls ?? '');
};

applySettingsStaticI18n();

function render(v) {
  view = v;
  if (v.uiLanguage) setLang(v.uiLanguage);
  applySettingsStaticI18n();
  if ($('uilang')) $('uilang').value = getLang();

  const st = v.local.status;
  installing = installPending || Boolean(st.installing);
  if (st.installing?.modelId) chosen = st.installing.modelId;
  renderProgress(st.installing);
  $('ver').textContent = 'v' + v.version + (v.rehearse ? t(' · 排练模式', ' · Rehearsal') : '');

  // ---- local model (v1.0 modular VLM + Computer Use slots)
  const external = v.local.mode === 'external';
  const downloadable = st.models.filter((m) => !m.localOnly);
  if (!downloadable.some((m) => m.id === chosen)) chosen = downloadable.find((m) => m.id === (st.configuredModel || st.activeModel || st.recommended))?.id || downloadable[0]?.id || '';
  const recommended = st.models.find((m) => m.id === st.recommended);
  $('modelchoice').replaceChildren(
    Object.assign(document.createElement('option'), { value: '', textContent: t('自动选择（根据内存余量）', 'Auto-select (based on free RAM)') }),
    ...st.models.map((m) => Object.assign(document.createElement('option'), {
      value: m.id,
      textContent: `${translateModelLabel(m.id, m.label)}${m.installed ? t(' · 已就绪', ' · Ready') : m.localOnly ? t(' · Colab 裁剪槽位', ' · Local Pruned Slot') : ''}`,
    })),
  );
  $('modelchoice').value = st.configuredModel || '';
  $('modelchoice').disabled = external || installing || directoryBusy || directoryChanged(v);
  $('modelselection').textContent = external
    ? t('当前使用外部模型服务。', 'Using external local model server.')
    : translateBackendText(st.selectionReason) || t('根据电脑资源自动选择模型。', 'Automatically selects the best local model for available hardware.');
  $('loadedmodelpath').textContent = !external && st.modelPath
    ? (isEn() ? `Active weight file: ${st.modelPath}` : `当前模型文件：${st.modelPath}`)
    : '';
  const activeModelObj = st.models.find((m) => m.id === st.activeModel);
  const activeModelName = activeModelObj ? translateModelLabel(activeModelObj.id, activeModelObj.label) : t('本地模型', 'Local Model');
  $('basicstatus').textContent = external
    ? t('正在使用已连接的模型服务。', 'Connected to external local model server.')
    : st.runtimeInstalled && st.activeModel
      ? isEn()
        ? `${st.server.state === 'ready' ? 'Ready' : st.server.state === 'starting' ? 'Loading' : 'Weights Ready'} · ${st.selectionMode === 'manual' ? 'Manual' : 'Auto'} ${activeModelName}`
        : `${st.server.state === 'ready' ? '已就绪' : st.server.state === 'starting' ? '加载中' : '模型文件已就绪'} · ${st.selectionMode === 'manual' ? '手动指定' : '自动选择'} ${activeModelName}`
      : st.selectionMode === 'manual' && !st.activeModel
        ? translateBackendText(st.selectionReason)
        : isEn()
          ? `Offline file organizer & office studios are ready to use.${recommended ? ` Recommended model: ${translateModelLabel(recommended.id, recommended.label)}.` : ''} Download weights in Advanced Settings → Local Models.`
          : `基础文件整理与办公工具可直接使用。${recommended ? `当前推荐 ${recommended.label}。` : ''}需要模型时，请到高级设置 → 本地模型 → 下载模型。`;
  const serverText = isEn()
    ? { ready: 'Ready', starting: 'Loading…', error: 'Error', stopped: 'Stopped' }[st.server.state]
    : { ready: '已就绪', starting: '加载中…', error: '启动失败', stopped: '未启动' }[st.server.state];
  if (external) pill($('lstate'), t('使用外部本地服务', 'External Server'), 'ok');
  else if (!st.activeModel || !st.runtimeInstalled) pill($('lstate'), t('尚未安装', 'Not Installed'), 'warn');
  else pill($('lstate'), `${activeModelName} · ${serverText} · ${st.accel}`, st.server.state === 'error' ? 'bad' : st.server.state === 'ready' ? 'ok' : '');

  $('downloadmodel').replaceChildren(...downloadable.map((m) => Object.assign(document.createElement('option'), {
    value: m.id,
    textContent: `${translateModelLabel(m.id, m.label)} · ${gb(m.bytes)}${m.installed ? t(' · 文件已齐全', ' · Installed') : ''}`,
  })));
  $('downloadmodel').value = chosen;
  const src = $('source');
  src.replaceChildren(...st.sources.map((s) => Object.assign(document.createElement('option'), {
    value: s.id,
    textContent: translateSourceLabel(s.id, s.label),
  })));
  src.value = v.local.source;
  renderLocalDirectory(v);
  renderInstallButton(v);
  $('cancel').hidden = !installing;
  if (st.server.state === 'error' && !installing) showError(st.server.error);
  $('external').checked = external;
  $('localpreset').value = v.local.externalPreset || 'custom';
  $('extvision').value = v.local.externalVision || 'auto';
  if (localEndpoint !== v.local.externalUrl) {
    localEndpoint = v.local.externalUrl;
    discoveredLocal = [];
  }
  modelOptions($('extmodels'), discoveredLocal, v.local.externalModel, t('读取列表后选择，或手动填写模型名', 'List models to pick one, or type a model name'));
  if (document.activeElement !== $('exturl')) $('exturl').value = v.local.externalUrl;
  if (document.activeElement !== $('extmodel')) $('extmodel').value = v.local.externalModel;
  if (document.activeElement !== $('ghmirror')) $('ghmirror').value = v.local.ghMirror;
  $('ldir').textContent = isEn()
    ? `Bundled runtime: llama.cpp ${st.runtimeTag}. Storage directory is configured above.`
    : `内置运行时：llama.cpp ${st.runtimeTag}。安装位置见上方“模型与运行时目录”。`;
  $('adapter').textContent = external
    ? (v.local.externalVision === 'text'
      ? t('当前使用纯文字模型，可处理文字上下文；截图问答/图层操控需要切换到视觉模型。', 'Text-only mode handles text context; switch to a vision model for screenshot QA and Computer Use.')
      : t('当前使用已有的本地服务，无需下载上方内置模型。', 'Using your existing local server; no bundled weight download required.'))
    : st.adapters?.length
      ? isEn()
        ? `Mounted v1.0 LoRA adapters: ${st.adapters.join(', ')}`
        : `已挂载 v1.0 LoRA 适配器：${st.adapters.join('、')}`
      : t('当前使用基座权重（把训练生成的 GGUF 放入 models/ 即可自动挂载）。', 'Using base/fused weights (drop custom GGUF adapters into models/ to auto-mount).');

  renderComputerUse(v.computerUse);
  renderImageModels(v.imageModels);
  renderArchive(v.archive);
  renderSkills(v.skills);
  renderCloud(v.cloud);

  // ---- hotkeys
  if (document.activeElement !== $('hk1')) $('hk1').value = v.hotkeys.point;
  if (document.activeElement !== $('hk2')) $('hk2').value = v.hotkeys.pointAlt;
  const hk = (node, accel) => {
    if (!accel) return pill(node, t('未设置', 'Unset'), '');
    const detail = v.hotkeyDetail?.[accel];
    if (detail === 'invalid') return pill(node, t('格式无效', 'Invalid'), 'bad');
    const ok = Boolean(v.hotkeyStatus[accel]);
    pill(node, ok ? t('已生效', 'Active') : t('被占用', 'Busy'), ok ? 'ok' : 'bad');
  };
  hk($('hk1s'), v.hotkeys.point);
  hk($('hk2s'), v.hotkeys.pointAlt);

  // ---- permission (macOS only)
  $('sec-permission').hidden = v.platform !== 'darwin';
  pill($('perm'), v.permission === 'granted' ? t('已授权', 'Granted') : t('未授权', 'Required'), v.permission === 'granted' ? 'ok' : 'warn');

  // ---- options and MCP
  $('pointback').checked = v.pointBack;
  $('naturalwheel').checked = Boolean(v.naturalWheel);
  $('wiggle').checked = v.wiggle;
  $('launchlogin').checked = Boolean(v.launchAtLogin);
  $('ambient').checked = v.actions.ambient;
  $('compact').checked = v.actions.compact !== false;
  $('compact').disabled = !v.actions.ambient;
  if (document.activeElement !== $('ignoredapps')) $('ignoredapps').value = v.actions.ignoredApps ?? '';
  $('translateto').value = v.actions.translateTo ?? 'auto';
  const w = v.actions.watcher;
  const how = v.platform === 'win32'
    ? t('在资源管理器里选中文件，或在支持的应用里选中文字', 'Select files in Explorer or text in supported apps')
    : v.platform === 'darwin'
      ? t('在访达里选中文件，或在应用里选中文字（第一次使用时系统会询问权限）', 'Select files in Finder or text in supported apps')
      : t('选中文字即可；文件可直接拖入下方虚线框，或点「选择文件」', 'Select text or drag files into the dropzone below');
  $('ambientnote').textContent = !v.actions.ambient
    ? ''
    : w?.status === 'failed'
      ? (isEn() ? `Selection watcher unavailable: ${w.error}` : `没能启动选区监听：${w.error}`)
      : isEn()
        ? `${how}. ${v.actions.office ? 'LibreOffice detected for layout-preserving Word/PDF conversion.' : 'Everything runs 100% locally.'}`
        : `${how}。${v.actions.office ? '本机装有 LibreOffice，Word 转 PDF 会保持原版式，也能读 doc、xlsx、pptx。' : '全部在本机完成。'}`;
  pill($('mcpstate'), v.mcpRunning
    ? (isEn() ? `Running · Port ${v.mcpPort}` : `运行中 · 端口 ${v.mcpPort}`)
    : v.mcpError ? t('未启动', 'Error') : t('已关闭', 'Stopped'), v.mcpRunning ? 'ok' : 'warn');
  $('cmd1').textContent = v.commands.claudeCode;
  $('cmd2').textContent = v.commands.claudeDesktop;
  const templates = v.actions.templates ?? [];
  $('doctemplate').replaceChildren(...templates.map((tpl) => Object.assign(document.createElement('option'), {
    value: tpl.id,
    textContent: translateThemeLabel(tpl.id, tpl.label),
  })));
  $('doctemplate').value = v.actions.template || 'business';
  const activeTpl = templates.find((tpl) => tpl.id === $('doctemplate').value);
  $('templatenote').textContent = activeTpl
    ? translateThemeDesc(activeTpl.id, activeTpl.description)
    : t('用于支持样式的文档转换和演示导出。', 'Applied to styled document exports and PPTX decks.');
  renderMcp(v);
}

function directoryChanged(v = view) {
  if (directoryDraft === null || !v || v.local.directoryLocked) return false;
  const draft = directoryDraft.trim();
  return draft !== v.local.status.dir && !(draft === '' && !v.local.directory);
}

const directoryRestartMessage = () => t(
  '目录设置功能已更新，请在任务栏托盘选择“退出指点”，再重新打开软件；只关闭设置窗口不会完成重启。',
  'Directory settings updated. Quit ZhiDian from the system tray and reopen to apply.',
);
const directoryNeedsRestart = (v = view) => typeof v?.local?.directory !== 'string';
function directoryFailure(error) {
  const message = error?.message || String(error);
  return /No handler registered for ['"]c:local:(pickDir|setDir)['"]/.test(message) ? directoryRestartMessage() : message;
}

function renderInstallButton(v = view) {
  const st = v.local.status;
  const picked = st.models.find((m) => m.id === chosen);
  const done = picked?.installed && st.runtimeInstalled;
  const locked = installing || directoryBusy || directoryChanged(v);
  const btn = $('install');
  btn.disabled = locked || done || !picked;
  btn.title = directoryChanged(v)
    ? t('请先保存下载目录。', 'Save the download directory first.')
    : done
      ? t('已找到完整模型和运行时，无需重复下载。', 'Model and runtime already installed.')
      : '';
  btn.textContent = installing
    ? t('正在下载…', 'Downloading…')
    : done
      ? t('已安装，无需下载', 'Installed')
      : picked?.installed
        ? t('下载并安装运行时', 'Install Runtime')
        : t('下载并安装', 'Download & Install');
  $('downloadmodel').disabled = locked;
  $('source').disabled = locked;
  $('modelchoice').disabled = locked || v.local.mode === 'external';
  $('downloadnote').textContent = directoryChanged(v)
    ? t('请先保存上方目录，再开始下载。', 'Save the directory above before starting downloads.')
    : done
      ? t('模型和运行时已齐全，无需重复下载。要切换模型，请使用上方“使用模型”。', 'Model weights and runtime are complete. Use Active Model above to switch.')
      : isEn()
        ? `Models download to: ${st.modelDir || st.dir}. Missing runtime binaries install into the same directory.`
        : `模型文件下载到：${st.modelDir || st.dir}。缺失的运行时也会安装到上方目录；完成后仍按“使用模型”设置加载。`;
}

function renderLocalDirectory(v = view) {
  const restart = directoryNeedsRestart(v);
  const locked = restart || Boolean(v.local.directoryLocked);
  const busy = installing || directoryBusy;
  const input = $('localdir');
  if (directoryDraft === null || locked) input.value = v.local.status.dir;
  else if (input.value !== directoryDraft) input.value = directoryDraft;
  input.disabled = locked || busy;
  input.setAttribute('aria-invalid', directoryError ? 'true' : 'false');
  $('choosedir').disabled = locked || busy;
  $('savedir').disabled = locked || busy || !directoryChanged(v);
  $('savedir').textContent = directoryBusy ? t('正在处理…', 'Saving…') : t('保存目录', 'Save Directory');
  $('resetdir').disabled = locked || busy || (!v.local.directory && directoryDraft === null);
  $('opendir').disabled = busy;
  $('localdireffective').textContent = isEn()
    ? `Active directory: ${v.local.status.dir}`
    : `当前生效目录：${v.local.status.dir}`;
  const message = restart
    ? directoryRestartMessage()
    : locked
      ? t('安装目录由启动环境指定，当前无法在设置中修改。', 'Install directory is locked by environment variable.')
      : directoryMessage || (directoryChanged(v) ? t('目录尚未保存，请先点击“保存目录”，再下载或切换模型。', 'Directory unsaved — click Save Directory before downloading or switching models.') : '');
  $('localdirout').textContent = message;
  $('localdirout').hidden = !message;
  $('localdirout').className = directoryError && !locked ? 'note error' : 'note';
}

async function saveLocalDirectory(directory) {
  if (installing || directoryBusy || view.local.directoryLocked || directoryNeedsRestart()) return;
  directoryBusy = true;
  directoryError = false;
  directoryMessage = '';
  render(view);
  try {
    const result = await api.setLocalDir(directory);
    if (!result?.ok) throw new Error(result?.error || t('目录未保存，请重试。', 'Could not save directory.'));
    directoryDraft = null;
    directoryMessage = t('目录已保存，后续下载与模型加载将使用当前目录。', 'Directory saved for future downloads and local model loading.');
    render(result.view || await api.get());
  } catch (err) {
    directoryError = true;
    directoryMessage = directoryFailure(err);
  } finally {
    directoryBusy = false;
    render(view);
  }
}

// ---- the optional network model
function renderCloud(c) {
  const presets = c.presets ?? [];
  $('cpreset').replaceChildren(...presets.map((p) => Object.assign(document.createElement('option'), { value: p.id, textContent: p.label })));
  $('cpreset').value = c.presetId || (c.provider === 'anthropic' ? 'anthropic' : 'custom');
  $('cvision').value = c.vision || 'auto';
  const endpoint = `${c.provider}:${c.baseUrl}`;
  if (cloudEndpoint !== endpoint) { cloudEndpoint = endpoint; discoveredCloud = []; }
  modelOptions($('cmodelselect'), discoveredCloud, c.model, t('读取列表后选择，或在上方手动输入', 'List models to select, or type above'));
  renderProfiles(c);
  const sel = $('cprovider');
  if (!sel.childElementCount) for (const p of c.providers) sel.append(Object.assign(document.createElement('option'), { value: p.id, textContent: p.label }));
  sel.value = c.provider;
  const preset = c.providers.find((p) => p.id === c.provider);
  const servicePreset = presets.find((p) => p.id === c.presetId && p.provider === c.provider);
  const claude = c.provider === 'anthropic';
  $('cmodels').replaceChildren(...(servicePreset?.models ?? preset.models).map((m) => Object.assign(document.createElement('option'), { value: m })));
  if (document.activeElement !== $('cmodel')) $('cmodel').value = c.model;
  $('cmodel').placeholder = preset.model
    ? (isEn() ? `Default: ${preset.model}` : `留空即 ${preset.model}`)
    : t('服务商文档里能看图的模型名', 'Vision-capable model ID');
  if (document.activeElement !== $('curl')) $('curl').value = c.baseUrl;
  $('curl').placeholder = claude
    ? t('留空即 https://api.anthropic.com', 'Default: https://api.anthropic.com')
    : t('例如 https://服务商的域名/v1', 'e.g. https://api.provider.com/v1');
  $('curlnote').textContent = claude
    ? t('Anthropic 协议；官方地址可留空。使用公司网关时填写其 API 根地址。', 'Anthropic API protocol; leave blank for official endpoint or enter your gateway root URL.')
    : t('预设地址和模型可修改。地址应以 /v1 等 API 路径结尾，不含 /chat/completions；以服务商账户实际可用模型为准。', 'Base URL should end with /v1 (omit /chat/completions).');
  $('ceffortbox').hidden = !claude;
  $('ceffort').value = c.effort;
  $('ckey').placeholder = c.hasKey
    ? (isEn() ? `Saved (ending ${c.keyHint || '····'}) — enter new key to replace` : `已保存（尾号 ${c.keyHint || '····'}），要换就在这里填新的`)
    : t('只保存在这台电脑上', 'Stored locally on this machine only');
  $('ckdel').hidden = !c.hasKey && !c.keyLost;
  if ((!c.hasKey && !c.keyLost) || deleteKeyProfileId !== (c.activeProfileId || '')) {
    deleteKeyArmed = false;
    clearTimeout(deleteKeyTimer);
    deleteKeyProfileId = c.activeProfileId || '';
  }
  syncKeyDeleteButton();
  $('ckeynote').textContent = c.keyLost
    ? t('之前保存的密钥在这台电脑上读不出来了（系统钥匙串变了），请重新填写。', 'Previously saved key could not be decrypted by OS keychain — re-enter it.')
    : c.hasKey
      ? isEn()
        ? `Key scoped to ${c.host}. ${c.protection === 'keychain' ? 'Encrypted via OS keychain.' : 'Stored in user-only settings file.'}`
        : `密钥只用于 ${c.host}，换了服务地址就要重新填。` + (c.protection === 'keychain' ? '已用系统钥匙串加密保存。' : '这台电脑没有可用的系统钥匙串：密钥保存在只有你能读的设置文件里，没有加密。')
      : c.problem && c.baseUrl ? c.problem : '';
  $('cenabled').checked = c.enabled;
  $('cenabled').disabled = !c.configured;
  $('cdefault').checked = c.byDefault;
  $('cdefault').disabled = !c.enabled;
  $('cweb').checked = c.webSearch;
  $('cweb').disabled = !c.webSearchPossible;
  pill($('cstate'), !c.configured
    ? t('未设置', 'Not Set')
    : !c.enabled
      ? t('已设置 · 关闭', 'Configured · Off')
      : c.byDefault
        ? (isEn() ? `Default · ${c.label}` : `默认使用 · ${c.label}`)
        : (isEn() ? `On-Demand · ${c.label}` : `需要时使用 · ${c.label}`), c.enabled ? 'warn' : '');
}

function renderComputerUse(cu = {}) {
  cu ||= {};
  if ($('cumode')) $('cumode').value = cu.mode || 'confirm';
  if ($('cumaxsteps') && document.activeElement !== $('cumaxsteps')) $('cumaxsteps').value = String(cu.maxSteps ?? 8);
  if ($('cupreferuia')) $('cupreferuia').checked = cu.preferUia !== false;
}

function renderImageModels(im = {}) {
  const list = $('imgmodellist');
  if (!list || !im?.status) return;
  const st = im.status;
  if ($('imgsource')) $('imgsource').value = im.source || 'huggingface';
  const busy = Boolean(st.installing);
  const prog = $('imgprogress');
  if (prog) {
    prog.hidden = !busy;
    if (busy) {
      const pct = st.installing.total ? Math.round((st.installing.received / st.installing.total) * 100) : 0;
      prog.textContent = isEn() ? `Downloading ${st.installing.label}: ${pct}%` : `正在下载 ${st.installing.label}：${pct}%`;
    }
  }
  list.replaceChildren(...(st.models ?? []).map((m) => {
    const card = Object.assign(document.createElement('div'), { className: 'profile-card' + (m.installed ? ' active' : '') });
    const head = Object.assign(document.createElement('div'), { className: 'profile-name', textContent: translateModelLabel(m.id, m.label) });
    head.append(Object.assign(document.createElement('span'), { className: 'pill ' + (m.installed ? 'ok' : ''), textContent: m.installed ? t('已就绪', 'Ready') : mb(m.bytes) }));
    const meta = Object.assign(document.createElement('div'), { className: 'profile-meta', textContent: translateModelBlurb(m.id, m.blurb) });
    const actions = Object.assign(document.createElement('div'), { className: 'profile-actions' });
    if (!m.installed) {
      const dl = Object.assign(document.createElement('button'), { type: 'button', className: 'primary', textContent: busy ? t('下载中…', 'Downloading…') : t('按需下载', 'Download'), disabled: busy });
      dl.addEventListener('click', async () => {
        showImageModelError('');
        try {
          const res = await window.zhidian.imageModels.install({ modelId: m.id, source: $('imgsource')?.value || 'huggingface' });
          if (!res?.ok && res?.error) showImageModelError(res.error);
        } catch (err) {
          showImageModelError(err?.message || t('下载模型失败', 'Failed to download model'));
        }
      });
      actions.append(dl);
    } else {
      const armed = removeImageModelId === m.id;
      const del = Object.assign(document.createElement('button'), {
        type: 'button',
        className: 'danger-sm' + (armed ? ' confirm' : ''),
        textContent: armed ? t('确认移除', 'Confirm Remove') : t('移除权重', 'Remove'),
        disabled: busy,
      });
      del.addEventListener('click', async () => {
        if (removeImageModelId === m.id) {
          removeImageModelId = '';
          clearTimeout(removeImageModelTimer);
          showImageModelError('');
          try {
            const res = await window.zhidian.imageModels.remove(m.id);
            if (!res?.ok) {
              showImageModelError(res?.error || t('移除模型权重失败', 'Failed to remove model weights'));
              renderImageModels(view?.imageModels || im);
            }
          } catch (err) {
            showImageModelError(err?.message || t('移除模型权重失败', 'Failed to remove model weights'));
            renderImageModels(view?.imageModels || im);
          }
          return;
        }
        removeImageModelId = m.id;
        clearTimeout(removeImageModelTimer);
        removeImageModelTimer = setTimeout(() => {
          removeImageModelId = '';
          if (view?.imageModels) renderImageModels(view.imageModels);
        }, 4000);
        renderImageModels(im);
      });
      actions.append(del);
    }
    card.append(head, meta, actions);
    return card;
  }));
}

function renderArchive(ar = {}) {
  ar ||= {};
  const enabled = Boolean(ar.enabled);
  if ($('archiveenabled')) $('archiveenabled').checked = enabled;
  if ($('archiveenabled_quick')) $('archiveenabled_quick').checked = enabled;
  if ($('archiveroot') && document.activeElement !== $('archiveroot')) $('archiveroot').value = ar.rootDir || '';
  if ($('archivecountdown') && document.activeElement !== $('archivecountdown')) $('archivecountdown').value = String(ar.countdownSec ?? 8);
  if ($('archiveignored') && document.activeElement !== $('archiveignored')) $('archiveignored').value = ar.ignoredApps || '';
  const effDir = ar.effectiveRootDir || ar.effectiveDir || '';
  if ($('archiveeffectivedir')) {
    $('archiveeffectivedir').textContent = effDir
      ? (isEn() ? `Active archive root: ${effDir}/<Category>/<YYYY-MM>/` : `当前归档目录：${effDir}/<分类>/<YYYY-MM>/`)
      : '';
  }
  if ($('archivestate')) {
    pill($('archivestate'), enabled
      ? (isEn() ? `Active · ${ar.activeFiles?.length ?? 0} open docs` : `运行中 · ${ar.activeFiles?.length ?? 0} 份活动文档`)
      : t('已关闭', 'Off'), enabled ? 'ok' : '');
  }

  const activeBox = $('activefilelist');
  if (activeBox) {
    const items = ar.activeFiles ?? [];
    if (!items.length) {
      activeBox.replaceChildren(Object.assign(document.createElement('p'), { className: 'note', textContent: t('当前暂无检测到正在编辑的用户文档（自动忽略系统与临时锁文件）。', 'No active user documents detected right now (system and temp lock files are ignored).') }));
    } else {
      activeBox.replaceChildren(...items.map((f) => {
        const card = Object.assign(document.createElement('div'), { className: 'profile-card' });
        const head = Object.assign(document.createElement('div'), { className: 'profile-name', textContent: f.name });
        head.append(Object.assign(document.createElement('span'), { className: 'pill ok', textContent: translateCategory(f.category) }));
        const meta = Object.assign(document.createElement('div'), { className: 'profile-meta', textContent: `${f.app} · ${f.path}` });
        card.append(head, meta);
        return card;
      }));
    }
  }

  const histBox = $('archivehistorylist');
  if (histBox) {
    const hist = ar.history ?? [];
    if (!hist.length) {
      histBox.replaceChildren(Object.assign(document.createElement('p'), { className: 'note', textContent: t('暂无归档历史记录。', 'No archived documents yet.') }));
    } else {
      histBox.replaceChildren(...hist.slice(0, 12).map((h) => {
        const card = Object.assign(document.createElement('div'), { className: 'profile-card' });
        const head = Object.assign(document.createElement('div'), { className: 'profile-name', textContent: `${h.fileName} → ${translateCategory(h.category)}` });
        if (h.undoneAt) head.append(Object.assign(document.createElement('span'), { className: 'pill', textContent: t('已撤回', 'Restored') }));
        const meta = Object.assign(document.createElement('div'), { className: 'profile-meta', title: h.to, textContent: translateBackendText(h.to) });
        const actions = Object.assign(document.createElement('div'), { className: 'profile-actions' });
        if (!h.undoneAt) {
          const undo = Object.assign(document.createElement('button'), { type: 'button', textContent: t('撤回原位', 'Restore') });
          undo.addEventListener('click', () => void window.zhidian.archive.undo(h.id));
          actions.append(undo);
        }
        card.append(head, meta, actions);
        return card;
      }));
    }
  }
}

function renderSkills(skills = []) {
  const box = $('skillslist');
  if (!box) return;
  box.replaceChildren(...(skills ?? []).map((s) => {
    const metaInfo = translateSkillMeta(s);
    const card = Object.assign(document.createElement('div'), { className: 'profile-card' + (s.enabled ? ' active' : '') });
    const head = Object.assign(document.createElement('div'), { className: 'profile-name', textContent: `${metaInfo.name} (${s.id})` });
    head.append(Object.assign(document.createElement('span'), { className: 'pill ' + (s.enabled ? 'ok' : ''), textContent: s.enabled ? t('已启用', 'Enabled') : t('已禁用', 'Disabled') }));
    const actsText = (s.actions ?? []).map((a) => a.id).join(', ');
    const meta = Object.assign(document.createElement('div'), {
      className: 'profile-meta',
      textContent: isEn() ? `${metaInfo.description} · Actions: ${actsText}` : `${metaInfo.description} · 动作：${actsText}`,
    });
    const actions = Object.assign(document.createElement('div'), { className: 'profile-actions' });
    const toggle = Object.assign(document.createElement('button'), { type: 'button', textContent: s.enabled ? t('禁用技能', 'Disable') : t('启用技能', 'Enable') });
    toggle.dataset.skillToggle = s.id;
    toggle.addEventListener('click', () => void window.zhidian.skills.toggle(s.id, !s.enabled));
    actions.append(toggle);
    if (s.source === 'user') {
      const armed = deleteSkillId === s.id;
      const del = Object.assign(document.createElement('button'), {
        type: 'button',
        className: 'danger-sm' + (armed ? ' confirm' : ''),
        textContent: armed ? t('确认删除', 'Confirm Delete') : t('删除', 'Delete'),
      });
      del.dataset.skillDelete = s.id;
      del.addEventListener('click', async () => {
        if (deleteSkillId === s.id) {
          deleteSkillId = '';
          clearTimeout(deleteSkillTimer);
          showSkillError('');
          try {
            const res = await window.zhidian.skills?.delete?.(s.id);
            if (!res?.ok) {
              showSkillError(res?.error || t('删除技能失败', 'Failed to delete skill'));
              renderSkills(view?.skills ?? skills);
            }
          } catch (err) {
            showSkillError(err?.message || t('删除技能失败', 'Failed to delete skill'));
            renderSkills(view?.skills ?? skills);
          }
          return;
        }
        deleteSkillId = s.id;
        clearTimeout(deleteSkillTimer);
        deleteSkillTimer = setTimeout(() => {
          deleteSkillId = '';
          renderSkills(view?.skills ?? []);
        }, 4000);
        renderSkills(skills);
      });
      actions.append(del);
    }
    card.append(head, meta, actions);
    return card;
  }));
}

function renderProfiles(c) {
  const profiles = c.profiles ?? [];
  const active = profiles.find((p) => p.id === c.activeProfileId);
  $('ceditname').textContent = active ? (isEn() ? `Editing · ${active.name}` : `编辑 · ${active.name}`) : t('当前连接', 'Current Connection');
  $('profilelist').replaceChildren(...profiles.map((p) => {
    const card = Object.assign(document.createElement('div'), { className: 'profile-card' + (p.id === c.activeProfileId ? ' active' : '') });
    const name = Object.assign(document.createElement('div'), { className: 'profile-name', textContent: p.name });
    if (p.id === c.activeProfileId) name.append(Object.assign(document.createElement('span'), { className: 'pill', textContent: t('当前', 'Active') }));
    const meta = Object.assign(document.createElement('div'), {
      className: 'profile-meta',
      textContent: `${p.model || t('尚未选择模型', 'No model selected')} · ${p.hasKey ? t('密钥已保存', 'Key saved') : t('未保存密钥', 'No key')}`,
    });
    const actions = Object.assign(document.createElement('div'), { className: 'profile-actions' });
    const use = Object.assign(document.createElement('button'), { type: 'button', textContent: t('切换', 'Use'), disabled: p.id === c.activeProfileId });
    use.addEventListener('click', () => profileAction('select', { id: p.id }));
    const rename = Object.assign(document.createElement('button'), { type: 'button', textContent: t('重命名', 'Rename') });
    rename.addEventListener('click', () => {
      const input = Object.assign(document.createElement('input'), { type: 'text', value: p.name, maxLength: 60, ariaLabel: t('连接名称', 'Profile name') });
      const save = Object.assign(document.createElement('button'), { type: 'button', textContent: t('保存名称', 'Save') });
      const cancel = Object.assign(document.createElement('button'), { type: 'button', textContent: t('取消', 'Cancel') });
      const commit = () => profileAction('rename', { id: p.id, name: input.value.trim() });
      save.addEventListener('click', commit);
      cancel.addEventListener('click', () => renderProfiles(view.cloud));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') void commit(); if (e.key === 'Escape') renderProfiles(view.cloud); });
      name.replaceChildren(input); actions.replaceChildren(save, cancel); input.focus(); input.select();
    });
    const del = Object.assign(document.createElement('button'), {
      type: 'button',
      className: 'danger-sm',
      textContent: deleteProfileId === p.id ? t('确认删除', 'Confirm Delete') : t('删除', 'Delete'),
    });
    del.addEventListener('click', () => {
      if (deleteProfileId === p.id) { deleteProfileId = ''; return profileAction('delete', { id: p.id }); }
      deleteProfileId = p.id; renderProfiles(c); clearTimeout(deleteProfileTimer);
      deleteProfileTimer = setTimeout(() => { deleteProfileId = ''; if (view) renderProfiles(view.cloud); }, 4000);
    });
    actions.append(use, rename, del); card.append(name, meta, actions); return card;
  }));
  if (!profiles.length) {
    $('profilelist').append(Object.assign(document.createElement('p'), { className: 'note', textContent: t('还没有保存连接。新建一个连接，或将当前设置另存为连接。', 'No saved profiles yet. Create a new profile or save the current settings.') }));
  }
}

async function profileAction(action, payload = {}) {
  try {
    const res = await api.cloud.profile(action, payload);
    $('cout').textContent = res.error || '';
    if (res.view) render(res.view);
  } catch (err) { $('cout').textContent = err?.message ?? String(err); }
}

function renderMcp(v) {
  const clients = v.mcpClients ?? [];
  const selected = $('mcpclient').value || 'hermes';
  $('mcpclient').replaceChildren(...clients.map((client) => Object.assign(document.createElement('option'), {
    value: client.id,
    textContent: isEn() ? (client.labelEn || client.label) : client.label,
  })));
  $('mcpclient').value = clients.some((c) => c.id === selected)
    ? selected
    : (clients.some((c) => c.id === 'cursor') ? 'cursor' : (clients[0]?.id || ''));
  const client = clients.find((c) => c.id === $('mcpclient').value);
  $('mcphelp').textContent = client ? (isEn() ? (client.descriptionEn || client.description || '') : (client.description || '')) : '';
  $('mcpconfig').textContent = client ? JSON.stringify(client.config, null, 2) : '';
}

async function updateCloud(patch) {
  const res = await window.zhidian.settings.cloud.update(patch);
  $('cout').textContent = res.error ?? '';
  render(res.view);
}

function showError(text) {
  $('lerror').hidden = !text;
  $('lerror').textContent = text ?? '';
}

function renderProgress(p) {
  const box = $('progress');
  box.hidden = !p;
  if (!p) return;
  box.replaceChildren(
    ...p.steps.map((s) => {
      const pct = s.total ? Math.min(100, (s.received / s.total) * 100) : 0;
      const row = document.createElement('div');
      row.className = 'bar';
      const state = s.key === p.current && p.phase === 'unpack'
        ? t('解压中…', 'Unpacking…')
        : s.total ? `${gb(s.received)} / ${gb(s.total)}` : t('等待中', 'Queued');
      row.textContent = `${s.label}  ${state}`;
      const bar = document.createElement('i');
      bar.style.setProperty('--p', pct.toFixed(1) + '%');
      row.append(bar);
      return row;
    }),
  );
}

async function update(patch) {
  render(await api.update(patch));
}

// ---- interactive hotkey recorder
const CODE_KEY = {
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Space: 'Space',
  Tab: 'Tab', Enter: 'Return', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete',
};

function eventToAccelerator(e) {
  if (['Control', 'Shift', 'Alt', 'Meta', 'OS'].includes(e.key)) return null;
  let key = '';
  if (/^Key([A-Z])$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit([0-9])$/.test(e.code)) key = e.code.slice(5);
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(e.key)) key = e.key;
  else if (CODE_KEY[e.code]) key = CODE_KEY[e.code];
  else if (e.key && e.key.length === 1 && e.key !== ' ') key = e.key.toUpperCase();
  if (!key) return null;
  const mods = [];
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push(view?.platform === 'darwin' ? 'Command' : 'Super');
  // Require a modifier unless it is a function key (F1–F24), so normal typing never hijacks a letter key.
  if (!mods.length && !/^F\d+$/.test(key)) return null;
  return [...mods, key].join('+');
}

function wireHotkeyRecorder(input, field) {
  let prev = '';
  input.addEventListener('focus', () => {
    prev = input.value;
    input.classList.add('recording');
    input.placeholder = t('请按下组合键（Backspace 清空，Esc 取消）', 'Press key combo (Backspace clears, Esc cancels)');
    input.select();
  });
  input.addEventListener('blur', () => {
    input.classList.remove('recording');
    input.placeholder = '';
    if (view) input.value = view.hotkeys[field] ?? prev;
  });
  input.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      input.value = prev;
      input.blur();
      return;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
      e.preventDefault();
      input.value = '';
      await update({ hotkeys: { [field]: '' } });
      input.blur();
      return;
    }
    const accel = eventToAccelerator(e);
    if (!accel) return;
    e.preventDefault();
    input.value = accel;
    await update({ hotkeys: { [field]: accel } });
    input.blur();
  });
}
wireHotkeyRecorder($('hk1'), 'point');
wireHotkeyRecorder($('hk2'), 'pointAlt');

$('uilang')?.addEventListener('change', async () => {
  const next = $('uilang').value === 'en' ? 'en' : 'zh-CN';
  setLang(next, { respectUrl: false });
  await update({ uiLanguage: next });
});

$('modelchoice').addEventListener('change', async () => {
  const modelId = $('modelchoice').value;
  $('modelchoice').disabled = true;
  try { await update({ local: { modelId, mode: 'managed' } }); }
  catch (err) { showError(err?.message ?? String(err)); render(await api.get()); }
});

$('downloadmodel').addEventListener('change', () => {
  chosen = $('downloadmodel').value;
  showError('');
  renderInstallButton();
});

$('install').addEventListener('click', async () => {
  if (installing || directoryBusy || directoryChanged()) return;
  const st = view.local.status;
  const picked = st.models.find((m) => m.id === chosen);
  if (!picked || (picked.installed && st.runtimeInstalled)) return;
  const modelId = chosen;
  const source = $('source').value;
  showError('');
  installPending = true;
  render(view);
  try {
    const res = await api.install({ modelId, source });
    if (!res.ok && res.kind !== 'aborted') showError(res.error);
  } catch (err) {
    showError(err?.message ?? String(err));
  } finally {
    installPending = false;
    render(await api.get());
  }
});
$('cancel').addEventListener('click', () => api.cancelInstall());
$('opendir').addEventListener('click', () => api.openLocalDir());
$('localdir').addEventListener('input', () => {
  directoryDraft = $('localdir').value;
  directoryError = false;
  directoryMessage = '';
  renderLocalDirectory();
  renderInstallButton();
});
$('localdir').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); if (directoryChanged()) void saveLocalDirectory($('localdir').value.trim()); }
  if (e.key === 'Escape') {
    e.preventDefault();
    directoryDraft = null;
    directoryError = false;
    directoryMessage = '';
    render(view);
  }
});
$('savedir').addEventListener('click', () => saveLocalDirectory($('localdir').value.trim()));
$('resetdir').addEventListener('click', () => saveLocalDirectory(''));
$('choosedir').addEventListener('click', async () => {
  if (installing || directoryBusy || view.local.directoryLocked || directoryNeedsRestart()) return;
  directoryBusy = true;
  directoryError = false;
  directoryMessage = '';
  render(view);
  try {
    const result = await api.pickLocalDir();
    if (result?.canceled) return;
    if (!result?.ok) throw new Error(result?.error || t('无法选择目录，请重试。', 'Could not choose directory.'));
    if (result.path) directoryDraft = result.path;
  } catch (err) {
    directoryError = true;
    directoryMessage = directoryFailure(err);
  } finally {
    directoryBusy = false;
    render(view);
  }
});
$('source').addEventListener('change', () => update({ local: { source: $('source').value } }));
$('external').addEventListener('change', () => update({ local: { mode: $('external').checked ? 'external' : 'managed', externalUrl: $('exturl').value.trim(), externalModel: $('extmodel').value.trim() } }));
$('localpreset').addEventListener('change', async () => {
  const preset = $('localpreset').value;
  await update({ local: { externalPreset: preset, ...(LOCAL_PRESETS[preset] ? { externalUrl: LOCAL_PRESETS[preset] } : {}), externalModel: '', externalVision: 'auto' } });
  $('probeout').textContent = t('启动本地服务后，点击“读取模型列表”选择已安装的模型。', 'Start your local server, then click "List Models" to pick an installed model.');
});
$('extvision').addEventListener('change', () => update({ local: { externalVision: $('extvision').value } }));
$('extmodels').addEventListener('change', () => {
  const m = discoveredLocal.find((m) => m.id === $('extmodels').value);
  if (m) void update({ local: { externalModel: m.id, externalVision: m.vision === true ? 'vision' : m.vision === false ? 'text' : 'auto' } });
});
for (const id of ['exturl', 'extmodel', 'ghmirror']) {
  $(id).addEventListener('change', () => update({ local: { externalUrl: $('exturl').value.trim(), externalModel: $('extmodel').value.trim(), ghMirror: $('ghmirror').value.trim(), ...(id !== 'ghmirror' ? { externalVision: 'auto' } : {}) } }));
}
$('probe').addEventListener('click', async () => {
  const endpoint = $('exturl').value.trim();
  $('probeout').textContent = t('正在读取模型…', 'Fetching model list…');
  $('probe').disabled = true;
  try {
    const r = await api.probe(endpoint);
    if ($('exturl').value.trim() !== endpoint) return;
    discoveredLocal = r.details ?? (r.models ?? []).map((id) => ({ id, vision: null }));
    modelOptions($('extmodels'), discoveredLocal, view.local.externalModel, r.ok ? t('选择一个已安装的模型', 'Choose an installed model') : t('未读取到模型', 'No models found'));
    $('probeout').textContent = r.ok
      ? (isEn() ? `Connected: ${discoveredLocal.length} models found.` : `已连接，找到 ${discoveredLocal.length} 个模型。${discoveredLocal.length ? '从上方列表选择，也可手动填写名称。' : '请先在本地服务中下载或加载模型。'}`)
      : (isEn() ? `Connection failed: ${r.error}` : `连不上：${r.error}`);
  } catch (err) { $('probeout').textContent = err?.message ?? String(err); }
  finally { $('probe').disabled = false; }
});
$('cpreset').addEventListener('change', () => {
  const p = view.cloud.presets?.find((p) => p.id === $('cpreset').value);
  if (p) void updateCloud({ provider: p.provider, presetId: p.id, model: p.model, baseUrl: p.baseUrl, vision: p.vision, webSearch: false });
});
$('cprovider').addEventListener('change', () => updateCloud({ provider: $('cprovider').value, presetId: $('cprovider').value === 'anthropic' ? 'anthropic' : 'custom', model: '', baseUrl: '', vision: 'auto' }));
$('cvision').addEventListener('change', () => updateCloud({ vision: $('cvision').value }));
$('cnew').addEventListener('click', () => profileAction('new'));
$('cprofilesave').addEventListener('click', async () => {
  const name = $('cprofilename').value.trim();
  if (!name) { $('cout').textContent = t('先给这个连接起个名字。', 'Enter a profile name first.'); $('cprofilename').focus(); return; }
  await profileAction('save', { name });
  $('cprofilename').value = '';
});
$('cmodelselect').addEventListener('change', () => {
  const m = discoveredCloud.find((m) => m.id === $('cmodelselect').value);
  if (m) void updateCloud({ model: m.id, vision: m.vision === true ? 'vision' : m.vision === false ? 'text' : 'auto' });
});
$('cdiscover').addEventListener('click', async () => {
  const endpoint = cloudEndpoint;
  $('cdiscover').disabled = true;
  $('cout').textContent = t('正在读取服务中的模型…', 'Listing available models…');
  try {
    const r = await api.cloud.models();
    if (endpoint !== cloudEndpoint) return;
    discoveredCloud = r.models ?? [];
    modelOptions($('cmodelselect'), discoveredCloud, view.cloud.model, r.ok ? t('选择可用模型', 'Choose a model') : t('可以手动填写模型名', 'Or enter model ID manually'));
    $('cout').textContent = r.ok
      ? (isEn() ? `Found ${discoveredCloud.length} models.` : `找到 ${discoveredCloud.length} 个模型。图片能力未知时，请根据服务商说明选择。`)
      : r.error || t('无法读取模型列表，可以手动填写模型名。', 'Could not list models; enter the model ID manually.');
  } catch (err) { $('cout').textContent = err?.message ?? String(err); }
  finally { $('cdiscover').disabled = false; }
});
$('cmodel').addEventListener('change', () => updateCloud({ model: $('cmodel').value, vision: 'auto' }));
$('curl').addEventListener('change', () => updateCloud({ baseUrl: $('curl').value }));
$('ceffort').addEventListener('change', () => updateCloud({ effort: $('ceffort').value }));
$('cksave').addEventListener('click', async () => {
  const key = $('ckey').value.trim();
  if (!key) return;
  // The address and the model typed so far go along, so the key is saved for the right host.
  await updateCloud({ model: $('cmodel').value, baseUrl: $('curl').value, key });
  $('ckey').value = '';
});
$('ckdel').addEventListener('click', () => {
  if (deleteKeyArmed) {
    deleteKeyArmed = false;
    clearTimeout(deleteKeyTimer);
    syncKeyDeleteButton();
    return void updateCloud({ key: null });
  }
  deleteKeyArmed = true;
  deleteKeyProfileId = view?.cloud?.activeProfileId || '';
  clearTimeout(deleteKeyTimer);
  deleteKeyTimer = setTimeout(() => {
    deleteKeyArmed = false;
    syncKeyDeleteButton();
  }, 4000);
  syncKeyDeleteButton();
});
$('ctest').addEventListener('click', async () => {
  $('cout').textContent = t('正在连接…', 'Testing connection…');
  const r = await window.zhidian.settings.cloud.test();
  $('cout').textContent = (r.ok ? '✓ ' : '✗ ') + r.message;
});
$('cenabled').addEventListener('change', () => updateCloud({ enabled: $('cenabled').checked, ...($('cenabled').checked ? {} : { byDefault: false }) }));
$('cdefault').addEventListener('change', () => updateCloud({ byDefault: $('cdefault').checked }));
$('cweb').addEventListener('change', () => updateCloud({ webSearch: $('cweb').checked }));

$('cumode')?.addEventListener('change', () => update({ computerUse: { mode: $('cumode').value } }));
$('cumaxsteps')?.addEventListener('change', () => update({ computerUse: { maxSteps: Number($('cumaxsteps').value) || 8 } }));
$('cupreferuia')?.addEventListener('change', () => update({ computerUse: { preferUia: $('cupreferuia').checked } }));
$('imgsource')?.addEventListener('change', () => update({ imageModels: { source: $('imgsource').value } }));
$('archiveenabled')?.addEventListener('change', () => update({ archive: { enabled: $('archiveenabled').checked } }));
$('archiveenabled_quick')?.addEventListener('change', () => update({ archive: { enabled: $('archiveenabled_quick').checked } }));
$('archiveroot')?.addEventListener('change', () => update({ archive: { rootDir: $('archiveroot').value.trim() } }));
$('archivecountdown')?.addEventListener('change', () => update({ archive: { countdownSec: Number($('archivecountdown').value) } }));
$('archiveignored')?.addEventListener('change', () => update({ archive: { ignoredApps: $('archiveignored').value.trim() } }));
$('archivepickdir')?.addEventListener('click', async () => {
  const res = await window.zhidian.archive.pickRootDir();
  if (res?.view) render(res.view);
});
window.zhidian.on('imageModels:progress', (p) => {
  const prog = $('imgprogress');
  if (!prog) return;
  prog.hidden = !p;
  if (p) {
    const pct = p.total ? Math.round((p.received / p.total) * 100) : 0;
    prog.textContent = isEn() ? `Downloading ${p.label}: ${pct}%` : `正在下载 ${p.label}：${pct}%`;
  }
});
$('hksave').addEventListener('click', () => update({ hotkeys: { point: $('hk1').value.trim(), pointAlt: $('hk2').value.trim() } }));
$('pointback').addEventListener('change', () => update({ pointBack: $('pointback').checked }));
$('naturalwheel').addEventListener('change', () => update({ naturalWheel: $('naturalwheel').checked }));
$('wiggle').addEventListener('change', () => update({ wiggle: $('wiggle').checked }));
$('launchlogin').addEventListener('change', () => update({ launchAtLogin: $('launchlogin').checked }));
$('ambient').addEventListener('change', () => update({ actions: { ambient: $('ambient').checked } }));
$('compact').addEventListener('change', () => update({ actions: { compact: $('compact').checked } }));
$('ignoredapps').addEventListener('change', () => update({ actions: { ignoredApps: $('ignoredapps').value.trim() } }));
$('translateto').addEventListener('change', () => update({ actions: { translateTo: $('translateto').value } }));
$('doctemplate').addEventListener('change', () => update({ actions: { template: $('doctemplate').value } }));
$('mcpclient').addEventListener('change', () => renderMcp(view));
$('ignorechips').addEventListener('click', (e) => {
  const btn = e.target.closest?.('[data-ignore]');
  if (!btn) return;
  const cur = $('ignoredapps').value.split(/[,，;\n]+/).map((s) => s.trim()).filter(Boolean);
  const add = btn.dataset.ignore.split(',').map((s) => s.trim()).filter(Boolean);
  const merged = [...new Set([...cur, ...add])].join(', ');
  $('ignoredapps').value = merged;
  void update({ actions: { ignoredApps: merged } });
});

function showDropNote(msg) {
  const out = $('dropout');
  out.hidden = !msg;
  out.textContent = msg || '';
}

const dz = $('dropzone');
dz.addEventListener('dragover', (e) => {
  e.preventDefault();
  dz.classList.add('over');
});
dz.addEventListener('dragleave', () => dz.classList.remove('over'));
dz.addEventListener('drop', async (e) => {
  e.preventDefault();
  dz.classList.remove('over');
  if (!e.dataTransfer?.files?.length) return;
  const res = await api.dropFiles(e.dataTransfer.files);
  showDropNote(res?.ok ? t('已在屏幕中央弹出文件操作面板。', 'Opened file action panel on screen.') : t('这些文件暂时没有可执行的操作。', 'No quick actions available for these files.'));
});
$('pickfiles').addEventListener('click', () => api.pickFiles());
$('actclip').addEventListener('click', async () => {
  const res = await api.actClipboard();
  showDropNote(res?.ok ? t('已在屏幕中央弹出剪贴板操作面板。', 'Opened clipboard action panel on screen.') : '');
});
$('openperm').addEventListener('click', () => api.openPermission());
$('try').addEventListener('click', () => {
  api.seen();
  api.tryPointing();
});
document.addEventListener('click', (e) => {
  const id = e.target.dataset?.copy;
  if (!id) return;
  window.zhidian.copy($(id).textContent);
  const restore = id === 'mcpconfig' ? t('复制配置', 'Copy Config') : t('复制', 'Copy');
  e.target.textContent = t('已复制', 'Copied');
  setTimeout(() => (e.target.textContent = restore), 1200);
});

window.zhidian.on('settings:changed', render);
window.zhidian.on('local:progress', (p) => {
  if (view) {
    view.local.status.installing = p;
    // Keep progress cheap, but update the controls when a background installation ends
    // (including one started in a settings window that has since been closed).
    if (installing !== (installPending || Boolean(p))) return render(view);
  }
  renderProgress(p);
});
function focusSection(which) {
  if (!which || which === 'general') {
    $('advancedSettings').open = false;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  $('advancedSettings').open = true;
  document.getElementById('sec-' + which)?.scrollIntoView({ behavior: 'smooth' });
  for (const button of document.querySelectorAll('.nav-item')) {
    const active = button.dataset.section === which;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'location'); else button.removeAttribute('aria-current');
  }
}
for (const button of document.querySelectorAll('.nav-item')) button.addEventListener('click', () => focusSection(button.dataset.section));
window.zhidian.on('focus', focusSection);

render(await api.get());
api.seen();
const hash = location.hash.slice(1);
if (hash) focusSection(hash);
