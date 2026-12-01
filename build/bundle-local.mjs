// Build-time only. The installed application never downloads these assets on first launch.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { MODELS, RUNTIME, SOURCES, runtimeAsset, localName } from '../src/main/local/catalog.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modelDir = path.join(root, 'models');
const verifyOnly = process.argv.includes('--verify-only');
const allowMissingAdapters =
  process.argv.includes('--allow-missing-adapters') ||
  process.env.ZHIDIAN_ALLOW_MISSING_ADAPTERS === '1';
const sourceName = process.env.ZHIDIAN_BUILD_SOURCE || 'huggingface';
const source = SOURCES[sourceName];
if (!source) throw new Error(`Unknown ZHIDIAN_BUILD_SOURCE: ${sourceName}`);
const customAdapterBase = (process.env.ZHIDIAN_ADAPTER_BASE_URL || '').trim().replace(/\/+$/, '');
if (customAdapterBase) {
  let parsedBase = null;
  try { parsedBase = new URL(customAdapterBase); } catch {}
  if (!/^https?:\/\//i.test(customAdapterBase) || !parsedBase || (parsedBase.protocol !== 'http:' && parsedBase.protocol !== 'https:')) {
    throw new Error(`Invalid ZHIDIAN_ADAPTER_BASE_URL: ${customAdapterBase}`);
  }
}
fs.mkdirSync(modelDir, {recursive:true});
async function sha256(file) {
  const hash=crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
async function matches(file, info) {
  return fs.existsSync(file) && fs.statSync(file).size === info.size && await sha256(file) === info.sha256;
}
function run(command, args) {
  return new Promise((resolve,reject)=>{
    const child=spawn(command,args,{stdio:'inherit',windowsHide:true});
    child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(new Error(`${command} exited ${code}`)));
  });
}
async function acquire(file, info, urlOrUrls, { retries = 4, connectTimeout = 30 } = {}) {
  if (await matches(file, info)) return;
  if (verifyOnly) throw new Error(`Missing or invalid offline asset: ${path.basename(file)}`);
  const urls = (Array.isArray(urlOrUrls) ? urlOrUrls : [urlOrUrls]).filter(Boolean);
  if (!urls.length) throw new Error(`No download URL configured for ${path.basename(file)}`);
  const partial = file + '.part';
  let lastErr = null;
  for (const url of urls) {
    if (await matches(partial, info)) {
      fs.renameSync(partial, file);
      return;
    }
    try {
      const curlArgs = [
        '--fail', '--location',
        '--retry', String(retries),
        '--connect-timeout', String(connectTimeout),
        '--continue-at', '-',
        '--output', partial,
        url,
      ];
      await run('curl', curlArgs);
      if (await matches(partial, info)) {
        fs.renameSync(partial, file);
        return;
      }
      fs.rmSync(partial, { force: true });
      lastErr = new Error(`SHA256 mismatch: ${path.basename(file)} (${url})`);
    } catch (err) {
      fs.rmSync(partial, { force: true });
      lastErr = err;
    }
  }
  throw lastErr || new Error(`Failed to acquire offline asset: ${path.basename(file)}`);
}

const ADAPTER_HF_REPO = 'misakamikotoghr-5205/ZhiDian-Qwen3.5-LoRA-GGUF';
const ADAPTER_GH_RELEASE_BASE = 'https://github.com/misakamikotoghr-5205/ZhiDian-Open/releases/download/v1.0.0';

function adapterUrls(filename, selectedSource) {
  const msOwner = (process.env.ZHIDIAN_MODELSCOPE_OWNER || '').trim() || 'misakamikotoghr-5205';
  const hfUrl = `https://huggingface.co/${ADAPTER_HF_REPO}/resolve/main/${filename}`;
  const hfMirrorUrl = `https://hf-mirror.com/${ADAPTER_HF_REPO}/resolve/main/${filename}`;
  const msUrl = `https://modelscope.cn/models/${msOwner}/ZhiDian-Qwen3.5-LoRA-GGUF/resolve/master/${filename}`;
  const ghUrl = `${ADAPTER_GH_RELEASE_BASE}/${filename}`;
  let ordered;
  if (selectedSource === 'modelscope') ordered = [msUrl, hfMirrorUrl, ghUrl, hfUrl];
  else if (selectedSource === 'hfmirror') ordered = [hfMirrorUrl, ghUrl, hfUrl];
  else ordered = [hfUrl, ghUrl, hfMirrorUrl];
  if (customAdapterBase) {
    ordered = [`${customAdapterBase}/${filename}`, ...ordered];
  }
  return ordered;
}

const argVal = (flag) => {
  const hit = process.argv.find((a) => a.startsWith(`${flag}=`));
  if (hit) return hit.slice(flag.length + 1);
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--') ? process.argv[idx + 1] : '';
};
const targetPlatform = argVal('--platform') || process.platform;
const targetArch = argVal('--arch') || process.arch;

const manifest={version:'1.0.0',format:2,models:[],runtime:{tag:RUNTIME.tag,platform:targetPlatform,arch:targetArch},adapters:null};
for (const model of MODELS.filter((m) => m.bundledDefault)) {
  for (const file of model.files) {
    const name=localName(file);
    console.log(`Verify bundled ${name}`);
    await acquire(path.join(modelDir,name),file,source.url(model,file));
    manifest.models.push({model:model.id,name,role:file.role,size:file.size,sha256:file.sha256,repo:model.repo,revision:model.revision});
  }
}

// v1.0 modular adapter registry (models/v06-adapters.json; verifies local GGUFs and downloads missing pinned LoRAs via acquire()).
const adapterManifest = path.join(modelDir, 'v06-adapters.json');
if (!fs.existsSync(adapterManifest)) throw new Error('models/v06-adapters.json is required for v1.0 modular adapter tracking.');
const adapterRegistry = JSON.parse(fs.readFileSync(adapterManifest, 'utf8'));
const verifiedAdapters = [];
const missingAdapters = [];
for (const [slot, info] of Object.entries(adapterRegistry.adapters || {})) {
  if (!(info.size > 0 && /^[a-f0-9]{64}$/.test(info.sha256 || ''))) continue;
  if (
    typeof info.file !== 'string' ||
    !info.file ||
    info.file === '.' ||
    info.file === '..' ||
    /[/\\\0]/.test(info.file) ||
    path.basename(info.file) !== info.file
  ) {
    throw new Error(`Invalid adapter filename in v06-adapters.json for slot "${slot}": ${info.file}`);
  }
  const filePath = path.join(modelDir, info.file);
  if (fs.existsSync(filePath)) {
    if (!(await matches(filePath, info))) {
      throw new Error(`Adapter slot "${slot}" (${info.file}) exists on disk but failed size/SHA-256 verification`);
    }
    verifiedAdapters.push(slot);
    continue;
  }
  if (verifyOnly) {
    if (allowMissingAdapters) {
      console.warn(`[bundle] Skipping absent adapter "${slot}" (${info.file}) under --verify-only --allow-missing-adapters`);
      missingAdapters.push(slot);
      continue;
    }
    throw new Error(`Missing pinned adapter slot "${slot}" (${info.file}); run npm run bundle or pass --allow-missing-adapters`);
  }
  console.log(`Acquire pinned LoRA adapter "${slot}": ${info.file}`);
  try {
    await acquire(
      filePath,
      info,
      adapterUrls(info.file, sourceName),
      allowMissingAdapters ? { retries: 0, connectTimeout: 10 } : { retries: 4, connectTimeout: 30 },
    );
    verifiedAdapters.push(slot);
  } catch (err) {
    if (allowMissingAdapters) {
      console.warn(`[bundle] Adapter "${slot}" (${info.file}) unavailable remotely (${err.message}); continuing because --allow-missing-adapters is set`);
      missingAdapters.push(slot);
      continue;
    }
    throw new Error(`Failed to acquire adapter slot "${slot}" (${info.file}): ${err.message}. Pass --allow-missing-adapters to continue without optional LoRAs.`);
  }
}
manifest.adapters = adapterRegistry;

const asset=runtimeAsset(targetPlatform,targetArch);
if (!asset) throw new Error(`Unsupported packaging platform: ${targetPlatform}-${targetArch}`);
const runtimeDir=path.join(modelDir,'runtime',`${targetPlatform}-${targetArch}`);
const runtimeManifest=path.join(runtimeDir,'verified-runtime.json');
let verified=false;
if (fs.existsSync(runtimeManifest)) {
  const info=JSON.parse(fs.readFileSync(runtimeManifest,'utf8'));
  verified=info.archiveSha256===asset.sha256 && info.files?.length>0;
  for (const file of info.files||[]) {
    if (path.basename(file.name)!==file.name || !await matches(path.join(runtimeDir,file.name),file)) verified=false;
  }
  if (info.symlinks) {
    for (const link of info.symlinks) {
      const lp=path.join(runtimeDir,link.name);
      try { if (fs.readlinkSync(lp)!==link.target) verified=false; } catch { verified=false; }
    }
  }
}
if (!verified) {
  if (verifyOnly) throw new Error('Bundled runtime has not passed archive/file verification');
  const archive=path.join(modelDir,asset.name);
  await acquire(archive,asset,RUNTIME.url(asset.name));
  const unpack=fs.mkdtempSync(path.join(modelDir,'.runtime-'));
  try {
    if (archive.endsWith('.zip') && process.platform !== 'win32') {
      await run('7z',['x','-y',`-o${unpack}`,archive]).catch(()=>run('tar',['-xf',archive,'-C',unpack]));
    } else {
      await run('tar',['-xf',archive,'-C',unpack]);
    }
    const files=[];
    function visit(dir) { for(const entry of fs.readdirSync(dir,{withFileTypes:true})) {const file=path.join(dir,entry.name);if(entry.isDirectory())visit(file);else files.push(file);} }
    visit(unpack);
    const server=files.find(file=>path.basename(file)===(targetPlatform==='win32'?'llama-server.exe':'llama-server'));
    if (!server) throw new Error('Verified archive has no llama-server');
    fs.rmSync(runtimeDir,{recursive:true,force:true});
    fs.mkdirSync(runtimeDir,{recursive:true});
    const records=[], symlinks=[];
    const serverDir=path.dirname(server);
    for(const file of fs.readdirSync(serverDir,{withFileTypes:true})) {
      const sourceFile=path.join(serverDir,file.name);
      const destFile=path.join(runtimeDir,file.name);
      if (file.isSymbolicLink()) {
        const linkTarget=fs.readlinkSync(sourceFile);
        if (path.isAbsolute(linkTarget) || linkTarget.includes('..') || path.basename(linkTarget)!==linkTarget) continue;
        fs.symlinkSync(linkTarget,destFile);
        symlinks.push({name:file.name,target:linkTarget});
        continue;
      }
      if (!file.isFile()) continue;
      fs.copyFileSync(sourceFile,destFile);
      if (targetPlatform!=='win32' && file.name==='llama-server') fs.chmodSync(destFile,0o755);
      records.push({name:file.name,size:fs.statSync(sourceFile).size,sha256:await sha256(sourceFile)});
    }
    fs.writeFileSync(runtimeManifest,JSON.stringify({archive:asset.name,archiveSha256:asset.sha256,files:records,symlinks},null,2)+'\n');
  } finally {
    const expectedPrefix=path.resolve(modelDir)+path.sep;
    if (!path.resolve(unpack).startsWith(expectedPrefix)) throw new Error('Refusing unsafe build cleanup');
    fs.rmSync(unpack,{recursive:true,force:true});
  }
  fs.unlinkSync(archive);
}
manifest.runtime.files=JSON.parse(fs.readFileSync(runtimeManifest,'utf8')).files;
fs.writeFileSync(path.join(modelDir,'bundle-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log(
  `Offline bundle verified (${targetPlatform}-${targetArch}): Qwen3.5-4B default model + ${verifiedAdapters.length} verified LoRA adapter(s)` +
  (missingAdapters.length ? ` (${missingAdapters.length} absent under --allow-missing-adapters)` : '') +
  ` + llama.cpp runtime (${RUNTIME.tag}). No first-launch model download.`
);
