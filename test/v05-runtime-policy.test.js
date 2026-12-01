import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hardwareProfile } from '../src/main/local/hardware.js';
import { MODELS, MODEL_TIERS, getModel, modelsByTier } from '../src/main/local/catalog.js';
import { LocalRuntime } from '../src/main/local/runtime.js';
import { Office } from '../src/main/office/index.js';
import { BASIC_ACTIONS } from '../src/main/office/policy.js';

test('memory pressure selects small (qwen2.5-vl-3b); capable idle machine selects large (qwen3.5-4b); dual-tier 4B+9B catalog exposed', () => {
  const GiB = 1024 ** 3;
  assert.equal(hardwareProfile({totalMemory: 16*GiB, freeMemory: 8*GiB}).tier, 'large');
  assert.equal(hardwareProfile({totalMemory: 16*GiB, freeMemory: 8*GiB}).recommended, 'qwen3.5-4b');
  assert.equal(hardwareProfile({totalMemory: 16*GiB, freeMemory: 8*GiB}).advancedRecommended, 'qwen3.5-9b-pruned');
  assert.equal(hardwareProfile({totalMemory: 32*GiB, freeMemory: 16*GiB}).advancedRecommended, 'qwen3.5-9b');
  assert.equal(hardwareProfile({totalMemory: 16*GiB, freeMemory: 4*GiB}).tier, 'small');
  assert.equal(hardwareProfile({totalMemory: 16*GiB, freeMemory: 4*GiB}).recommended, 'qwen2.5-vl-3b');
  assert.equal(hardwareProfile({totalMemory: 8*GiB, freeMemory: 7*GiB}).tier, 'small');
  assert.deepEqual(MODELS.map(m=>m.id), [
    'qwen3.5-4b',
    'qwen3.5-4b-pruned',
    'qwen3.5-4b-fused',
    'qwen3.5-9b',
    'qwen3.5-9b-pruned',
    'qwen3.5-9b-fused',
    'qwen2.5-vl-3b',
    'ui-tars-1.5-7b',
    'qwen2.5-vl-7b',
  ]);
  assert.equal(MODEL_TIERS.basic.defaultModelId, 'qwen3.5-4b');
  assert.equal(MODEL_TIERS.basic.fusedModelId, 'qwen3.5-4b-fused');
  assert.equal(MODEL_TIERS.advanced.defaultModelId, 'qwen3.5-9b');
  assert.equal(MODEL_TIERS.advanced.fusedModelId, 'qwen3.5-9b-fused');
  assert.ok(modelsByTier('basic').some(m => m.id === 'qwen3.5-4b'));
  assert.ok(modelsByTier('basic').some(m => m.id === 'qwen3.5-4b-fused'));
  assert.ok(modelsByTier('advanced').some(m => m.id === 'qwen3.5-9b'));
  assert.ok(modelsByTier('advanced').some(m => m.id === 'qwen3.5-9b-pruned'));
  assert.ok(modelsByTier('advanced').some(m => m.id === 'qwen3.5-9b-fused'));
});

test('dual-tier 4B basic and 9B advanced catalog entries expose pinned metadata and isolated LoRA adapter slots', () => {
  const m4 = getModel('qwen3.5-4b');
  const m4p = getModel('qwen3.5-4b-pruned');
  const m9 = getModel('qwen3.5-9b');
  const m9p = getModel('qwen3.5-9b-pruned');
  assert.equal(m4.tier, 'basic');
  assert.equal(m9.tier, 'advanced');
  assert.equal(m9.repo, 'unsloth/Qwen3.5-9B-GGUF');
  assert.match(m9.revision, /^[a-f0-9]{40}$/);
  for (const f of m9.files) {
    assert.ok(f.size > 0, `expected positive size for ${f.name}`);
    assert.match(f.sha256, /^[a-f0-9]{64}$/, `expected pinned sha256 for ${f.name}`);
  }
  // Stock 32-layer LoRAs must never share filenames with pruned 28-layer slots or cross-size 4B/9B slots.
  const allAdapterFiles = [
    m4.adapters.computerUse, m4.adapters.fileOps,
    m4p.adapters.computerUse, m4p.adapters.fileOps,
    m9.adapters.computerUse, m9.adapters.fileOps,
    m9p.adapters.computerUse, m9p.adapters.fileOps,
  ];
  assert.equal(new Set(allAdapterFiles).size, allAdapterFiles.length);

  // models/v06-adapters.json must expose dual-tier schema v3 entries with verified sizes/SHA-256 for both 4B and 9B.
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const regPath = path.join(repoRoot, 'models', 'v06-adapters.json');
  const reg = JSON.parse(fs.readFileSync(regPath, 'utf8'));
  assert.equal(reg.schemaVersion, 3);
  assert.equal(reg.tiers.basic.modelId, 'qwen3.5-4b');
  assert.equal(reg.tiers.advanced.modelId, 'qwen3.5-9b');

  for (const [id, model] of [['qwen3.5-4b-pruned', m4p], ['qwen3.5-9b-pruned', m9p]]) {
    const entry = reg.prunedBases[id];
    assert.ok(entry, `missing prunedBases entry ${id}`);
    assert.ok(entry.size > 0);
    assert.match(entry.sha256, /^[a-f0-9]{64}$/);
    assert.equal(model.files[0].size, entry.size);
    assert.equal(model.files[0].sha256, entry.sha256);
    assert.ok(fs.existsSync(path.join(repoRoot, entry.manifest)), `missing manifest ${entry.manifest}`);
  }

  for (const id of ['qwen3.5-4b-fused', 'qwen3.5-9b-fused']) {
    const model = getModel(id);
    const entry = reg.fusedBases[id];
    assert.ok(model, `missing fused catalog model ${id}`);
    assert.ok(entry, `missing fusedBases registry entry ${id}`);
    assert.equal(model.localOnly, true);
    assert.deepEqual(model.fusedCapabilities, ['computerUse', 'fileOps']);
    assert.equal(model.files[0].name, entry.modelFile);
    assert.equal(model.files[0].size, entry.size);
    assert.equal(model.files[0].sha256, entry.sha256);
    assert.equal(model.files[1].name, entry.mmprojFile);
    assert.equal(model.files[1].size, entry.mmprojSize);
    assert.equal(model.files[1].sha256, entry.mmprojSha256);
    const reportPath = path.join(repoRoot, entry.report);
    assert.ok(fs.existsSync(reportPath), `missing fused benchmark report ${entry.report}`);
    const bench = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    assert.equal(bench.winner.passedGate, true);
    assert.equal(bench.winner.file, entry.modelFile);
    assert.equal(bench.winner.size, entry.size);
    assert.equal(bench.winner.sha256, entry.sha256);
    assert.equal(bench.mmproj.file, entry.mmprojFile);
    assert.equal(bench.mmproj.size, entry.mmprojSize);
    assert.equal(bench.mmproj.sha256, entry.mmprojSha256);

    // Fused models natively enable pointerMode without requiring external LoRA files.
    const runtime = new LocalRuntime({
      baseDir: os.tmpdir(),
      getConfig: () => ({ modelId: id }),
      resources: { totalMemory: 16 * 1024 ** 3, freeMemory: 8 * 1024 ** 3 },
    });
    runtime.modelInstalled = (m) => m.id === id;
    assert.equal(runtime.activeModel().id, id);
    assert.deepEqual(runtime.adapterPaths(model), []);
    assert.equal(runtime.pointerMode(), true);
  }

  for (const slot of ['computer-use', 'file-ops', 'computer-use-9b', 'file-ops-9b']) {
    const entry = reg.adapters[slot];
    assert.ok(entry, `missing adapter registry slot ${slot}`);
    assert.ok(entry.size > 0);
    assert.match(entry.sha256, /^[a-f0-9]{64}$/);
    assert.ok(fs.existsSync(path.join(repoRoot, entry.report)), `missing report ${entry.report}`);
    const ggufPath = path.join(repoRoot, 'models', entry.file);
    if (fs.existsSync(ggufPath)) {
      assert.equal(fs.statSync(ggufPath).size, entry.size, `size mismatch for ${entry.file}`);
      const digest = crypto.createHash('sha256').update(fs.readFileSync(ggufPath)).digest('hex');
      assert.equal(digest, entry.sha256, `sha256 mismatch for ${entry.file}`);
    }
  }
});

test('automatic selection uses the hardware recommendation and may fall back to installed small', () => {
  const runtime = new LocalRuntime({baseDir: os.tmpdir(), getConfig:()=>({modelId:''}), resources:{totalMemory:32*1024**3,freeMemory:16*1024**3}});
  runtime.modelInstalled = () => true;
  assert.equal(runtime.activeModel().id, 'qwen3.5-4b');
  runtime.modelInstalled = m => m.id === 'qwen2.5-vl-3b';
  assert.equal(runtime.activeModel().id, 'qwen2.5-vl-3b');
  assert.equal(runtime.tier(), 'small');
});

test('a saved explicit large-model choice is honored even when available memory recommends small', () => {
  const runtime = new LocalRuntime({baseDir: os.tmpdir(), getConfig:()=>({modelId:'qwen3.5-4b'}), resources:{totalMemory:16*1024**3,freeMemory:4*1024**3}});
  runtime.modelInstalled = () => true;
  assert.equal(runtime.hardware.recommended, 'qwen2.5-vl-3b');
  assert.equal(runtime.activeModel().id, 'qwen3.5-4b');
  assert.equal(runtime.tier(), 'large');
});

test('a saved explicit small-model choice is honored on a machine that recommends large', () => {
  const runtime = new LocalRuntime({baseDir: os.tmpdir(), getConfig:()=>({modelId:'qwen2.5-vl-3b'}), resources:{totalMemory:32*1024**3,freeMemory:16*1024**3}});
  runtime.modelInstalled = () => true;
  assert.equal(runtime.hardware.recommended, 'qwen3.5-4b');
  assert.equal(runtime.activeModel().id, 'qwen2.5-vl-3b');
  assert.equal(runtime.tier(), 'small');
});

test('an unavailable explicitly selected model never silently runs the other installed model', () => {
  for (const requested of MODELS) {
    const runtime = new LocalRuntime({baseDir: os.tmpdir(), getConfig:()=>({modelId:requested.id}), resources:{totalMemory:32*1024**3,freeMemory:16*1024**3}});
    runtime.modelInstalled = model => model.id !== requested.id;
    runtime.binaryPath = () => 'present-runtime';
    assert.equal(runtime.activeModel(), null, `missing ${requested.id} must require a new selection`);
    assert.equal(runtime.ready(), false);
  }
});

test('returning from an explicit choice to automatic follows the hardware recommendation', () => {
  const config = { modelId: 'qwen3.5-4b' };
  const runtime = new LocalRuntime({baseDir: os.tmpdir(), getConfig:()=>config, resources:{totalMemory:16*1024**3,freeMemory:4*1024**3}});
  runtime.modelInstalled = () => true;
  assert.equal(runtime.activeModel().id, 'qwen3.5-4b');
  config.modelId = '';
  assert.equal(runtime.activeModel().id, 'qwen2.5-vl-3b');
});

test('removed legacy 0.8B and 2B preferences remain compatible with automatic selection', () => {
  for (const legacyId of ['qwen3.5-0.8b', 'qwen3.5-2b']) {
    const runtime = new LocalRuntime({baseDir: os.tmpdir(), getConfig:()=>({modelId:legacyId}), resources:{totalMemory:32*1024**3,freeMemory:16*1024**3}});
    runtime.modelInstalled = () => true;
    assert.equal(runtime.activeModel().id, 'qwen3.5-4b');
  }
});

test('bundled weights stay in place and an office adapter never enables pointer response parsing', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zhidian-bundle-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const bundle=path.join(dir,'bundled');fs.mkdirSync(bundle);
  const runtime=new LocalRuntime({baseDir:path.join(dir,'user'),bundleDir:bundle,getConfig:()=>({})});
  const file={role:'model',name:'fixture.gguf',size:4};const model={id:'fixture',files:[file],adapter:'pointer.gguf',officeAdapter:'office.gguf'};
  fs.writeFileSync(path.join(bundle,file.name),'GGUF');
  fs.writeFileSync(path.join(bundle,model.officeAdapter),'GGUF');
  runtime.activeModel=()=>model;
  assert.equal(runtime.modelPath(model,'model'),path.join(bundle,file.name));
  assert.equal(runtime.modelInstalled(model),true);
  assert.equal(runtime.pointerMode(),false);
  assert.equal(fs.existsSync(path.join(dir,'user')),false);
});

test('small tier limits advertised and executable actions; advanced commands cannot bypass UI', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zhidian-policy-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'source.txt');fs.writeFileSync(file,'This is the source document.');
  let tier='small';const office=new Office({documentsDir:dir,getTier:()=>tier});
  const ctx=office.context({files:[file]});
  assert.ok(office.offers(ctx).every(a=>BASIC_ACTIONS.includes(a.id)));
  await assert.rejects(office.run('file.typeset',ctx),/模型档位/);
  assert.deepEqual(fs.readdirSync(dir),['source.txt']);
  tier='large';assert.ok(office.offers(ctx).some(a=>a.id==='file.typeset'));
  assert.ok(!office.offers(ctx).some(a=>a.id==='files.zip'));
});
