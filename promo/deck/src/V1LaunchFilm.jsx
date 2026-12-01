import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Easing,
  Img,
  OffthreadVideo,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { TransitionSeries, linearTiming, springTiming } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { slide } from '@remotion/transitions/slide';
import { wipe } from '@remotion/transitions/wipe';
import { C, FONT_MONO, FONT_SANS, AnimatedCounter, clamp, easeOut } from './theme.jsx';

export const V1_FPS = 30;
const T_OVERLAP = 12;
// 8 feature-complete chapters:
// 222 + 312 + 282 + 282 + 282 + 372 + 342 + 270 - 7*12 = 2364 - 84 = 2280 frames = EXACTLY 76.00s!
// Exact chapter starts: 0s, 7s, 17s, 26s, 35s, 44s, 56s, 67s -> 76s
const DURS = [222, 312, 282, 282, 282, 372, 342, 270];
export const V1_TOTAL_FRAMES = DURS.reduce((a, b) => a + b, 0) - T_OVERLAP * (DURS.length - 1);

const EMERALD = '#34F5C5';
const VIOLET = '#A78BFA';
const BLUE = '#60A5FA';
const ROSE = '#FB7185';
const AMBER = '#F59E0B';

const COPY = {
  en: {
    assetDir: 'v1-live-en',
    brandTag: 'ZHIDIAN v1.2 · APACHE-2.0 OPEN SOURCE',
    offlinePill: '100% OFFLINE · 127.0.0.1',
    chapters: [
      { id: '00', name: 'v1.2 Overview' },
      { id: '01', name: 'Layer & NL CU' },
      { id: '02', name: 'Smart Organizer' },
      { id: '03', name: 'Opt-In Archive' },
      { id: '04', name: 'ONNX Image' },
      { id: '05', name: 'Office & 6 Skills' },
      { id: '06', name: 'Bench & MCP' },
      { id: '07', name: 'v1.2 Verified' },
    ],

    // Ch 00: Opening Hook — Overview
    c0Eyebrow: 'SCREEN-NATIVE OFFLINE DESKTOP AI WORKBENCH · v1.2',
    c0Line1: 'Press F8. Switch occluded layers. Type NL.',
    c0Line2: '7 Local Studios + Guarded Computer Use.',
    c0Sub: 'Zero Cloud · Zero Mouse Hijack · Offline Qwen3.5-4B/9B + Alpha-Safe ONNX · 8 Audit Fixes Verified on Win11',
    c0Pills: [
      { t: 'Stacked .layer-switch & NL Control', c: EMERALD },
      { t: '63ms Esc Kill + 24px Mouse Stop', c: ROSE },
      { t: 'F8 4-Mode Organizer & Rollback', c: C.cyan },
      { t: 'Opt-In 8s Archive & Full-Ledger PPT', c: AMBER },
      { t: 'Alpha-Safe ONNX Cutout + 4× Upscale', c: VIOLET },
      { t: 'PPT · % Sheet Audit · Anti-Blind-Spot PDF', c: BLUE },
    ],
    c0CardTitle: 'SPATIAL DESKTOP · .LAYER-SWITCH & DUAL KILL-SWITCH',
    c0CardStatus: '● 0 B CLOUD EGRESS',
    c0FgWin: 'Layer #1 · Calculator (Foreground)',
    c0BgWin: 'Layer #2 · Code Editor (Occluded)',
    c0LassoTag: 'F8 .LAYER-SWITCH LOCK',
    c0PhysMouse: 'Your Mouse (Untouched)',
    c0AiCursor: 'AI Secondary Cursor',
    c0KillBanner: '⚡ 63ms ESC PROCESS KILL + 24px MOUSE STOP',
    c0FootTags: ['Qwen3.5-4B / 9B', '7 Strict-CSP Studios', 'Headless MCP', 'Hermes Plugin 49/49'],

    // Ch 01: Layer Recognition, Stacked Layer Switch & NL Computer Use (v1.2 Hardened)
    c1Badge: '01 · LAYER SWITCH, NL CONTROL & v1.2 SAFETY HARDENING',
    c1Title: 'Switch Occluded Layer #2. Type Natural Language. Abort in 63ms.',
    c1Sub: 'F8 .layer-switch isolates occluded UIA controls; v1.2 refreshes UIA every turn with step history to prevent duplicate runs',
    c1RightTag: 'v1.2 ZERO-DUP CU + 63ms ESC',
    c1DiagChrome: 'STACKED WINDOW SOLVER · .LAYER-SWITCH + NL INTENT',
    c1DiagLock: '✓ LAYER #2 LOCKED · UIA ISOLATED',
    c1CalcTitle: 'Layer #1 · CloudCalc (PID 1890)',
    c1CalcBadge: 'FOREGROUND SUBTRACTED',
    c1CodeTitle: 'Layer #2 · Code · package.json (PID 4210)',
    c1SaveBtn: 'Save (Ctrl+S)',
    c1SavedBtn: '✓ Saved!',
    c1CodeUpdated: '"1.2.0"   // ✓ 1-step zero-dup',
    c1CodePending: '"1.0.0"   // → 1.2.0',
    c1F8Tag: 'F8 .LAYER-SWITCH + AI COMMAND',
    c1LayerStack: [
      { z: 'Layer #0', app: 'ZhiDian Overlay', tag: 'Auto-Hide', c: C.dim, strike: true },
      { z: 'Layer #1', app: 'CloudCalc (PID 1890)', tag: 'Subtracted', c: AMBER, strike: false },
      { z: 'Layer #2', app: 'Code Editor (PID 4210)', tag: '✓ UIA Locked', c: EMERALD, strike: false },
    ],
    c1LiveChrome: 'v1.2 LIVE CU · .LAYER-SWITCH · NL PLAN · 63ms ESC KILL · SAVE SKILL',
    c1KillTag: '⚡ 63ms ESC + 24px STOP',
    c1Callouts: [
      { k: 'STACKED LAYERS', t: '.layer-switch + NL Routing', d: 'Pick 100%-occluded Layer #2 & type NL directly into #cuplan', c: EMERALD },
      { k: 'v1.2 ZERO DUPLICATION', t: 'Fresh UIA + Step History', d: 'Force-refreshes live controls & passes executedSteps every turn', c: C.cyan },
      { k: 'v1.2 REAL-TIME ABORT', t: '63ms Esc Kill + 24px Stop', d: 'AbortSignal kills in-flight native executor immediately on Esc', c: ROSE },
      { k: 'REUSABLE MEMORY', t: 'High-Risk Pause & SKILL.md', d: 'Idle-mode high-risk confirm + 1-click Save-as-Skill hot reload', c: VIOLET },
    ],

    // Ch 02: Smart File Organizer
    c2Badge: '02 · F8 SMART FILE ORGANIZER',
    c2Title: 'Box Messy Desktop Files → 4 Modes, Dry-Run Tree & 1-Click Undo',
    c2Sub: 'Instant rule fast-path + local LLM tie-breaker organizes scattered files with zero overwrites and atomic rollback',
    c2RightTag: 'ZERO-DESTRUCTIVE MOVE',
    c2DesktopChrome: 'DESKTOP F8 SELECTION · 5 SCATTERED FILES',
    c2LassoLabel: 'F8 LASSO · 5 FILES FRAMED',
    c2Unsorted: 'Desktop / Unsorted',
    c2ComNote: 'F8 → 5 files resolved via Shell COM · 0 temp files',
    c2LocalTag: '100% LOCAL · STRICT CSP',
    c2Files: [
      { name: 'MSA_v2.docx', cat: 'Contracts', col: BLUE, x: 42, y: 42 },
      { name: 'Q4_Metrics.csv', cat: 'Finance', col: EMERALD, x: 300, y: 34 },
      { name: 'Release_Notes.md', cat: 'Documents', col: C.cyan, x: 545, y: 48 },
      { name: 'Launch_Hero.png', cat: 'Images', col: VIOLET, x: 145, y: 176 },
      { name: 'Budget.xlsx', cat: 'Finance', col: EMERALD, x: 435, y: 184 },
    ],
    c2TreeTitle: 'DRY-RUN FOLDER TREE PREVIEW (ATOMIC MOVE)',
    c2TreeSafe: '0 Overwrites · Auto-Dedupe (2) · EXDEV Safe',
    c2TreeFolders: [
      { dir: 'Contracts/', files: 'MSA_v2.docx', col: BLUE },
      { dir: 'Finance/', files: 'Q4_Metrics.csv, Budget.xlsx', col: EMERALD },
      { dir: 'Documents/', files: 'Release_Notes.md', col: C.cyan },
      { dir: 'Images/', files: 'Launch_Hero.png', col: VIOLET },
    ],
    c2UndoBtn: '↶ 1-Click Undo Rollback Ready',
    c2LiveChrome: 'v1.2 SMART ORGANIZER · 4 MODES · DRY-RUN & ROLLBACK',
    c2ModesTitle: '4 CLASSIFICATION MODES (LIVE SWITCHABLE)',
    c2Modes: [
      { name: 'By Category', desc: 'Contracts · Finance · Docs · Images', col: EMERALD },
      { name: 'By Project', desc: 'Group cross-format project assets', col: C.cyan },
      { name: 'By Date', desc: 'Auto-bucket by YYYY-MM timeline', col: BLUE },
      { name: 'Custom Rules', desc: 'Override per file or natural prompt', col: VIOLET },
    ],
    c2FootNote: '✓ Persistent rollback manifest saved locally — restore exact source paths anytime',

    // Ch 03: Opt-In Close-Triggered 8s Auto-Archive & Full-Ledger Memory Hub (v1.2 Hardened)
    c3Badge: '03 · OPT-IN 8s AUTO-ARCHIVE & FULL-LEDGER MEMORY HUB',
    c3Title: 'Opt-In 8s Auto-Archive · Cross-Root Undo · Full-History Weekly PPT',
    c3Sub: 'Disabled by default in Settings; turning off cancels live timers instantly, root changes preserve undo & #51+ docs join PPT',
    c3RightTag: 'v1.2 OPT-IN & HARDENED',
    c3Step1Tag: 'STEP 1 · OPT-IN ACTIVE DOCUMENT PILL (DISABLED BY DEFAULT)',
    c3Step1File: 'Editing Q4_Financials.xlsx',
    c3Step1Sub: 'EXCEL · Passive COM Attach · Toggle Off Cancels Pending Timers Immediately',
    c3Step1Pill: 'OPT-IN TRACKING',
    c3Step2Tag: 'STEP 2 · DOCUMENT CLOSED → 8s NON-INTRUSIVE COUNTDOWN',
    c3FileName: 'Q4_Financials.xlsx',
    c3ArchivePath: '→ ZhidianArchive / Finance / 2026-11 /',
    c3RingWait: 'Editing',
    c3RingCount: 'Auto-Archive',
    c3RingDone: 'Archived!',
    c3LockMsg0: 'Monitoring open handle — never interrupts active edits',
    c3LockMsg1: 'File lock released · Disabling switch aborts countdown cleanly',
    c3LockMsg2: '✓ Archived & indexed · Trusted .roots.json preserves cross-root Undo',
    c3BtnNow: 'Archive Now',
    c3BtnCat: 'Change Category',
    c3BtnUndo: 'Undo',
    c3Guards: [
      { t: 'v1.2 Instant Disable Stop', d: 'Cancels active countdowns & re-checks enabled flag', c: AMBER },
      { t: 'v1.2 Cross-Root Undo', d: 'Trusted .roots.json restores old roots, blocks forgery', c: C.cyan },
      { t: 'v1.2 Full-Ledger Search', d: 'Ranks #51+ archived docs join Weekly Digest PPT', c: EMERALD },
    ],
    c3LiveChrome: 'v1.2 ARCHIVE MEMORY HUB · FULL-LEDGER SEARCH & WEEKLY PPT',
    c3NoCloud: '0 CLOUD SYNC',
    c3HubCards: [
      { k: 'UNLIMITED ACTIVE LEDGER', t: 'Full-Text Excerpt Search (#51+)', d: 'Query entire archive ledger offline by filename or content excerpt', c: VIOLET },
      { k: 'ONE-CLICK SYNTHESIS', t: 'Generate Weekly Digest PPT', d: 'Include any historical search match into executive weekly .pptx', c: EMERALD },
    ],

    // Ch 04: Local ONNX AI Image Studio (v1.2 Alpha-Preserving Pipeline)
    c4Badge: '04 · LOCAL ONNX AI IMAGE STUDIO (v1.2 ALPHA-SAFE)',
    c4Title: 'Offline Cutout → Alpha-Safe 4× Upscale → BG Swap & Insert to PPT',
    c4Sub: 'SHA-256 pinned ONNX models + 4-stage RGBA pipeline; v1.2 bilinearly upscales alpha matte so Cutout + 4× Upscale compose cleanly',
    c4RightTag: 'v1.2 ALPHA-SAFE ONNX',
    c4StageChrome: 'INTERACTIVE SPLIT-SLIDER COMPARISON · REAL ONNX OUTPUTS',
    c4AfterTag: 'AFTER',
    c4BeforeTag: 'ORIGINAL',
    c4LiveChrome: 'v1.2 IMAGE STUDIO · CUTOUT → 4× ALPHA-SAFE → BG SWAP → PPT',
    c4Acts: [
      {
        id: 'rmbg',
        name: 'RMBG-1.4 Cutout',
        size: '44 MB ONNX',
        before: 'ai_rmbg_before.png',
        after: 'ai_rmbg_after.png',
        checker: true,
        accent: ROSE,
        caption: 'Offline subject matting outputs clean transparent-alpha PNG (source untouched)',
      },
      {
        id: 'upscale',
        name: 'Real-ESRGAN 4× (Alpha-Safe)',
        size: 'v1.2 Alpha Matte',
        before: 'ai_upscale_before.png',
        after: 'ai_upscale_after.png',
        checker: false,
        accent: C.cyan,
        caption: 'v1.2 preserves & upscales alpha transparency after RMBG cutout so BG replacement works cleanly',
      },
      {
        id: 'inpaint',
        name: 'LaMa De-Watermark',
        size: '208 MB Mask',
        before: 'ai_inpaint_before.png',
        after: 'ai_inpaint_after.png',
        checker: false,
        accent: EMERALD,
        caption: 'Strict mask-bounded pixel synthesis erases watermarks while keeping unmasked pixels bit-exact',
      },
    ],
    c4PptBannerTitle: 'Cutout + 4× Upscale + BG Swap → "Insert into Current PPT"',
    c4PptBannerSub: 'DirectML / CPU Offline · Alpha Matte Preserved · Zero Cloud Watermarks',

    // Ch 05: Flagship Office Trio + @1/@2 Cross-Check + 6 Built-In Skills (v1.2 Precision & Anti-Blind-Spot)
    c5Badge: '05 · OFFICE TRIO, v1.2 ACCURACY FIXES & 6 LOCAL SKILLS',
    c5Title: 'Native PPT Charts · Exact % Formula Sheet · Anti-Blind-Spot PDF Diff',
    c5Sub: 'Strict-CSP pure-Node engines: v1.2 fixes Excel % KPI scaling (44.90% → +44.9%) & flags scanned / >120-page PDFs explicitly',
    c5RightTag: "STRICT CSP: style-src 'self'",
    c5Beats: [
      {
        num: 'BEAT 1 / 3',
        name: 'PPT Blueprint Studio',
        chrome: 'STUDIO 1 · PPT BLUEPRINT + NATIVE EDITABLE OOXML CHARTS',
        still: 'still_ppt.png',
        accent: EMERALD,
        headline: 'Multi-File F8 → 8 Curated Themes → Native OOXML Bar Chart .pptx',
        bullets: [
          'Fuse .docx briefs, .xlsx sheets & PNGs into structured decks offline',
          '8 one-click themes + 9B aesthetic self-audit + per-slide layout control',
          'Exports real editable PowerPoint OOXML charts — never static bitmaps',
        ],
        highlightK: 'OUTPUT PROOF',
        highlightV: 'Real Editable OOXML Bar Chart .pptx · 0 Cloud Calls',
      },
      {
        num: 'BEAT 2 / 3',
        name: 'Formula Sheet & @1/@2 Cross-Check',
        chrome: 'STUDIO 3 · LIVE <f>SUM + v1.2 EXACT % KPI + @1/@2 AUDIT',
        still: 'still_sheet.png',
        accent: C.cyan,
        headline: 'Exact % Excel KPI (44.90% → +44.9%) + Undo + @1/@2 Audit',
        bullets: [
          'v1.2 formats Excel percent cells accurately (+44.9%, never 100× shrunk)',
          'Reversible Undo + live-formula <f>SUM / AVERAGE .xlsx & pure SVG charts',
          '@1 Excel ($294.8M) vs @2 Word ($249.8M): AI cursor flags -$45.0M typo!',
        ],
        highlightK: 'v1.2 VERIFIED ACCURACY',
        highlightV: '44.90% → +44.9% KPI · @1/@2 Flags -$45.0M · Undo',
      },
      {
        num: 'BEAT 3 / 3',
        name: 'Contract Redline Diff & 6 Skills',
        chrome: 'STUDIO 4 · REDLINE DIFF + v1.2 SCANNED & >120p PDF GUARDS',
        still: 'still_redline.png',
        accent: ROSE,
        headline: '5% → 15% High-Risk Diff + v1.2 Scanned / >120p PDF Warnings',
        bullets: [
          'Bounded LCS isolates High-Risk penalty jumps & exports zero-XSS reports',
          'v1.2 rejects differing zero-text scanned PDFs (prompts OCR, never 0-diff)',
          'v1.2 surfaces explicit partial-check banners for >120-page PDFs everywhere',
        ],
        highlightK: 'v1.2 ZERO SILENT BLIND SPOTS',
        highlightV: 'OCR Guard · >120p Partial Banner · 0 innerHTML',
      },
    ],
    c5SkillsTitle: '6 BUILT-IN v1.2 HOT-RELOAD SKILLS (skills/<id>/SKILL.md)',
    c5Skills: [
      { id: 'office-docs', desc: 'PPT · % Sheet · Diff', c: EMERALD },
      { id: 'image-studio', desc: 'Alpha-Safe ONNX', c: ROSE },
      { id: 'file-organizer', desc: '4-Mode Rollback', c: C.cyan },
      { id: 'auto-archiver', desc: 'Opt-In 8s Archive', c: AMBER },
      { id: 'vision-grounding', desc: '.layer-switch Lock', c: BLUE },
      { id: 'process-interact', desc: 'Zero-Dup & 63ms Esc', c: VIOLET },
    ],

    // Ch 06: Offline 4B/9B Pruning, Quant Cliff + Headless MCP & Hermes
    c6Badge: '06 · PRUNING, QUANTIZATION CLIFF & MCP / HERMES',
    c6Title: 'Honest 4B/9B Quantization Cliff + 15s Demo, Headless MCP & Hermes',
    c6Sub: '32→28 layer pruning + 248K→131K vocab slimming · Cross-platform stdio MCP · 49/49 pure-Python Hermes plugin',
    c6RightTag: 'DOCS/BENCHMARKS.MD',
    c6LeftHead: 'VERIFIED 4B-FUSED QUANTIZATION CLIFF (N=64 CU EXACT)',
    c6PruneTag: '32→28 Layers · 248K→131K Vocab',
    c6Bars: [
      { label: '4B-Fused IQ2_S (1.65 GB)', sub: '2-bit CU cliff · FAIL', pct: 54.17, col: ROSE },
      { label: '4B-Fused IQ2_M (1.73 GB)', sub: 'Below 85% gate · FAIL', pct: 75.0, col: AMBER },
      { label: '4B-Fused IQ3_XS (2.00 GB)', sub: '+45.83 pp CU for +0.35 GB · PASS', pct: 100.0, col: EMERALD },
    ],
    c6CalloutK: 'VERIFIED PARETO KNEE · +0.35 GB → +45.83 pp CU',
    c6CalloutL1: '9B-Fused (localOnly): IQ2_M 83.33% → IQ3_XS (3.89 GB): 95.83% CU / 98.44%',
    c6CalloutL2: 'Standalone LoRA CU Lift (N=80): 46.25% Base → 100.0% (+53.75 pp)',
    c6Foot: '* Internal N=64/80 synthetic structured-output gate (not OSWorld); L4 GPU latency — docs/benchmarks.md',
    c6TermTitle: '15s Zero-GPU Playground + Cross-Platform Headless MCP',
    c6Out1A: '✓ 7 strict-CSP studios live on http://127.0.0.1:47610/',
    c6Out1B: '  macOS / Linux / Windows · 0 Electron · 0 GPU required',
    c6Out2A: '✓ Headless MCP stdio ready · 6 sandboxed workspace tools',
    c6Out2B: '  [SECURITY] realpath containment · read-only / dry-run default',
    c6EcoTitle: 'NATIVE MULTI-AGENT CONSTELLATION',
    c6HubName: 'ZhiDian',
    c6HubSub: 'v1.2 CORE',
    c6HubAddr: '127.0.0.1 MCP',
    c6Nodes: [
      { name: 'Hermes Agent', sub: 'Pure Python · 0 Deps · 49/49 Pass', y: 76, col: VIOLET },
      { name: 'Claude Code', sub: 'stdio / Local HTTP MCP Bridge', y: 176, col: EMERALD },
      { name: 'Cursor / VS Code', sub: '1-Click Client Config Preset', y: 276, col: C.cyan },
      { name: '7 Local Studios', sub: '15s Zero-GPU Browser Playground', y: 376, col: BLUE },
    ],

    // Ch 07: Verified v1.2 Finale
    c7Eyebrow: 'ALL 8 AUDIT FIXES VERIFIED ON WINDOWS 11 · APACHE-2.0',
    c7Title: 'ZhiDian v1.2',
    c7Sub: 'Real Win11 WPF UIA · 63ms Esc Kill · Local Qwen3.5-4B 1-Step Zero-Dup Verified',
    c7Stats: [
      { v: 573, s: ' PASS', l: 'Win11 Unit Tests (0 Fail · 8 Audit Fixes)', c: EMERALD },
      { v: 194, s: ' E2E', l: 'Dual-Track Opaque E2E (148+46 · CSP)', c: C.cyan },
      { v: 49, s: '/49', l: 'Hermes Plugin (0 Deps · v0.23.4)', c: VIOLET },
      { v: 0, s: ' B', l: 'Cloud Telemetry Egress', c: EMERALD },
    ],
    c7Recap: [
      '.layer-switch & NL Control',
      'Zero-Dup CU & 63ms Esc Kill',
      'Exact % Excel KPI (+44.9%)',
      'Scanned & >120p PDF Guards',
      'Opt-In Archive & Cross-Root Undo',
      'Alpha-Safe Cutout + 4× Upscale',
      'Win11 Qwen3.5-4B Live Verified',
    ],
    c7Cta: 'npm ci --ignore-scripts && npm run demo',
  },

  zh: {
    assetDir: 'v1-live-zh',
    brandTag: '指点 ZHIDIAN v1.2 · APACHE-2.0 开源旗舰版',
    offlinePill: '100% 本地离线 · 127.0.0.1',
    chapters: [
      { id: '00', name: 'v1.2 总览' },
      { id: '01', name: '切图层 · 操控' },
      { id: '02', name: '框选智能整理' },
      { id: '03', name: '可选自动归档' },
      { id: '04', name: 'ONNX AI 修图' },
      { id: '05', name: '办公 & 6大Skills' },
      { id: '06', name: '瘦身量化 & MCP' },
      { id: '07', name: 'v1.2 实机验收' },
    ],

    // Ch 00: Opening Hook — Overview
    c0Eyebrow: '屏幕原生 · 全链路离线桌面智能工作台 · v1.2',
    c0Line1: '按 F8 切叠放图层，打字直连 AI 执行，',
    c0Line2: '七大本地工坊 · 8 项审计加固。',
    c0Sub: '零云端上传 · 63ms Esc 秒停 · 离线 Qwen3.5-4B/9B + 透明保留 ONNX 引擎',
    c0Pills: [
      { t: '叠放 .layer-switch & 自然语言操控', c: EMERALD },
      { t: '防重复执行 & 63ms Esc + 24px 急停', c: ROSE },
      { t: 'F8 4 模式智能整理 & 一键撤销', c: C.cyan },
      { t: '默认关闭 8 秒归档 · 跨目录撤销', c: AMBER },
      { t: 'ONNX 抠图+4×超分完整保留透明', c: VIOLET },
      { t: 'PPT · 百分比活公式 · 合同防漏检', c: BLUE },
    ],
    c0CardTitle: '空间桌面感知 · .LAYER-SWITCH 与双重急停',
    c0CardStatus: '● 云端外发 0 字节',
    c0FgWin: 'Layer #1 · 云溪计算器（前景遮挡）',
    c0BgWin: 'Layer #2 · 代码编辑器（被遮挡底层）',
    c0LassoTag: 'F8 切图层锁定底层',
    c0PhysMouse: '你的物理鼠标（绝不抢夺）',
    c0AiCursor: 'AI 副光标（落点预演）',
    c0KillBanner: '⚡ 63ms ESC 秒杀进程 + 24px 移鼠急停',
    c0FootTags: ['Qwen3.5-4B / 9B', '七大严格 CSP 工坊', '跨平台无头 MCP', 'Hermes 插件 49/49'],

    // Ch 01: Layer Recognition, Stacked Layer Switch & NL Computer Use (v1.2 Hardened)
    c1Badge: '01 · 叠放切图层 · 自然语言操控与 v1.2 安全加固',
    c1Title: '切换 100% 遮挡底层，打字直接执行，63ms Esc 秒停不重复',
    c1Sub: 'F8 .layer-switch 严格隔离目标窗口 UIA；v1.2 每轮重采控件并回传已执行历史，实机验证 1 步零重复',
    c1RightTag: 'v1.2 防重复 + 63ms 急停',
    c1DiagChrome: '叠放窗口图层切换 · .LAYER-SWITCH + 自然语言指令',
    c1DiagLock: '✓ 已切换底层 Layer #2 · UIA 隔离',
    c1CalcTitle: 'Layer #1 · 云溪计算器 (PID 1890)',
    c1CalcBadge: '前景遮挡已扣除',
    c1CodeTitle: 'Layer #2 · Code · package.json (PID 4210)',
    c1SaveBtn: '保存 (Ctrl+S)',
    c1SavedBtn: '✓ 已保存！',
    c1CodeUpdated: '"1.2.0"   // ✓ 1步零重复',
    c1CodePending: '"1.0.0"   // → 1.2.0',
    c1F8Tag: 'F8 切图层 + AI 指令操控',
    c1LayerStack: [
      { z: 'Layer #0', app: '指点悬浮层', tag: '执行前隐藏', c: C.dim, strike: true },
      { z: 'Layer #1', app: '云溪计算器 (PID 1890)', tag: '前景扣减', c: AMBER, strike: false },
      { z: 'Layer #2', app: 'Code 编辑器 (PID 4210)', tag: '✓ UIA 锁定', c: EMERALD, strike: false },
    ],
    c1LiveChrome: 'v1.2 真机操控 · 切图层 · 自然语言直达 · 63ms 急停 · 沉淀 Skill',
    c1KillTag: '⚡ 63ms ESC + 24px 急停',
    c1Callouts: [
      { k: '叠放切图层 + 自然语言', t: '.layer-switch 与 AI 指令锁', d: '一键切至 100% 遮挡底层，直接打字直连 #cuplan 编排', c: EMERALD },
      { k: 'v1.2 防重复执行', t: '每轮重采 UIA + 步骤历史', d: '刷新实时控件并传入 executedSteps，完成后自动 done', c: C.cyan },
      { k: 'v1.2 实时杀进程急停', t: '63ms Esc 急停 + 24px 移鼠', d: 'AbortSignal 立即终止原生执行器，高危动作强制确认', c: ROSE },
      { k: '技能热沉淀', t: '一键沉淀 SKILL.md 技能', d: '验证通过的多步桌面编排热保存为本地可复用技能包', c: VIOLET },
    ],

    // Ch 02: Smart File Organizer
    c2Badge: '02 · F8 框选智能整理 · 4 模式分类 + 一键撤销',
    c2Title: 'F8 蓝框一拖框选杂乱文件 → 4 模式预览树 → 防覆盖移动与一键撤销',
    c2Sub: '规则快路径 + 本地模型语义兜底，支持按分类 / 按项目 / 按日期 / 自定义整理，全事务日志一键回滚',
    c2RightTag: '零覆盖原子移动',
    c2DesktopChrome: '桌面 F8 蓝框框选 · 5 份杂乱文件实景',
    c2LassoLabel: 'F8 蓝框已选中 5 份真实路径',
    c2Unsorted: '桌面 / 待整理',
    c2ComNote: 'F8 → Shell COM 确认 5 份真实路径 · 零临时文件',
    c2LocalTag: '100% 本地离线 · 严格 CSP',
    c2Files: [
      { name: '采购合同_v2.docx', cat: '合同协议', col: BLUE, x: 42, y: 42 },
      { name: 'Q4财务报表.xlsx', cat: '财务表格', col: EMERALD, x: 300, y: 34 },
      { name: '发布说明.md', cat: '文档资料', col: C.cyan, x: 545, y: 48 },
      { name: '产品主图.png', cat: '图片素材', col: VIOLET, x: 145, y: 176 },
      { name: '研发预算.csv', cat: '财务表格', col: EMERALD, x: 435, y: 184 },
    ],
    c2TreeTitle: '干跑预览目录树（零破坏原子移动）',
    c2TreeSafe: '重名自动编号 (2) · 跨分区 EXDEV 校验 · 绝不覆盖',
    c2TreeFolders: [
      { dir: '合同协议/', files: '采购合同_v2.docx', col: BLUE },
      { dir: '财务表格/', files: 'Q4财务报表.xlsx, 研发预算.csv', col: EMERALD },
      { dir: '文档资料/', files: '发布说明.md', col: C.cyan },
      { dir: '图片素材/', files: '产品主图.png', col: VIOLET },
    ],
    c2UndoBtn: '↶ 持久化回滚账本 · 一键撤销还原',
    c2LiveChrome: 'v1.2 智能整理工坊实景 · 4 模式预览与一键撤销',
    c2ModesTitle: '四大智能分类模式（实时切换预览）',
    c2Modes: [
      { name: '按分类', desc: '合同 · 财务 · 文档 · 图片素材', col: EMERALD },
      { name: '按项目', desc: '跨格式文档按业务项目聚拢', col: C.cyan },
      { name: '按日期', desc: '按 YYYY-MM 时间轴自动归档', col: BLUE },
      { name: '自定义', desc: '逐项覆盖目录或自然语言规则', col: VIOLET },
    ],
    c2FootNote: '✓ 每次移动均持久化写入事务回滚清单，随时一键还原至精确原路径',

    // Ch 03: Opt-In Close-Triggered 8s Auto-Archive & Full-Ledger Memory Hub (v1.2 Hardened)
    c3Badge: '03 · 默认关闭按需开启 · 8 秒归档与全量记忆中枢',
    c3Title: '关开关即停倒计时 · 换目录仍可撤销 · 第 51+ 条旧记录照样出周报',
    c3Sub: '设置中默认关闭按需开启；v1.2 全面补齐关闭即中止、受信任多根目录撤销与全量台账周报 PPT 合成',
    c3RightTag: 'v1.2 三重归档加固',
    c3Step1Tag: '第 1 步 · 按需开启活动文档监测（默认关闭绝不偷移）',
    c3Step1File: '编辑中：Q4经营财务报表.xlsx',
    c3Step1Sub: 'EXCEL · COM 仅附着不拉起 · 关闭开关立即中止所有倒计时',
    c3Step1Pill: '按需开启监测',
    c3Step2Tag: '第 2 步 · 文档关闭锁释放 → 8 秒非打扰自动归档倒计时条',
    c3FileName: 'Q4经营财务报表.xlsx',
    c3ArchivePath: '→ ZhidianArchive / 财务表格 / 2026-11 /',
    c3RingWait: '编辑中',
    c3RingCount: '归档倒计时',
    c3RingDone: '已安全归档',
    c3LockMsg0: '正在监听系统文件句柄，绝不打扰正常编辑',
    c3LockMsg1: '🔓 锁已释放 · 随时关开关立即中止并二次校验',
    c3LockMsg2: '✓ 已归档入库 · 受信任 .roots.json 支持换根目录后撤销',
    c3BtnNow: '立即归档',
    c3BtnCat: '修改分类',
    c3BtnUndo: '撤回',
    c3Guards: [
      { t: 'v1.2 关闭即停倒计时', d: '关开关立即取消待归档任务并二次校验', c: AMBER },
      { t: 'v1.2 换目录照样撤销', d: '受信任 .roots.json 兼顾旧目录撤销与防伪造', c: C.cyan },
      { t: 'v1.2 全量历史出周报', d: '打破前 50 条截断，第 51+ 条记录可入周报 PPT', c: EMERALD },
    ],
    c3LiveChrome: 'v1.2 归档记忆中枢实景 · 全量全文检索与周报生成',
    c3NoCloud: '零云端同步',
    c3HubCards: [
      { k: '全量台账记忆索引', t: '第 51+ 条旧档照样秒搜', d: '按文件名或正文摘录关键词离线检索全部历史归档', c: VIOLET },
      { k: '一键周报合成', t: '一键生成「周报汇报 PPT」', d: '勾选任意历史搜索命中记录，自动生成周报 .pptx', c: EMERALD },
    ],

    // Ch 04: Local ONNX AI Image Studio (v1.2 Alpha-Preserving Pipeline)
    c4Badge: '04 · 本地 ONNX AI 修图工坊（v1.2 抠图+超分保透明）',
    c4Title: '离线抠图 → 4× 超分完整保留透明通道 → 换背景直插当前 PPT',
    c4Sub: 'SHA-256 锁定本地 ONNX + 四阶段 RGBA 管线；v1.2 同步双线性放大 Alpha 蒙版，抠图后再超分换底无瑕衔接',
    c4RightTag: 'v1.2 透明通道保留',
    c4StageChrome: '实时交互分屏滑块对比 · 真实本地 ONNX 输出效果',
    c4AfterTag: '处理后',
    c4BeforeTag: '原始输入图',
    c4LiveChrome: 'v1.2 AI 修图工坊实景 · 抠图→4×保透明→换背景→插 PPT',
    c4Acts: [
      {
        id: 'rmbg',
        name: 'RMBG-1.4 AI 抠图',
        size: '44 MB 量化 ONNX',
        before: 'ai_rmbg_before.png',
        after: 'ai_rmbg_after.png',
        checker: true,
        accent: ROSE,
        caption: '离线 RMBG-1.4 主体分割，输出干净透明底 PNG（原始图片零改动）',
      },
      {
        id: 'upscale',
        name: 'Real-ESRGAN 4×（保透明）',
        size: 'v1.2 Alpha 同步放大',
        before: 'ai_upscale_before.png',
        after: 'ai_upscale_after.png',
        checker: false,
        accent: C.cyan,
        caption: 'v1.2 修复超分覆盖透明度问题：同步放大 Alpha 蒙版，抠图后超分再换背景完美生效',
      },
      {
        id: 'inpaint',
        name: 'LaMa AI 去水印',
        size: '208 MB 掩码修复',
        before: 'ai_inpaint_before.png',
        after: 'ai_inpaint_after.png',
        checker: false,
        accent: EMERALD,
        caption: '严格限定仅替换掩码选区像素，未选区逐字节原样保留无涂抹',
      },
    ],
    c4PptBannerTitle: '抠图 + 4× 超分保透明 + 换底色 → 一键「插入当前 PPT」',
    c4PptBannerSub: 'DirectML / CPU 全离线 · Alpha 通道无损保留 · 零云端水印',

    // Ch 05: Flagship Office Trio + @1/@2 Cross-Check + 6 Built-In Skills (v1.2 Precision & Anti-Blind-Spot)
    c5Badge: '05 · 三大办公工坊（v1.2 百分比纠偏 & PDF 防漏检）+ 6 Skills',
    c5Title: 'PPT 原生图表 · Excel 百分比精准 KPI · 合同红线防扫描件漏检',
    c5Sub: '纯 Node 严格 CSP 引擎：v1.2 修复百分比缩小 100 倍误差，补齐无文本 PDF 拒判与超 120 页部分检查预警',
    c5RightTag: "严格 CSP：style-src 'self'",
    c5Beats: [
      {
        num: '第 1 / 3 幕',
        name: 'PPT 蓝图工坊',
        chrome: '工坊 01 · PPT 蓝图工坊 + 原生可编辑 OOXML 柱状图',
        still: 'still_ppt.png',
        accent: EMERALD,
        headline: 'F8 一框多文件 → 8 套主题 → 原生可编辑 OOXML 图表 .pptx',
        bullets: [
          '同步融合 Word 规划、Excel 数据与产品主图生成结构化大纲',
          '8 套视觉主题实时切换 + 9B 审美自检 + 逐页版式调整',
          '直接导出原生可编辑 PowerPoint OOXML 图表，拒绝死图',
        ],
        highlightK: '落盘实证',
        highlightV: '原生可编辑 OOXML 柱状图 .pptx · 零云端调用',
      },
      {
        num: '第 2 / 3 幕',
        name: '公式表格与 @1/@2 纠错',
        chrome: '工坊 03 · 活公式 <f>SUM + v1.2 精准百分比 + @1/@2 纠错',
        still: 'still_sheet.png',
        accent: C.cyan,
        headline: 'v1.2 百分比精准 KPI（44.90% → +44.9%）+ 撤销 + @1/@2 核对',
        bullets: [
          'v1.2 精确识别内置/自定义百分比样式，告别 KPI 缩小 100 倍误差',
          '支持变换撤销（Undo）、纯 SVG 图表与真活公式 <f>SUM Excel 导出',
          '@1 报表 294.8 万 vs @2 草稿 249.8 万：AI 副光标直指 -45.0 万误差！',
        ],
        highlightK: 'v1.2 精准统计',
        highlightV: '44.90% → +44.9% KPI · @1/@2 标出 -45.0万 · 可撤销',
      },
      {
        num: '第 3 / 3 幕',
        name: '合同红线防漏检 & 6 Skills',
        chrome: '工坊 04 · 合同红线比对 + v1.2 无文本 PDF & 超 120 页预警',
        still: 'still_redline.png',
        accent: ROSE,
        headline: '违约金 5%→15% 高危筛选 + v1.2 扫描件拒判 & 超 120 页提示',
        bullets: [
          '有界 LCS 自动分级高/中/低风险，导出零 XSS HTML/MD/PDF 与评审 PPT',
          'v1.2 两份不同无文本层扫描 PDF 拒判零差异，明确提示先做 OCR',
          'v1.2 超过 120 页在 UI、报告与 PPT 显式标注未检页码，绝不静默漏检',
        ],
        highlightK: 'v1.2 零静默漏检',
        highlightV: '扫描件 OCR 拦截 · 超 120 页部分检查提示 · 零 XSS',
      },
    ],
    c5SkillsTitle: '6 大内置 v1.2 热加载技能包（skills/<id>/SKILL.md）',
    c5Skills: [
      { id: 'office-docs', desc: 'PPT·%表格·防漏检', c: EMERALD },
      { id: 'image-studio', desc: '保透明 ONNX 修图', c: ROSE },
      { id: 'file-organizer', desc: '4 模式整理撤销', c: C.cyan },
      { id: 'auto-archiver', desc: '可选 8 秒归档', c: AMBER },
      { id: 'vision-grounding', desc: '叠放切图层锁定', c: BLUE },
      { id: 'process-interact', desc: '防重复·63ms急停', c: VIOLET },
    ],

    // Ch 06: Offline 4B/9B Pruning, Quant Cliff + Headless MCP & Hermes
    c6Badge: '06 · 模型瘦身量化断崖 + 跨平台 MCP & HERMES 生态',
    c6Title: '诚实 4B/9B 量化断崖实测 + 15 秒免显卡试玩与无头 MCP',
    c6Sub: '32→28 层剪枝与 248K→131K 词表瘦身 · 跨平台无头 stdio MCP · 49/49 纯 Python Hermes 插件',
    c6RightTag: '实测文档 · DOCS/BENCHMARKS.MD',
    c6LeftHead: '4B 融合版量化断崖实测（N=64 操控精准度）',
    c6PruneTag: '32→28 层剪枝 · 248K→131K 词表',
    c6Bars: [
      { label: '4B 融合版 IQ2_S (1.65 GB)', sub: '2-bit 操控断崖 · 未通过', pct: 54.17, col: ROSE },
      { label: '4B 融合版 IQ2_M (1.73 GB)', sub: '低于 85% 门禁 · 未通过', pct: 75.0, col: AMBER },
      { label: '4B 融合版 IQ3_XS (2.00 GB)', sub: '仅多 0.35 GB 满血恢复 · 通过', pct: 100.0, col: EMERALD },
    ],
    c6CalloutK: '黄金拐点实测 · +0.35 GB 显存 → CU 暴涨 +45.83 pp',
    c6CalloutL1: '9B 融合版 (localOnly)：IQ2_M 83.33% → IQ3_XS (3.89 GB) 95.83% CU / 98.44%',
    c6CalloutL2: '独立 LoRA 操控提升（N=80）：基座 46.25% → 100.0%（+53.75 pp）',
    c6Foot: '* 内部 N=64/80 合成结构化门禁实测（非 OSWorld）；L4 GPU 延迟，详见 docs/benchmarks.md',
    c6TermTitle: '15 秒免显卡浏览器试玩 + 跨平台无头 MCP 服务',
    c6Out1A: '✓ 七大严格 CSP 工坊已就绪：http://127.0.0.1:47610/',
    c6Out1B: '  支持 macOS / Linux / Windows · 免 Electron · 免显卡',
    c6Out2A: '✓ 无头 MCP stdio 服务已就绪 · 6 项工作区沙盒工具',
    c6Out2B: '  [安全边界] 真实路径隔离校验 · 默认只读干跑预演',
    c6EcoTitle: '原生多智能体生态互联',
    c6HubName: '指点',
    c6HubSub: 'v1.2 核心引擎',
    c6HubAddr: '127.0.0.1 MCP',
    c6Nodes: [
      { name: 'Hermes Agent', sub: '纯 Python · 零依赖 · 49/49 全绿', y: 76, col: VIOLET },
      { name: 'Claude Code', sub: 'stdio / 本地 HTTP 桥接', y: 176, col: EMERALD },
      { name: 'Cursor / VS Code', sub: '设置页一键生成客户端配置', y: 276, col: C.cyan },
      { name: '七大离线工坊', sub: '15 秒免显卡浏览器即开即玩', y: 376, col: BLUE },
    ],

    // Ch 07: Verified v1.2 Finale
    c7Eyebrow: '8 项审计缺陷全修复 · WIN11 实机验收 · APACHE-2.0',
    c7Title: '指点 ZhiDian v1.2',
    c7Sub: 'Win11 真机 WPF UIA · 63ms Esc 急停 · 本地 Qwen3.5-4B 1 步零重复实证',
    c7Stats: [
      { v: 573, s: ' 全绿', l: 'Win11 单元测试（0 失败 · 含 8 项回归）', c: EMERALD },
      { v: 194, s: ' E2E', l: '双轨 4 层黑盒 E2E（148+46 · 严格 CSP）', c: C.cyan },
      { v: 49, s: '/49', l: 'Hermes 插件单测（零依赖 v0.23.4）', c: VIOLET },
      { v: 0, s: ' 字节', l: '云端遥测外发流量', c: EMERALD },
    ],
    c7Recap: [
      '叠放切图层 & 自然语言操控',
      '防重复执行 & 63ms Esc 急停',
      'Excel 百分比精准 KPI (+44.9%)',
      '扫描件 & 超 120 页 PDF 预警',
      '可选归档 · 跨目录撤销 · 全量周报',
      '抠图+4×超分完整保留透明',
      'Win11 Qwen3.5-4B 实机通过',
    ],
    c7Cta: 'npm ci --ignore-scripts && npm run demo',
  },
};

// ===========================================================================
// Shared Keynote × Linear Dark-Glass Primitives
// ===========================================================================
const PointerEmblem = ({ size = 72, spinRing = false }) => {
  const frame = useCurrentFrame();
  const rot = frame * 1.4;
  return (
    <div style={{ position: 'relative', width: size, height: size, display: 'grid', placeItems: 'center' }}>
      {spinRing && (
        <div
          style={{
            position: 'absolute',
            inset: -size * 0.24,
            borderRadius: '50%',
            background: `conic-gradient(from ${rot}deg, ${EMERALD}00 0deg, ${EMERALD}bb 75deg, ${C.cyan}dd 160deg, ${VIOLET}bb 245deg, ${EMERALD}00 360deg)`,
            filter: 'blur(12px)',
            opacity: 0.72,
          }}
        />
      )}
      <svg width={size} height={size} viewBox="0 0 72 72" style={{ position: 'relative', filter: 'drop-shadow(0 0 26px rgba(52,245,197,0.65))' }}>
        <defs>
          <linearGradient id="zdV1Emblem" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={EMERALD} />
            <stop offset="52%" stopColor={C.cyan} />
            <stop offset="100%" stopColor={VIOLET} />
          </linearGradient>
        </defs>
        <rect x="4" y="4" width="64" height="64" rx="18" fill="rgba(8,14,26,0.96)" stroke="url(#zdV1Emblem)" strokeWidth="2.8" />
        <path d="M21 17 L55 31.5 L39.2 38.2 L32.5 54 Z" fill="url(#zdV1Emblem)" stroke="#04070F" strokeWidth="1.8" strokeLinejoin="round" />
        <circle cx="51" cy="51" r="5.5" fill={EMERALD} />
      </svg>
    </div>
  );
};

/** Diagonal specular glass light sheen gliding across hero surfaces (Apple/Linear style). */
const SpecularSheen = ({ delay = 0, period = 110, opacity = 0.22 }) => {
  const frame = useCurrentFrame();
  const phase = ((frame - delay + period * 10) % period) / period;
  const x = interpolate(phase, [0, 0.55, 1], [-140, 220, 220], clamp);
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        overflow: 'hidden',
        borderRadius: 'inherit',
        zIndex: 8,
      }}
    >
      <div
        style={{
          position: 'absolute',
          top: '-30%',
          bottom: '-30%',
          left: `${x}%`,
          width: '44%',
          transform: 'skewX(-24deg)',
          background: `linear-gradient(90deg, transparent, rgba(255,255,255,${opacity}), transparent)`,
        }}
      />
    </div>
  );
};

/** 3D Mechanical F8 Keycap Press + Expanding Neon Shockwave. */
const F8KeycapStrike = ({ pressFrame = 16, label = 'F8' }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame: Math.max(0, frame - 4), fps, config: { damping: 16, stiffness: 170 } });
  const down = interpolate(frame, [pressFrame, pressFrame + 5, pressFrame + 14], [0, 1, 0], clamp);
  const ringScale = interpolate(frame, [pressFrame + 3, pressFrame + 38], [0.4, 3.2], { ...clamp, easing: easeOut });
  const ringOp = interpolate(frame, [pressFrame + 3, pressFrame + 10, pressFrame + 38], [0, 0.9, 0], clamp);
  return (
    <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', opacity: enter }}>
      <div
        style={{
          position: 'absolute',
          width: 70,
          height: 54,
          borderRadius: 16,
          border: `3px solid ${EMERALD}`,
          boxShadow: `0 0 28px ${EMERALD}`,
          transform: `scale(${ringScale})`,
          opacity: ringOp,
          pointerEvents: 'none',
        }}
      />
      <div
        style={{
          padding: '7px 18px',
          borderRadius: 12,
          background: down > 0.35
            ? `linear-gradient(180deg, ${EMERALD}, #10B981)`
            : 'linear-gradient(180deg, #1E293B 0%, #0F172A 100%)',
          border: `2px solid ${down > 0.35 ? '#FFF' : EMERALD}`,
          boxShadow: down > 0.35
            ? `0 2px 0 #065F46, 0 0 32px ${EMERALD}`
            : `0 6px 0 #064E3B, 0 12px 28px rgba(0,0,0,0.6), 0 0 18px ${EMERALD}44`,
          transform: `translateY(${down * 5}px) scale(${1 - down * 0.04})`,
          fontFamily: FONT_MONO,
          fontSize: 19,
          fontWeight: 900,
          color: down > 0.35 ? '#03120E' : EMERALD,
          letterSpacing: '0.06em',
        }}
      >
        {label}
      </div>
    </div>
  );
};

const AMBIENT_PARTICLES = Array.from({ length: 18 }, (_, i) => ({
  x: (i * 137.5) % 100,
  y: (i * 61.8 + 11) % 100,
  r: 2 + (i % 3) * 1.5,
  sp: 0.25 + (i % 4) * 0.14,
  ph: i * 0.9,
}));

const CinematicBackdrop = ({ accentA = EMERALD, accentB = C.cyan, accentC = VIOLET }) => {
  const frame = useCurrentFrame();
  const dx = Math.sin(frame * 0.03) * 68;
  const dy = Math.cos(frame * 0.024) * 48;
  const rotBeam = frame * 0.45;
  const gridShift = (frame * 1.1) % 64;
  return (
    <AbsoluteFill style={{ backgroundColor: '#03060E', overflow: 'hidden' }}>
      {/* Volumetric Aurora Glows */}
      <AbsoluteFill
        style={{
          backgroundImage: `
            radial-gradient(1080px 680px at ${16 + dx * 0.16}% ${14 + dy * 0.14}%, ${accentA}2b, transparent 62%),
            radial-gradient(1020px 660px at ${86 - dx * 0.15}% ${84 - dy * 0.14}%, ${accentB}26, transparent 62%),
            radial-gradient(760px 520px at 50% ${48 + dy * 0.12}%, ${accentC}1a, transparent 64%)
          `,
        }}
      />
      {/* Rotating Volumetric Conic Light Beam */}
      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: '48%',
          width: 2400,
          height: 2400,
          marginLeft: -1200,
          marginTop: -1200,
          background: `conic-gradient(from ${rotBeam}deg, transparent 0deg, ${accentA}12 24deg, transparent 58deg, ${accentB}10 180deg, transparent 225deg, ${accentC}12 310deg, transparent 360deg)`,
          pointerEvents: 'none',
        }}
      />
      {/* 3D Perspective Cyber-Spatial Horizon Grid */}
      <div
        style={{
          position: 'absolute',
          left: '-15%',
          right: '-15%',
          bottom: '-18%',
          height: '58%',
          transform: 'perspective(820px) rotateX(64deg)',
          backgroundImage: `
            linear-gradient(to right, ${accentB}22 1px, transparent 1px),
            linear-gradient(to bottom, ${accentA}24 1px, transparent 1px)
          `,
          backgroundSize: '64px 64px',
          backgroundPosition: `0px ${gridShift}px`,
          maskImage: 'linear-gradient(to top, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.2) 55%, transparent 100%)',
          WebkitMaskImage: 'linear-gradient(to top, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.2) 55%, transparent 100%)',
          pointerEvents: 'none',
        }}
      />
      {/* Floating Ambient Light Particles */}
      {AMBIENT_PARTICLES.map((pt, idx) => {
        const py = (pt.y - frame * pt.sp * 0.12 + 100) % 100;
        const px = pt.x + Math.sin(frame * 0.03 + pt.ph) * 1.4;
        const op = 0.22 + 0.36 * (0.5 + 0.5 * Math.sin(frame * 0.06 + pt.ph));
        const col = idx % 3 === 0 ? accentA : idx % 3 === 1 ? accentB : accentC;
        return (
          <div
            key={idx}
            style={{
              position: 'absolute',
              left: `${px}%`,
              top: `${py}%`,
              width: pt.r * 2,
              height: pt.r * 2,
              borderRadius: '50%',
              background: col,
              boxShadow: `0 0 ${pt.r * 5}px ${col}`,
              opacity: op,
              pointerEvents: 'none',
            }}
          />
        );
      })}
      {/* Subtle Cinema Vignette */}
      <AbsoluteFill
        style={{
          background: 'radial-gradient(ellipse at center, transparent 56%, rgba(2,4,10,0.72) 100%)',
          pointerEvents: 'none',
        }}
      />
    </AbsoluteFill>
  );
};

const ChapterShell = ({ accentA, accentB, accentC = VIOLET, children }) => (
  <AbsoluteFill style={{ fontFamily: FONT_SANS, color: C.text }}>
    <CinematicBackdrop accentA={accentA} accentB={accentB} accentC={accentC} />
    <AbsoluteFill
      style={{
        padding: '24px 48px 58px',
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
      }}
    >
      {children}
    </AbsoluteFill>
  </AbsoluteFill>
);

const ChapterHeader = ({ badge, title, sub, accent = EMERALD, rightTag }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame, fps, config: { damping: 18, stiffness: 150, mass: 0.8 } });
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        flexShrink: 0,
        opacity: p,
        transform: `translate3d(0, ${interpolate(p, [0, 1], [-14, 0], clamp)}px, 0)`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 10,
            padding: '5px 14px',
            borderRadius: 999,
            background: `${accent}1e`,
            border: `1.5px solid ${accent}bb`,
            color: accent,
            fontFamily: FONT_MONO,
            fontSize: 13.5,
            fontWeight: 800,
            letterSpacing: '0.06em',
          }}
        >
          <span style={{ width: 8, height: 8, borderRadius: 999, background: accent, boxShadow: `0 0 12px ${accent}` }} />
          {badge}
        </div>
        {rightTag ? (
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 13,
              fontWeight: 700,
              color: C.soft,
              padding: '5px 13px',
              borderRadius: 999,
              background: 'rgba(13,20,36,0.86)',
              border: '1px solid rgba(148,163,184,0.28)',
              whiteSpace: 'nowrap',
            }}
          >
            {rightTag}
          </div>
        ) : null}
      </div>
      <div style={{ fontSize: 34, fontWeight: 900, letterSpacing: '-0.024em', lineHeight: 1.13, color: '#F8FAFC' }}>
        {title}
      </div>
      {sub ? <div style={{ fontSize: 16.5, color: C.soft, fontWeight: 500, lineHeight: 1.3 }}>{sub}</div> : null}
    </div>
  );
};

// ===========================================================================
// CH 00 (0–7s, 222f): Opening Hook — ZhiDian v1.0 Overview
// ===========================================================================
const Chapter00Overview = ({ t, isZh }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const p0 = spring({ frame, fps, config: { damping: 18, stiffness: 140 } });
  const p1 = spring({ frame: Math.max(0, frame - 8), fps, config: { damping: 17, stiffness: 145 } });
  const p2 = spring({ frame: Math.max(0, frame - 18), fps, config: { damping: 17, stiffness: 145 } });
  const p3 = spring({ frame: Math.max(0, frame - 30), fps, config: { damping: 18, stiffness: 135 } });

  const lassoProg = interpolate(frame, [26, 76], [0, 1], { ...clamp, easing: easeOut });
  const aiProg = interpolate(frame, [62, 118], [0, 1], { ...clamp, easing: easeOut });
  const aiX = interpolate(aiProg, [0, 0.55, 1], [590, 448, 520], clamp);
  const aiY = interpolate(aiProg, [0, 0.55, 1], [68, 210, 146], clamp);
  const pingScale = interpolate(frame, [112, 142], [0.4, 2.6], clamp);
  const pingOp = interpolate(frame, [112, 122, 144], [0, 0.95, 0], clamp);
  const killSpring = spring({ frame: Math.max(0, frame - 134), fps, config: { damping: 14, stiffness: 180 } });
  const orbitY = -7 + Math.sin(frame * 0.035) * 4.5;
  const orbitX = 3 + Math.cos(frame * 0.028) * 2.2;
  const layerSep = interpolate(frame, [28, 72], [0, 1], { ...clamp, easing: easeOut });
  const nlText = isZh ? '把版本号改成 1.2.0 并保存' : 'change version to 1.2.0 & save';
  const nlChars = Math.floor(interpolate(frame, [52, 108], [0, nlText.length], clamp));
  const titleBlur = interpolate(p1, [0, 1], [10, 0], clamp);

  return (
    <ChapterShell accentA={EMERALD} accentB={C.cyan} accentC={VIOLET}>
      {/* Top Brand Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', opacity: p0, flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <PointerEmblem size={58} spinRing />
          <div>
            <div style={{ fontFamily: FONT_MONO, fontSize: 14.5, fontWeight: 800, color: EMERALD, letterSpacing: '0.09em' }}>
              {t.c0Eyebrow}
            </div>
            <div style={{ fontFamily: FONT_MONO, fontSize: 13.5, color: C.muted, marginTop: 3 }}>{t.brandTag}</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <F8KeycapStrike pressFrame={18} label="F8" />
          <div style={{ padding: '8px 18px', borderRadius: 999, background: 'rgba(52,245,197,0.14)', border: '1.5px solid rgba(52,245,197,0.6)', color: EMERALD, fontFamily: FONT_MONO, fontSize: 14.5, fontWeight: 800, boxShadow: `0 0 22px ${EMERALD}2a` }}>
            {t.offlinePill}
          </div>
        </div>
      </div>

      {/* Main Split Hero */}
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 40, minHeight: 0 }}>
        <div style={{ flex: 1.06, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 22 }}>
          <div>
            <div style={{ overflow: 'hidden' }}>
              <div style={{ fontSize: isZh ? 60 : 54, fontWeight: 900, lineHeight: 1.12, letterSpacing: '-0.03em', color: '#F8FAFC', opacity: p1, filter: `blur(${titleBlur}px)`, transform: `translate3d(0, ${interpolate(p1, [0, 1], [54, 0], clamp)}px, 0)` }}>
                {t.c0Line1}
              </div>
            </div>
            <div style={{ overflow: 'hidden', marginTop: 8 }}>
              <div style={{ fontSize: isZh ? 60 : 54, fontWeight: 900, lineHeight: 1.12, letterSpacing: '-0.03em', background: `linear-gradient(92deg, ${EMERALD} 0%, ${C.cyan} 52%, ${VIOLET} 100%)`, WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', opacity: p2, filter: `blur(${interpolate(p2, [0, 1], [8, 0], clamp)}px)`, transform: `translate3d(0, ${interpolate(p2, [0, 1], [54, 0], clamp)}px, 0)` }}>
                {t.c0Line2}
              </div>
            </div>
          </div>

          <div style={{ fontSize: 20, color: C.soft, fontWeight: 500, lineHeight: 1.45, opacity: p3 }}>
            {t.c0Sub}
          </div>

          {/* 6 Core Product Pillars Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 12, marginTop: 4 }}>
            {t.c0Pills.map((pill, idx) => {
              const sp = spring({ frame: Math.max(0, frame - 36 - idx * 6), fps, config: { damping: 16, stiffness: 155 } });
              return (
                <div
                  key={idx}
                  style={{
                    position: 'relative',
                    overflow: 'hidden',
                    padding: '12px 16px',
                    borderRadius: 14,
                    background: `linear-gradient(135deg, ${pill.c}22, rgba(10,16,30,0.92))`,
                    border: `1.5px solid ${pill.c}88`,
                    boxShadow: `0 8px 24px rgba(0,0,0,0.42), 0 0 18px ${pill.c}1c`,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 11,
                    fontSize: 16.5,
                    fontWeight: 700,
                    color: '#F8FAFC',
                    opacity: sp,
                    transform: `translateY(${interpolate(sp, [0, 1], [18, 0], clamp)}px)`,
                  }}
                >
                  <span style={{ width: 9, height: 9, borderRadius: 999, background: pill.c, boxShadow: `0 0 12px ${pill.c}`, flexShrink: 0 }} />
                  <span>{pill.t}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Orbiting 3D Spatial Desktop Card with Live NL Command + Trail */}
        <div
          style={{
            width: 676,
            height: 504,
            position: 'relative',
            flexShrink: 0,
            transform: `perspective(1200px) rotateY(${orbitY}deg) rotateX(${orbitX}deg) scale(${interpolate(p3, [0, 1], [0.9, 1], clamp)})`,
            opacity: p3,
          }}
        >
          <div
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: 26,
              background: 'linear-gradient(160deg, rgba(14,22,40,0.97), rgba(5,9,18,0.99))',
              border: `2px solid ${frame >= 134 ? ROSE : 'rgba(56,189,248,0.62)'}`,
              boxShadow: frame >= 134
                ? `0 34px 90px rgba(0,0,0,0.78), 0 0 48px ${ROSE}55`
                : `0 34px 90px rgba(0,0,0,0.74), 0 0 44px rgba(52,245,197,0.22)`,
              overflow: 'hidden',
            }}
          >
            <SpecularSheen delay={16} period={120} opacity={0.18} />
            {/* Card Chrome */}
            <div style={{ padding: '14px 20px', background: '#0B1222', borderBottom: '1px solid rgba(148,163,184,0.18)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontFamily: FONT_MONO, fontSize: 13, color: C.cyan, fontWeight: 800 }}>{t.c0CardTitle}</span>
              <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, color: EMERALD, fontWeight: 800 }}>{t.c0CardStatus}</span>
            </div>

            {/* Desktop Stage Inside Card */}
            <div style={{ position: 'relative', height: 454, padding: 20 }}>
              {/* Background Occluded Window Layer #2 (lifts forward on F8 lock!) */}
              <div
                style={{
                  position: 'absolute',
                  left: 210 + layerSep * 10,
                  top: 24 - layerSep * 6,
                  width: 432,
                  height: 262,
                  borderRadius: 16,
                  background: '#0A1324',
                  border: `2px solid ${EMERALD}`,
                  boxShadow: `0 20px 48px rgba(0,0,0,0.65), 0 0 32px ${EMERALD}30`,
                  overflow: 'hidden',
                }}
              >
                <div style={{ padding: '9px 14px', background: '#111D35', borderBottom: '1px solid rgba(148,163,184,0.16)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontFamily: FONT_MONO, fontSize: 12, fontWeight: 800, color: EMERALD }}>{t.c0BgWin}</span>
                  <span style={{ padding: '3px 9px', borderRadius: 6, background: `${EMERALD}28`, color: EMERALD, fontFamily: FONT_MONO, fontSize: 11, fontWeight: 800 }}>Ctrl+S</span>
                </div>
                <div style={{ padding: '14px 16px', fontFamily: FONT_MONO, fontSize: 13.5, lineHeight: 1.75, color: C.soft }}>
                  <div><span style={{ color: C.dim }}>01</span>  {'{'}</div>
                  <div><span style={{ color: C.dim }}>02</span>    <span style={{ color: C.cyan }}>"name"</span>: <span style={{ color: EMERALD }}>"zhidian-core"</span>,</div>
                  <div><span style={{ color: C.dim }}>03</span>    <span style={{ color: C.cyan }}>"version"</span>: <span style={{ color: AMBER }}>"1.2.0"</span>,</div>
                  <div><span style={{ color: C.dim }}>04</span>    <span style={{ color: C.cyan }}>"offline"</span>: <span style={{ color: EMERALD }}>true</span></div>
                  <div><span style={{ color: C.dim }}>05</span>  {'}'}</div>
                </div>
              </div>

              {/* Foreground Occluding Window Layer #1 (peels into holographic ghost on F8!) */}
              <div
                style={{
                  position: 'absolute',
                  left: 24 - layerSep * 10,
                  top: 84 + layerSep * 10,
                  width: 236,
                  height: 204,
                  borderRadius: 16,
                  background: 'rgba(20,28,48,0.94)',
                  border: `1.5px solid ${AMBER}88`,
                  boxShadow: '0 22px 48px rgba(0,0,0,0.68)',
                  opacity: interpolate(layerSep, [0, 1], [0.98, 0.45], clamp),
                  transform: `scale(${interpolate(layerSep, [0, 1], [1, 0.94], clamp)})`,
                  overflow: 'hidden',
                }}
              >
                <div style={{ padding: '8px 12px', background: 'rgba(245,158,11,0.16)', borderBottom: `1px solid ${AMBER}44`, fontFamily: FONT_MONO, fontSize: 11, fontWeight: 800, color: AMBER }}>
                  {t.c0FgWin}
                </div>
                <div style={{ padding: '12px 14px' }}>
                  <div style={{ padding: '8px 12px', borderRadius: 8, background: '#070C17', textAlign: 'right', fontFamily: FONT_MONO, fontSize: 22, fontWeight: 800, color: '#F8FAFC' }}>
                    294.80
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginTop: 10 }}>
                    {['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '-'].map((k) => (
                      <div key={k} style={{ height: 24, borderRadius: 6, background: 'rgba(148,163,184,0.14)', display: 'grid', placeItems: 'center', fontFamily: FONT_MONO, fontSize: 12, color: C.soft }}>
                        {k}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Floating Purple AI Natural-Language Command Bar (Spotlight Dock) */}
              {frame >= 46 && (
                <div
                  style={{
                    position: 'absolute',
                    left: 24,
                    right: 24,
                    bottom: 16,
                    padding: '9px 14px',
                    borderRadius: 12,
                    background: 'rgba(18,12,42,0.96)',
                    border: `1.5px solid ${VIOLET}`,
                    boxShadow: `0 12px 30px rgba(0,0,0,0.65), 0 0 24px ${VIOLET}44`,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    zIndex: 6,
                  }}
                >
                  <span style={{ padding: '2px 8px', borderRadius: 6, background: `${VIOLET}33`, color: '#E9D5FF', fontFamily: FONT_MONO, fontSize: 11, fontWeight: 900, whiteSpace: 'nowrap' }}>
                    ● AI
                  </span>
                  <span style={{ fontFamily: FONT_MONO, fontSize: 13.5, fontWeight: 800, color: '#F8FAFC', whiteSpace: 'nowrap', overflow: 'hidden' }}>
                    {nlText.slice(0, nlChars)}
                    <span style={{ color: EMERALD }}>▌</span>
                  </span>
                </div>
              )}

              {/* Glowing F8 Penetration Box slicing through Layer #1 to Layer #2 */}
              <div
                style={{
                  position: 'absolute',
                  left: 196,
                  top: 16,
                  width: interpolate(lassoProg, [0, 1], [60, 456], clamp),
                  height: interpolate(lassoProg, [0, 1], [40, 294], clamp),
                  borderRadius: 18,
                  border: `2.5px dashed ${EMERALD}`,
                  background: 'rgba(52,245,197,0.06)',
                  boxShadow: `0 0 28px ${EMERALD}33`,
                  opacity: lassoProg,
                }}
              >
                <div style={{ position: 'absolute', right: 12, bottom: -14, padding: '3px 10px', borderRadius: 8, background: '#06151C', border: `1.5px solid ${EMERALD}`, fontFamily: FONT_MONO, fontSize: 11.5, fontWeight: 800, color: EMERALD }}>
                  {t.c0LassoTag}
                </div>
              </div>

              {/* Physical Mouse Safe Zone (cleanly above Spotlight NL Dock) */}
              <div style={{ position: 'absolute', left: 24, bottom: 70, display: 'flex', alignItems: 'center', gap: 10 }}>
                <svg width="24" height="24" viewBox="0 0 28 28">
                  <path d="M5 3 L23 13 L14.5 15.8 L11.5 24 Z" fill="#F8FAFC" stroke="#04070F" strokeWidth="1.6" />
                </svg>
                <span style={{ fontSize: 13.5, fontFamily: FONT_MONO, color: C.soft, background: 'rgba(15,23,42,0.94)', padding: '5px 12px', borderRadius: 8, border: '1px solid rgba(248,250,252,0.24)' }}>
                  {t.c0PhysMouse}
                </span>
              </div>

              {/* Kill-Switch Shield Banner */}
              <div
                style={{
                  position: 'absolute',
                  left: 22,
                  right: 22,
                  bottom: 16,
                  padding: '10px 16px',
                  borderRadius: 12,
                  background: 'rgba(251,113,133,0.22)',
                  border: `1.5px solid ${ROSE}`,
                  color: '#FFE4E6',
                  fontFamily: FONT_MONO,
                  fontSize: 14,
                  fontWeight: 800,
                  textAlign: 'center',
                  opacity: killSpring,
                  transform: `translateY(${interpolate(killSpring, [0, 1], [16, 0], clamp)}px)`,
                }}
              >
                {t.c0KillBanner}
              </div>
            </div>
          </div>

          {/* Purple AI Secondary Cursor */}
          <div style={{ position: 'absolute', left: aiX, top: aiY, pointerEvents: 'none', opacity: interpolate(frame, [58, 70], [0, 1], clamp) }}>
            <div style={{ position: 'absolute', left: -24, top: -24, width: 52, height: 52, borderRadius: 999, border: `3px solid ${EMERALD}`, opacity: pingOp, transform: `scale(${pingScale})` }} />
            <svg width="32" height="32" viewBox="0 0 32 32" style={{ filter: `drop-shadow(0 0 14px ${VIOLET})` }}>
              <path d="M5 3 L27 14.5 L16.5 18 L12.5 28 Z" fill={VIOLET} stroke="#04070F" strokeWidth="1.6" />
            </svg>
            <div style={{ position: 'absolute', right: -10, top: 34, padding: '4px 11px', borderRadius: 8, background: 'rgba(19,15,44,0.96)', border: `1.5px solid ${VIOLET}`, color: '#F5F3FF', fontFamily: FONT_MONO, fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>
              {t.c0AiCursor}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Tech Strip */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', opacity: p3, flexShrink: 0 }}>
        <div style={{ display: 'flex', gap: 12 }}>
          {t.c0FootTags.map((tag) => (
            <span key={tag} style={{ padding: '7px 14px', borderRadius: 10, background: 'rgba(13,20,36,0.88)', border: '1px solid rgba(148,163,184,0.24)', fontFamily: FONT_MONO, fontSize: 14, color: C.soft }}>
              {tag}
            </span>
          ))}
        </div>
        <span style={{ fontFamily: FONT_MONO, fontSize: 15, color: C.cyan, fontWeight: 700 }}>
          github.com/misakamikotoghr-5205/ZhiDian-Open
        </span>
      </div>
    </ChapterShell>
  );
};

// ===========================================================================
// CH 01 (7–17s, 312f): Layer Recognition & Occluded Computer Use
// ===========================================================================
const Chapter01LayersCU = ({ t }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 18, stiffness: 135 } });

  // Animation timeline inside 312f:
  // 15..75: F8 Z-Order penetration box sweeps onto Layer #2
  // 80..150: Purple AI cursor glides over Layer #1 straight to Save (Ctrl+S) on Layer #2
  // 150+: package.json bumps 0.9.9 -> 1.0.0 & Save flips green!
  const boxProg = interpolate(frame, [14, 72], [0, 1], { ...clamp, easing: easeOut });
  const scanY = interpolate(frame % 90, [0, 90], [10, 90], clamp);
  const aiProg = interpolate(frame, [76, 152], [0, 1], { ...clamp, easing: easeOut });
  const aiX = interpolate(aiProg, [0, 0.45, 1], [120, 390, 720], clamp);
  const aiY = interpolate(aiProg, [0, 0.45, 1], [295, 175, 58], clamp);
  const bumped = frame >= 152;
  const savedPingScale = interpolate(frame, [152, 186], [0.4, 2.5], clamp);
  const savedPingOp = interpolate(frame, [152, 162, 188], [0, 0.95, 0], clamp);
  const killPulse = frame > 210 ? 0.5 + 0.5 * Math.sin((frame - 210) * 0.25) : 0;

  return (
    <ChapterShell accentA={EMERALD} accentB={VIOLET} accentC={C.cyan}>
      <ChapterHeader badge={t.c1Badge} title={t.c1Title} sub={t.c1Sub} accent={EMERALD} rightTag={t.c1RightTag} />

      {/* Top Row: Animated Real-Desktop Occlusion Diagram (Left) + Live cu_live_clip.mp4 (Right) */}
      <div style={{ display: 'flex', gap: 22, height: 550, flexShrink: 0, opacity: enter }}>
        {/* Left: Real-Desktop Occlusion Diagram (860 x 550) */}
        <div
          style={{
            width: 860,
            height: 550,
            borderRadius: 20,
            overflow: 'hidden',
            border: `2px solid ${EMERALD}88`,
            background: '#070C17',
            boxShadow: `0 24px 60px rgba(0,0,0,0.65), 0 0 32px ${EMERALD}1c`,
            display: 'flex',
            flexDirection: 'column',
            flexShrink: 0,
          }}
        >
          <div style={{ height: 36, padding: '0 16px', background: '#0B1222', borderBottom: '1px solid rgba(148,163,184,0.18)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
            <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: EMERALD }}>● {t.c1DiagChrome}</span>
            <span style={{ fontFamily: FONT_MONO, fontSize: 12, fontWeight: 800, color: C.cyan }}>{t.c1DiagLock}</span>
          </div>

          {/* Interactive Desktop Coordinate Canvas (856 x 418) */}
          <div style={{ position: 'relative', flex: 1, background: 'radial-gradient(circle at 70% 30%, rgba(52,245,197,0.08), transparent 60%), #060B15' }}>
            {/* Background Window: Layer #2 Code Editor */}
            <div
              style={{
                position: 'absolute',
                left: 256,
                top: 26,
                width: 568,
                height: 356,
                borderRadius: 16,
                background: '#0C1426',
                border: `2px solid ${bumped ? EMERALD : 'rgba(56,189,248,0.65)'}`,
                boxShadow: `0 18px 44px rgba(0,0,0,0.6), 0 0 26px ${EMERALD}22`,
                overflow: 'hidden',
              }}
            >
              <div style={{ height: 42, padding: '0 16px', background: '#121E38', borderBottom: '1px solid rgba(148,163,184,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontFamily: FONT_MONO, fontSize: 13.5, fontWeight: 800, color: EMERALD }}>{t.c1CodeTitle}</span>
                <div
                  style={{
                    padding: '5px 14px',
                    borderRadius: 8,
                    background: bumped ? EMERALD : `${VIOLET}33`,
                    border: `1.5px solid ${bumped ? EMERALD : VIOLET}`,
                    color: bumped ? '#04120E' : '#F5F3FF',
                    fontFamily: FONT_MONO,
                    fontSize: 12.5,
                    fontWeight: 900,
                    boxShadow: bumped ? `0 0 22px ${EMERALD}` : `0 0 14px ${VIOLET}66`,
                  }}
                >
                  {bumped ? t.c1SavedBtn : t.c1SaveBtn}
                </div>
              </div>
              <div style={{ padding: '18px 22px', fontFamily: FONT_MONO, fontSize: 16, lineHeight: 1.85, color: C.soft }}>
                <div><span style={{ color: C.dim }}> 1 </span>{'{'}</div>
                <div><span style={{ color: C.dim }}> 2 </span>  <span style={{ color: C.cyan }}>"name"</span>: <span style={{ color: '#E2E8F0' }}>"zhidian-workbench"</span>,</div>
                <div style={{ background: bumped ? 'rgba(52,245,197,0.16)' : 'rgba(245,158,11,0.14)', borderRadius: 6, padding: '1px 8px', margin: '2px -8px' }}>
                  <span style={{ color: C.dim }}> 3 </span>  <span style={{ color: C.cyan }}>"version"</span>:{' '}
                  <span style={{ color: bumped ? EMERALD : AMBER, fontWeight: 900 }}>
                    {bumped ? t.c1CodeUpdated : t.c1CodePending}
                  </span>
                </div>
                <div><span style={{ color: C.dim }}> 4 </span>  <span style={{ color: C.cyan }}>"csp"</span>: <span style={{ color: EMERALD }}>"style-src 'self'"</span>,</div>
                <div><span style={{ color: C.dim }}> 5 </span>  <span style={{ color: C.cyan }}>"cloudEgressBytes"</span>: <span style={{ color: EMERALD }}>0</span></div>
                <div><span style={{ color: C.dim }}> 6 </span>{'}'}</div>
              </div>
            </div>

            {/* Foreground Occluding Window: Layer #1 Calculator (peels into 3D X-Ray ghost when .layer-switch activates!) */}
            <div
              style={{
                position: 'absolute',
                left: 28,
                top: 86,
                width: 312,
                height: 298,
                borderRadius: 16,
                background: 'rgba(19,27,46,0.96)',
                border: `2px solid ${AMBER}bb`,
                boxShadow: '0 26px 56px rgba(0,0,0,0.78)',
                overflow: 'hidden',
                opacity: interpolate(frame, [38, 72], [0.98, 0.34], clamp),
                transform: `perspective(900px) translate3d(${interpolate(frame, [38, 72], [0, -22], { ...clamp, easing: easeOut })}px, ${interpolate(frame, [38, 72], [0, 18], { ...clamp, easing: easeOut })}px, 0) rotateY(${interpolate(frame, [38, 72], [0, 16], { ...clamp, easing: easeOut })}deg) scale(${interpolate(frame, [38, 72], [1, 0.91], clamp)})`,
              }}
            >
              <div style={{ padding: '9px 12px', background: 'rgba(245,158,11,0.18)', borderBottom: `1px solid ${AMBER}55`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontFamily: FONT_MONO, fontSize: 11.5, fontWeight: 800, color: '#FDE68A' }}>{t.c1CalcTitle}</span>
              </div>
              <div style={{ padding: '12px 14px' }}>
                <div style={{ padding: '4px 9px', borderRadius: 6, background: `${AMBER}22`, border: `1px solid ${AMBER}88`, color: AMBER, fontFamily: FONT_MONO, fontSize: 10.5, fontWeight: 800, textAlign: 'center', marginBottom: 10 }}>
                  {t.c1CalcBadge}
                </div>
                <div style={{ padding: '10px 14px', borderRadius: 10, background: '#070C17', textAlign: 'right', fontFamily: FONT_MONO, fontSize: 26, fontWeight: 900, color: '#F8FAFC', border: '1px solid rgba(148,163,184,0.2)' }}>
                  45,000.00
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 7, marginTop: 12 }}>
                  {['C', '±', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '-', '1', '2', '3', '+'].map((k) => (
                    <div key={k} style={{ height: 29, borderRadius: 7, background: 'rgba(148,163,184,0.15)', display: 'grid', placeItems: 'center', fontFamily: FONT_MONO, fontSize: 13.5, fontWeight: 700, color: C.soft }}>
                      {k}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Glowing F8 Z-Order Bounding Box Penetrating Right Through Layer #1 to Lock Layer #2! */}
            <div
              style={{
                position: 'absolute',
                left: 244,
                top: 16,
                width: interpolate(boxProg, [0, 1], [90, 592], clamp),
                height: interpolate(boxProg, [0, 1], [60, 376], clamp),
                borderRadius: 18,
                border: `3px dashed ${EMERALD}`,
                background: 'rgba(52,245,197,0.05)',
                boxShadow: `0 0 32px ${EMERALD}44`,
                opacity: boxProg,
                pointerEvents: 'none',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  left: 6,
                  right: 6,
                  top: `${scanY}%`,
                  height: 2.5,
                  background: `linear-gradient(90deg, transparent, ${EMERALD}, ${C.cyan}, transparent)`,
                  opacity: bumped ? 0.15 : 0.85,
                }}
              />
              <div style={{ position: 'absolute', left: 14, bottom: -14, padding: '3px 11px', borderRadius: 8, background: '#05141A', border: `1.5px solid ${EMERALD}`, fontFamily: FONT_MONO, fontSize: 11.5, fontWeight: 800, color: EMERALD }}>
                {t.c1F8Tag}
              </div>
            </div>

            {/* Glowing SVG Plasma Flight Path for AI Secondary Cursor */}
            <svg viewBox="0 0 856 418" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
              <path
                d="M 120 295 Q 390 120 720 58"
                fill="none"
                stroke={VIOLET}
                strokeWidth="3.5"
                strokeDasharray="680"
                strokeDashoffset={interpolate(aiProg, [0, 1], [680, 0], clamp)}
                strokeLinecap="round"
                style={{ filter: `drop-shadow(0 0 12px ${VIOLET})` }}
              />
            </svg>

            {/* Purple AI Secondary Cursor flying cleanly to Save (Ctrl+S) */}
            <div style={{ position: 'absolute', left: aiX, top: aiY, pointerEvents: 'none', opacity: interpolate(frame, [72, 84], [0, 1], clamp) }}>
              <div style={{ position: 'absolute', left: -24, top: -24, width: 52, height: 52, borderRadius: 999, border: `3px solid ${EMERALD}`, opacity: savedPingOp, transform: `scale(${savedPingScale})` }} />
              <svg width="34" height="34" viewBox="0 0 32 32" style={{ filter: `drop-shadow(0 0 16px ${VIOLET})` }}>
                <path d="M5 3 L27 14.5 L16.5 18 L12.5 28 Z" fill={VIOLET} stroke="#04070F" strokeWidth="1.6" />
              </svg>
            </div>
          </div>

          {/* Bottom Z-Order Layer Stack Bar */}
          <div style={{ height: 92, padding: '10px 14px', background: '#0A101E', borderTop: '1px solid rgba(148,163,184,0.18)', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, flexShrink: 0 }}>
            {t.c1LayerStack.map((ly) => (
              <div key={ly.z} style={{ padding: '8px 12px', borderRadius: 11, background: ly.c === EMERALD ? 'rgba(52,245,197,0.13)' : 'rgba(15,23,42,0.85)', border: `1.5px solid ${ly.c}77`, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontFamily: FONT_MONO, fontSize: 11.5, fontWeight: 900, color: ly.c }}>{ly.z}</span>
                  <span style={{ fontFamily: FONT_MONO, fontSize: 10.5, fontWeight: 800, color: ly.c }}>{ly.tag}</span>
                </div>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: '#F8FAFC', marginTop: 4, textDecoration: ly.strike ? 'line-through' : 'none', opacity: ly.strike ? 0.6 : 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {ly.app}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right: Live Continuous v1.0 Computer Use Capture (942 x 550 -> 36px chrome + exact 16:9 912x513 video!) */}
        <div
          style={{
            width: 942,
            height: 550,
            borderRadius: 20,
            overflow: 'hidden',
            border: `2px solid ${killPulse > 0 ? `rgba(251,113,133,${0.6 + killPulse * 0.4})` : 'rgba(56,189,248,0.6)'}`,
            boxShadow: killPulse > 0
              ? `0 24px 64px rgba(0,0,0,0.7), 0 0 36px rgba(251,113,133,${0.28 + killPulse * 0.22})`
              : '0 24px 64px rgba(0,0,0,0.7), 0 0 32px rgba(56,189,248,0.18)',
            background: '#070B14',
            display: 'flex',
            flexDirection: 'column',
            flexShrink: 0,
          }}
        >
          <div style={{ height: 36, padding: '0 16px', background: '#0B1222', borderBottom: '1px solid rgba(148,163,184,0.18)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
            <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: C.cyan }}>● {t.c1LiveChrome}</span>
            <span style={{ fontFamily: FONT_MONO, fontSize: 12, fontWeight: 800, color: ROSE }}>{t.c1KillTag}</span>
          </div>
          <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#070B14', minHeight: 0, overflow: 'hidden' }}>
            <SpecularSheen delay={40} period={140} opacity={0.14} />
            <OffthreadVideo
              src={staticFile(`${t.assetDir}/cu_live_clip.mp4`)}
              muted
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
            {frame >= 205 && (
              <div
                style={{
                  position: 'absolute',
                  right: 18,
                  bottom: 18,
                  padding: '10px 16px',
                  borderRadius: 12,
                  background: 'rgba(136,19,55,0.92)',
                  border: `2px solid ${ROSE}`,
                  boxShadow: `0 0 32px ${ROSE}77`,
                  fontFamily: FONT_MONO,
                  fontSize: 13.5,
                  fontWeight: 900,
                  color: '#FFE4E6',
                  transform: `scale(${0.96 + killPulse * 0.04})`,
                }}
              >
                ⚡ ESC ABORT → child.kill() · 63 ms · SAFE
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Row: 4 Clean Feature Callout Cards */}
      <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 18, alignItems: 'stretch', minHeight: 0 }}>
        {t.c1Callouts.map((c, idx) => {
          const p = spring({ frame: Math.max(0, frame - 22 - idx * 12), fps, config: { damping: 18, stiffness: 150 } });
          return (
            <div
              key={idx}
              style={{
                padding: '18px 20px',
                borderRadius: 18,
                background: 'linear-gradient(155deg, rgba(14,22,38,0.95), rgba(7,12,24,0.97))',
                border: `1.5px solid ${c.c}66`,
                boxShadow: '0 14px 34px rgba(0,0,0,0.45)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: 7,
                opacity: p,
                transform: `translate3d(0, ${interpolate(p, [0, 1], [22, 0], clamp)}px, 0)`,
              }}
            >
              <div style={{ fontFamily: FONT_MONO, fontSize: 12, fontWeight: 800, color: c.c, letterSpacing: '0.08em' }}>{c.k}</div>
              <div style={{ fontSize: 19.5, fontWeight: 800, color: '#F8FAFC', lineHeight: 1.25 }}>{c.t}</div>
              <div style={{ fontSize: 14.5, color: C.soft, lineHeight: 1.45 }}>{c.d}</div>
            </div>
          );
        })}
      </div>
    </ChapterShell>
  );
};

// ===========================================================================
// CH 02 (17–26s, 282f): Smart File Organizer (F8 Lasso + 4 Modes + Undo)
// ===========================================================================
const Chapter02Organizer = ({ t }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const lassoProg = interpolate(frame, [14, 82], [0, 1], { ...clamp, easing: easeOut });
  const tagged = frame >= 84;
  const activeModeIdx = Math.min(3, Math.floor(frame / 68));
  const treeEnter = spring({ frame: Math.max(0, frame - 92), fps, config: { damping: 18, stiffness: 140 } });
  const undoPulse = frame >= 180 ? 1 + 0.03 * Math.sin((frame - 180) * 0.25) : 1;

  return (
    <ChapterShell accentA={C.cyan} accentB={EMERALD} accentC={BLUE}>
      <ChapterHeader badge={t.c2Badge} title={t.c2Title} sub={t.c2Sub} accent={C.cyan} rightTag={t.c2RightTag} />

      <div style={{ flex: 1, display: 'flex', gap: 24, minHeight: 0 }}>
        {/* Left: Animated F8 Blue Lasso + Dry-Run Folder Tree & 1-Click Undo (828px wide) */}
        <div style={{ width: 828, display: 'flex', flexDirection: 'column', gap: 16, minHeight: 0, flexShrink: 0 }}>
          {/* Animated Desktop with F8 Blue Lasso */}
          <div style={{ height: 422, borderRadius: 20, overflow: 'hidden', border: `2px solid ${C.cyan}77`, background: '#070C17', display: 'flex', flexDirection: 'column', boxShadow: '0 22px 54px rgba(0,0,0,0.6)' }}>
            <div style={{ height: 34, padding: '0 16px', background: '#0B1222', borderBottom: '1px solid rgba(148,163,184,0.18)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: C.cyan }}>● {t.c2DesktopChrome}</span>
              <span style={{ fontFamily: FONT_MONO, fontSize: 12, fontWeight: 800, color: tagged ? EMERALD : C.soft }}>{t.c2LassoLabel}</span>
            </div>

            <div style={{ position: 'relative', flex: 1, background: 'radial-gradient(circle at 25% 25%, rgba(56,189,248,0.09), transparent 55%), #060B15', overflow: 'hidden' }}>
              {t.c2Files.map((f, i) => {
                const fly = interpolate(frame, [104 + i * 11, 146 + i * 11], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
                const fx = interpolate(fly, [0, 1], [f.x, 295], clamp);
                const fy = interpolate(fly, [0, 1], [f.y, 196], clamp);
                const fScale = interpolate(fly, [0, 0.55, 1], [1, 0.86, 0.35], clamp);
                const fOp = interpolate(fly, [0, 0.65, 1], [1, 0.9, 0], clamp);
                return (
                <div
                  key={f.name}
                  style={{
                    position: 'absolute',
                    left: fx,
                    top: fy,
                    width: 222,
                    padding: '12px 14px',
                    borderRadius: 14,
                    background: tagged ? `${f.col}22` : 'rgba(15,23,42,0.92)',
                    border: `1.5px solid ${tagged ? f.col : 'rgba(148,163,184,0.28)'}`,
                    boxShadow: tagged ? `0 0 24px ${f.col}44` : '0 8px 22px rgba(0,0,0,0.45)',
                    transform: `scale(${fScale})`,
                    opacity: fOp,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                    <span style={{ width: 12, height: 14, borderRadius: 3, background: f.col, flexShrink: 0 }} />
                    <span style={{ fontFamily: FONT_MONO, fontSize: 13.5, fontWeight: 800, color: '#F8FAFC', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {f.name}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 11.5, fontFamily: FONT_MONO, color: tagged ? f.col : C.dim, fontWeight: 800 }}>
                      {tagged ? `✓ ${f.cat}` : t.c2Unsorted}
                    </span>
                    {tagged ? <span style={{ fontSize: 11, color: EMERALD, fontWeight: 900 }}>#{i + 1}</span> : null}
                  </div>
                </div>
                );
              })}

              {/* Animated F8 Blue Lasso */}
              <div
                style={{
                  position: 'absolute',
                  left: 24,
                  top: 20,
                  width: interpolate(lassoProg, [0, 1], [44, 766], clamp),
                  height: interpolate(lassoProg, [0, 1], [34, 294], clamp),
                  borderRadius: 18,
                  border: `2.5px dashed ${C.cyan}`,
                  background: 'rgba(56,189,248,0.09)',
                  boxShadow: `0 0 28px ${C.cyan}33`,
                  pointerEvents: 'none',
                }}
              >
                {/* Mouse drag handle on bottom-right corner of lasso */}
                <div style={{ position: 'absolute', right: -12, bottom: -14 }}>
                  <svg width="28" height="28" viewBox="0 0 28 28" style={{ filter: `drop-shadow(0 0 10px ${C.cyan})` }}>
                    <path d="M5 3 L23 13 L14.5 15.8 L11.5 24 Z" fill={C.cyan} stroke="#04070F" strokeWidth="1.6" />
                  </svg>
                </div>
              </div>

              <div style={{ position: 'absolute', left: 24, bottom: 14, padding: '6px 14px', borderRadius: 10, background: 'rgba(11,18,34,0.95)', border: `1.5px solid ${C.cyan}88`, fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: C.cyan }}>
                {t.c2ComNote}
              </div>
            </div>
          </div>

          {/* Clean Dry-Run Folder Tree Preview + 1-Click Undo */}
          <div
            style={{
              flex: 1,
              borderRadius: 20,
              padding: '18px 22px',
              background: 'linear-gradient(160deg, rgba(13,20,36,0.96), rgba(7,11,22,0.98))',
              border: `1.5px solid ${EMERALD}66`,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              opacity: treeEnter,
              transform: `translateY(${interpolate(treeEnter, [0, 1], [18, 0], clamp)}px)`,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontFamily: FONT_MONO, fontSize: 13, fontWeight: 800, color: EMERALD }}>{t.c2TreeTitle}</span>
              <span style={{ fontFamily: FONT_MONO, fontSize: 12, color: C.soft }}>{t.c2TreeSafe}</span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {t.c2TreeFolders.map((fd, idx) => {
                const done = frame >= 132 + idx * 14;
                return (
                  <div
                    key={fd.dir}
                    style={{
                      padding: '11px 14px',
                      borderRadius: 12,
                      background: done ? `${fd.col}1c` : 'rgba(15,23,42,0.82)',
                      border: `1.5px solid ${done ? fd.col : 'rgba(148,163,184,0.22)'}`,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontFamily: FONT_MONO, fontSize: 15, fontWeight: 900, color: fd.col }}>📁 {fd.dir}</span>
                      <span style={{ fontFamily: FONT_MONO, fontSize: 12, fontWeight: 900, color: done ? EMERALD : C.dim }}>{done ? '✓' : '...'}</span>
                    </div>
                    <div style={{ fontFamily: FONT_MONO, fontSize: 12.5, color: C.soft, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {fd.files}
                    </div>
                  </div>
                );
              })}
            </div>

            <div
              style={{
                padding: '11px 18px',
                borderRadius: 12,
                background: 'rgba(56,189,248,0.16)',
                border: `1.5px solid ${C.cyan}`,
                color: '#E0F2FE',
                fontFamily: FONT_MONO,
                fontSize: 14.5,
                fontWeight: 800,
                textAlign: 'center',
                transform: `scale(${undoPulse})`,
                boxShadow: frame >= 180 ? `0 0 24px ${C.cyan}44` : 'none',
              }}
            >
              {t.c2UndoBtn}
            </div>
          </div>
        </div>

        {/* Right: Real v1.0 Smart Organizer Live Capture + 4 Classification Modes (972px wide) */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0, minHeight: 0 }}>
          {/* Real v1.0 Smart Organizer UI Capture (aspect-locked objectFit: 'contain') */}
          <div style={{ flex: 1.55, borderRadius: 20, overflow: 'hidden', border: `2px solid ${EMERALD}77`, background: '#070B14', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 60px rgba(0,0,0,0.65)', minHeight: 0 }}>
            <div style={{ height: 34, padding: '0 16px', background: '#0B1222', borderBottom: '1px solid rgba(148,163,184,0.18)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
              <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: EMERALD }}>● {t.c2LiveChrome}</span>
              <span style={{ fontFamily: FONT_MONO, fontSize: 12, color: C.soft }}>{t.c2LocalTag}</span>
            </div>
            <div style={{ flex: 1, background: '#f2f5fb', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 10, minHeight: 0 }}>
              <Img
                src={staticFile(`${t.assetDir}/still_organizer_only.png`)}
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            </div>
          </div>

          {/* 4 Classification Modes Matrix */}
          <div style={{ flex: 0.72, borderRadius: 20, padding: '16px 20px', background: 'linear-gradient(160deg, rgba(13,20,36,0.96), rgba(7,11,22,0.98))', border: `1.5px solid ${C.cyan}55`, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', minHeight: 0 }}>
            <div style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: C.cyan }}>{t.c2ModesTitle}</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
              {t.c2Modes.map((m, idx) => {
                const active = idx === activeModeIdx;
                return (
                  <div
                    key={m.name}
                    style={{
                      padding: '12px 13px',
                      borderRadius: 13,
                      background: active ? `${m.col}24` : 'rgba(15,23,42,0.82)',
                      border: `1.5px solid ${active ? m.col : 'rgba(148,163,184,0.22)'}`,
                      boxShadow: active ? `0 0 22px ${m.col}33` : 'none',
                    }}
                  >
                    <div style={{ fontSize: 16, fontWeight: 900, color: active ? '#FFF' : m.col }}>{m.name}</div>
                    <div style={{ fontSize: 12, color: C.soft, marginTop: 5, lineHeight: 1.35 }}>{m.desc}</div>
                  </div>
                );
              })}
            </div>
            <div style={{ fontFamily: FONT_MONO, fontSize: 13, fontWeight: 700, color: EMERALD }}>{t.c2FootNote}</div>
          </div>
        </div>
      </div>
    </ChapterShell>
  );
};

// ===========================================================================
// CH 03 (26–35s, 282f): Close-Triggered 8s Auto-Archive & Archive Memory Hub
// ===========================================================================
const Chapter03AutoArchive = ({ t }) => {
  const frame = useCurrentFrame();
  // Stage 0 (0..72f): Editing Active Document Pill
  // Stage 1 (72..204f): Closed -> 8s..0s Countdown Bar sweeping
  // Stage 2 (204..282f): Archived & Indexed!
  const stage = frame < 72 ? 0 : frame < 204 ? 1 : 2;
  const cdProgress = stage === 0 ? 0 : stage === 1 ? interpolate(frame, [72, 204], [0, 0.99], clamp) : 1;
  const secLeft = stage === 0 ? 8 : stage === 1 ? Math.max(1, Math.ceil(8 * (1 - cdProgress))) : 0;
  const r = 52;
  const circ = 2 * Math.PI * r;

  return (
    <ChapterShell accentA={AMBER} accentB={VIOLET} accentC={EMERALD}>
      <ChapterHeader badge={t.c3Badge} title={t.c3Title} sub={t.c3Sub} accent={AMBER} rightTag={t.c3RightTag} />

      <div style={{ flex: 1, display: 'flex', gap: 24, minHeight: 0 }}>
        {/* Left: Animated Active Document Pill -> 8s Countdown Bar -> Guardrails (844px wide) */}
        <div style={{ width: 844, display: 'flex', flexDirection: 'column', gap: 16, minHeight: 0, flexShrink: 0 }}>
          {/* Step 1: Active Document Floating Pill */}
          <div
            style={{
              padding: '16px 22px',
              borderRadius: 18,
              background: stage === 0 ? 'rgba(245,158,11,0.14)' : 'rgba(13,20,36,0.9)',
              border: `1.5px solid ${stage === 0 ? AMBER : 'rgba(148,163,184,0.28)'}`,
              boxShadow: stage === 0 ? `0 0 28px ${AMBER}2a` : 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 14,
            }}
          >
            <div>
              <div style={{ fontFamily: FONT_MONO, fontSize: 12, fontWeight: 800, color: AMBER }}>{t.c3Step1Tag}</div>
              <div style={{ fontSize: 22, fontWeight: 900, color: '#F8FAFC', marginTop: 4 }}>{t.c3Step1File}</div>
              <div style={{ fontSize: 13.5, color: C.soft, marginTop: 3 }}>{t.c3Step1Sub}</div>
            </div>
            <div
              style={{
                padding: '8px 16px',
                borderRadius: 999,
                background: stage === 0 ? `${AMBER}26` : 'rgba(148,163,184,0.16)',
                border: `1.5px solid ${stage === 0 ? AMBER : C.dim}`,
                color: stage === 0 ? '#FDE68A' : C.muted,
                fontFamily: FONT_MONO,
                fontSize: 13,
                fontWeight: 800,
                whiteSpace: 'nowrap',
              }}
            >
              ● {t.c3Step1Pill}
            </div>
          </div>

          {/* Step 2: 8-Second Non-Intrusive Auto-Archive Countdown Bar */}
          <div
            style={{
              flex: 1.25,
              padding: '20px 24px',
              borderRadius: 22,
              background: 'linear-gradient(155deg, rgba(16,24,42,0.97), rgba(7,12,24,0.98))',
              border: `2px solid ${stage === 2 ? EMERALD : stage === 1 ? AMBER : 'rgba(148,163,184,0.28)'}`,
              boxShadow: stage === 2 ? `0 22px 54px rgba(0,0,0,0.65), 0 0 34px ${EMERALD}2e` : stage === 1 ? `0 22px 54px rgba(0,0,0,0.65), 0 0 34px ${AMBER}2e` : '0 22px 54px rgba(0,0,0,0.55)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
            }}
          >
            <div style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: stage === 2 ? EMERALD : AMBER }}>
              {t.c3Step2Tag}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
              <svg width="132" height="132" viewBox="0 0 132 132" style={{ flexShrink: 0 }}>
                <circle cx="66" cy="66" r={r} fill="none" stroke="rgba(148,163,184,0.22)" strokeWidth="10" />
                <circle
                  cx="66"
                  cy="66"
                  r={r}
                  fill="none"
                  stroke={stage === 2 ? EMERALD : AMBER}
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={circ}
                  strokeDashoffset={circ * (1 - cdProgress)}
                  transform="rotate(-90 66 66)"
                />
                <text x="66" y="64" textAnchor="middle" fill="#F8FAFC" fontSize="34" fontWeight="900" fontFamily={FONT_MONO}>
                  {stage === 2 ? '✓' : `${secLeft}s`}
                </text>
                <text x="66" y="88" textAnchor="middle" fill={stage === 2 ? EMERALD : C.soft} fontSize="12" fontWeight="700">
                  {stage === 0 ? t.c3RingWait : stage === 1 ? t.c3RingCount : t.c3RingDone}
                </text>
              </svg>

              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
                <div style={{ fontSize: 24, fontWeight: 900, color: '#F8FAFC' }}>{t.c3FileName}</div>
                <div style={{ fontFamily: FONT_MONO, fontSize: 15, fontWeight: 800, color: EMERALD }}>{t.c3ArchivePath}</div>
                <div style={{ fontSize: 14.5, color: C.soft, lineHeight: 1.45 }}>
                  {stage === 0 ? t.c3LockMsg0 : stage === 1 ? t.c3LockMsg1 : t.c3LockMsg2}
                </div>
              </div>
            </div>

            {/* Interactive Action Buttons Row on the Floating Bar */}
            <div style={{ display: 'flex', gap: 12 }}>
              <div style={{ flex: 1.2, padding: '10px 14px', borderRadius: 11, background: stage === 2 ? EMERALD : `${EMERALD}24`, border: `1.5px solid ${EMERALD}`, color: stage === 2 ? '#04120E' : EMERALD, fontFamily: FONT_MONO, fontSize: 14, fontWeight: 900, textAlign: 'center' }}>
                {t.c3BtnNow}
              </div>
              <div style={{ flex: 1.2, padding: '10px 14px', borderRadius: 11, background: 'rgba(56,189,248,0.14)', border: `1.5px solid ${C.cyan}88`, color: C.cyan, fontFamily: FONT_MONO, fontSize: 14, fontWeight: 800, textAlign: 'center' }}>
                {t.c3BtnCat}
              </div>
              <div style={{ flex: 0.85, padding: '10px 14px', borderRadius: 11, background: 'rgba(148,163,184,0.14)', border: '1.5px solid rgba(148,163,184,0.45)', color: '#F8FAFC', fontFamily: FONT_MONO, fontSize: 14, fontWeight: 800, textAlign: 'center' }}>
                ↶ {t.c3BtnUndo}
              </div>
            </div>
          </div>

          {/* Step 3: 3 Safety Guardrails */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, flexShrink: 0 }}>
            {t.c3Guards.map((g) => (
              <div key={g.t} style={{ padding: '14px 15px', borderRadius: 15, background: 'rgba(13,20,36,0.92)', border: `1.5px solid ${g.c}55` }}>
                <div style={{ fontSize: 15, fontWeight: 800, color: g.c }}>{g.t}</div>
                <div style={{ fontSize: 12.5, color: C.soft, marginTop: 5, lineHeight: 1.4 }}>{g.d}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Right: Real v1.0 Archive Memory Hub Capture + Weekly Digest PPT (956px wide) */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0, minHeight: 0 }}>
          <div style={{ flex: 1.55, borderRadius: 20, overflow: 'hidden', border: `2px solid ${VIOLET}88`, background: '#070B14', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 60px rgba(0,0,0,0.65)', minHeight: 0 }}>
            <div style={{ height: 34, padding: '0 16px', background: '#0B1222', borderBottom: '1px solid rgba(148,163,184,0.18)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
              <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: VIOLET }}>● {t.c3LiveChrome}</span>
              <span style={{ fontFamily: FONT_MONO, fontSize: 12, color: EMERALD }}>{t.c3NoCloud}</span>
            </div>
            <div style={{ flex: 1, background: '#f2f5fb', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 10, minHeight: 0 }}>
              <Img
                src={staticFile(`${t.assetDir}/still_archive_only.png`)}
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            </div>
          </div>

          <div style={{ flex: 0.68, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, minHeight: 0 }}>
            {t.c3HubCards.map((hc) => (
              <div key={hc.t} style={{ padding: '16px 20px', borderRadius: 18, background: `linear-gradient(155deg, ${hc.c}1c, rgba(10,16,30,0.96))`, border: `1.5px solid ${hc.c}88`, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 6 }}>
                <div style={{ fontFamily: FONT_MONO, fontSize: 12, fontWeight: 800, color: hc.c }}>{hc.k}</div>
                <div style={{ fontSize: 20, fontWeight: 900, color: '#F8FAFC' }}>{hc.t}</div>
                <div style={{ fontSize: 13.5, color: C.soft, lineHeight: 1.45 }}>{hc.d}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </ChapterShell>
  );
};

// ===========================================================================
// CH 04 (35–44s, 282f): Local ONNX AI Image Studio (All 3 Split-Sliders!)
// ===========================================================================
const Chapter04ImageStudio = ({ t }) => {
  const frame = useCurrentFrame();
  const dur = DURS[4];
  const seg = dur / 3; // 94f per real ONNX demo!
  const act = Math.min(2, Math.floor(frame / seg));
  const local = frame - act * seg;
  const wipePct = interpolate(local, [8, 76], [12, 88], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  const cur = t.c4Acts[act];

  return (
    <ChapterShell accentA={cur.accent} accentB={VIOLET} accentC={C.cyan}>
      <ChapterHeader badge={t.c4Badge} title={t.c4Title} sub={t.c4Sub} accent={cur.accent} rightTag={t.c4RightTag} />

      <div style={{ flex: 1, display: 'flex', gap: 22, minHeight: 0 }}>
        {/* Left: Exact 960:600 (16:10) Interactive Split-Wipe Comparison Stage */}
        <div style={{ width: 1084, display: 'flex', flexDirection: 'column', gap: 12, flexShrink: 0, minHeight: 0 }}>
          <div
            style={{
              flex: 1,
              borderRadius: 20,
              overflow: 'hidden',
              border: `2px solid ${cur.accent}99`,
              boxShadow: `0 24px 64px rgba(0,0,0,0.68), 0 0 36px ${cur.accent}24`,
              background: '#070C17',
              display: 'flex',
              flexDirection: 'column',
              minHeight: 0,
            }}
          >
            <div style={{ height: 34, padding: '0 16px', background: '#0B1222', borderBottom: '1px solid rgba(148,163,184,0.18)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
              <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: cur.accent }}>● {t.c4StageChrome}</span>
              <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: '#F8FAFC' }}>{act + 1}/3 · {cur.name}</span>
            </div>

            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 6, minHeight: 0 }}>
              <div
                style={{
                  position: 'relative',
                  height: '100%',
                  aspectRatio: '960 / 600',
                  maxWidth: '100%',
                  borderRadius: 12,
                  overflow: 'hidden',
                  backgroundColor: cur.checker ? '#e2e8f0' : '#0b101d',
                  backgroundImage: cur.checker
                    ? 'linear-gradient(45deg, #cbd5e1 25%, transparent 25%), linear-gradient(-45deg, #cbd5e1 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #cbd5e1 75%), linear-gradient(-45deg, transparent 75%, #cbd5e1 75%)'
                    : 'none',
                  backgroundSize: '24px 24px',
                  backgroundPosition: '0 0, 0 12px, 12px -12px, -12px 0',
                }}
              >
                <Img src={staticFile(`${t.assetDir}/${cur.after}`)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 0 0 ${wipePct}%)` }}>
                  <Img src={staticFile(`${t.assetDir}/${cur.before}`)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                </div>

                {/* Dashed mask highlight on LaMa De-Watermark */}
                {act === 2 && (
                  <div
                    style={{
                      position: 'absolute',
                      left: '69.3%',
                      top: '83.2%',
                      width: '28.5%',
                      height: '13.5%',
                      border: `2.5px dashed ${EMERALD}`,
                      borderRadius: 10,
                      boxShadow: `0 0 22px ${EMERALD}66`,
                      opacity: interpolate(local, [0, 12, 68, 92], [0, 1, 1, 0.25], clamp),
                    }}
                  />
                )}

                {/* Volumetric Neon Laser Scan Cone + Animated Split-Slider Bar + Handle */}
                <div
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: `${wipePct}%`,
                    width: 72,
                    marginLeft: -72,
                    background: `linear-gradient(90deg, transparent, ${cur.accent}30)`,
                    pointerEvents: 'none',
                  }}
                />
                <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${wipePct}%`, width: 4, marginLeft: -2, background: cur.accent, boxShadow: `0 0 28px ${cur.accent}, 0 0 10px #FFF` }}>
                  <div
                    style={{
                      position: 'absolute',
                      top: '50%',
                      left: '50%',
                      transform: 'translate(-50%, -50%)',
                      width: 50,
                      height: 50,
                      borderRadius: 999,
                      background: '#090F1D',
                      border: `3px solid ${cur.accent}`,
                      display: 'grid',
                      placeItems: 'center',
                      color: cur.accent,
                      fontWeight: 900,
                      fontSize: 18,
                      boxShadow: `0 0 30px ${cur.accent}`,
                    }}
                  >
                    ⇄
                  </div>
                </div>

                {/* v1.2 Alpha-Safe BG Swap Live Proof Pill in Act 2 (Real-ESRGAN 4x) */}
                {act === 1 && (
                  <div
                    style={{
                      position: 'absolute',
                      left: 16,
                      bottom: 16,
                      padding: '8px 14px',
                      borderRadius: 12,
                      background: 'rgba(8,14,28,0.94)',
                      border: `1.5px solid ${EMERALD}`,
                      boxShadow: `0 0 24px ${EMERALD}44`,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                    }}
                  >
                    <span
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 6,
                        background: local > 48 ? 'linear-gradient(135deg, #2563EB, #7C3AED)' : 'repeating-conic-gradient(#cbd5e1 0% 25%, #f8fafc 0% 50%) 50% / 10px 10px',
                        border: '1.5px solid #FFF',
                        flexShrink: 0,
                      }}
                    />
                    <span style={{ fontFamily: FONT_MONO, fontSize: 13, fontWeight: 900, color: EMERALD }}>
                      v1.2 ALPHA MATTE PRESERVED → BG SWAP OK
                    </span>
                  </div>
                )}

                <div style={{ position: 'absolute', left: 16, top: 14, padding: '6px 13px', borderRadius: 10, background: 'rgba(8,14,28,0.92)', border: `1.5px solid ${cur.accent}`, fontSize: 14, fontWeight: 800, color: cur.accent }}>
                  {t.c4AfterTag} · {cur.name}
                </div>
                <div style={{ position: 'absolute', right: 16, top: 14, padding: '6px 13px', borderRadius: 10, background: 'rgba(8,14,28,0.88)', border: '1px solid rgba(148,163,184,0.4)', fontSize: 14, fontWeight: 700, color: C.soft }}>
                  {t.c4BeforeTag}
                </div>
              </div>
            </div>
          </div>

          {/* Caption & 3-Act Progress Bar */}
          <div style={{ padding: '12px 18px', borderRadius: 15, background: 'rgba(11,17,30,0.95)', border: `1.5px solid ${cur.accent}66`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexShrink: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
              <span style={{ padding: '4px 10px', borderRadius: 8, background: `${cur.accent}24`, color: cur.accent, fontFamily: FONT_MONO, fontSize: 13, fontWeight: 900, flexShrink: 0 }}>
                ONNX {act + 1}/3
              </span>
              <span style={{ fontSize: 16, fontWeight: 700, color: '#F8FAFC', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {cur.caption}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
              {t.c4Acts.map((a, idx) => (
                <div key={a.id} style={{ height: 7, width: idx === act ? 42 : 16, borderRadius: 999, background: idx === act ? a.accent : 'rgba(148,163,184,0.28)' }} />
              ))}
            </div>
          </div>
        </div>

        {/* Right: Real v1.0 Image Studio RGBA Composite + 3 ONNX Model Cards + Insert into PPT */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0, minHeight: 0 }}>
          {/* Live v1.0 Image Studio Capture (exact 16:9 contain!) */}
          <div style={{ height: 432, borderRadius: 18, overflow: 'hidden', border: '1.5px solid rgba(56,189,248,0.52)', background: '#070B14', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 50px rgba(0,0,0,0.6)', flexShrink: 0 }}>
            <div style={{ height: 32, padding: '0 14px', background: '#0B1222', borderBottom: '1px solid rgba(148,163,184,0.18)', display: 'flex', alignItems: 'center' }}>
              <span style={{ fontFamily: FONT_MONO, fontSize: 11.5, fontWeight: 800, color: C.cyan }}>● {t.c4LiveChrome}</span>
            </div>
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#070B14', minHeight: 0 }}>
              <Img src={staticFile(`${t.assetDir}/still_image.png`)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
            </div>
          </div>

          {/* 3 ONNX Model Selector Cards */}
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0 }}>
            {t.c4Acts.map((m, i) => {
              const on = i === act;
              return (
                <div
                  key={m.id}
                  style={{
                    flex: 1,
                    padding: '11px 16px',
                    borderRadius: 14,
                    background: on ? `${m.accent}24` : 'rgba(13,20,36,0.9)',
                    border: `1.5px solid ${on ? m.accent : 'rgba(148,163,184,0.22)'}`,
                    boxShadow: on ? `0 0 22px ${m.accent}2e` : 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <div style={{ fontSize: 16.5, fontWeight: 800, color: on ? '#FFF' : C.soft }}>{m.name}</div>
                  <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: m.accent, padding: '3px 9px', borderRadius: 7, background: `${m.accent}1c`, whiteSpace: 'nowrap' }}>
                    {m.size}
                  </span>
                </div>
              );
            })}
          </div>

          {/* One-Click Insert into Current PPT Banner */}
          <div style={{ padding: '14px 18px', borderRadius: 15, background: `linear-gradient(135deg, ${EMERALD}22, rgba(56,189,248,0.16))`, border: `1.5px solid ${EMERALD}`, flexShrink: 0 }}>
            <div style={{ fontSize: 17, fontWeight: 900, color: '#F8FAFC' }}>✦ {t.c4PptBannerTitle}</div>
            <div style={{ fontFamily: FONT_MONO, fontSize: 12.5, color: EMERALD, marginTop: 4, fontWeight: 700 }}>{t.c4PptBannerSub}</div>
          </div>
        </div>
      </div>
    </ChapterShell>
  );
};

// ===========================================================================
// CH 05 (44–56s, 372f): Office Trio + @1/@2 Cross-Check + 6 Built-In Skills
// ===========================================================================
const Chapter05OfficeSkills = ({ t }) => {
  const frame = useCurrentFrame();
  const beatDur = DURS[5] / 3; // 124f = 4.13s per beat
  const beatIdx = Math.min(2, Math.floor(frame / beatDur));
  const local = frame - beatIdx * beatDur;
  const beat = t.c5Beats[beatIdx];
  const fadeIn = interpolate(local, [0, 12], [0, 1], clamp);
  const microZoom = interpolate(local, [0, beatDur], [1.0, 1.045], { ...clamp, easing: easeOut });
  const tiltY = interpolate(local, [0, beatDur], [-2.5, 1.5], { ...clamp, easing: easeOut });

  return (
    <ChapterShell accentA={beat.accent} accentB={BLUE} accentC={VIOLET}>
      <ChapterHeader badge={t.c5Badge} title={t.c5Title} sub={t.c5Sub} accent={beat.accent} rightTag={t.c5RightTag} />

      {/* Main Stage Row (exact 16:9 aspect-locked studio frame + Beat Highlight Panel) */}
      <div style={{ flex: 1, display: 'flex', gap: 22, minHeight: 0 }}>
        {/* Left: Full Aspect-Locked 16:9 Studio Frame with 3D Cinema Tilt + Specular Sheen */}
        <div
          style={{
            position: 'relative',
            width: 1222,
            borderRadius: 20,
            overflow: 'hidden',
            border: `2px solid ${beat.accent}bb`,
            background: '#070B14',
            boxShadow: `0 26px 72px rgba(0,0,0,0.72), 0 0 42px ${beat.accent}2e`,
            display: 'flex',
            flexDirection: 'column',
            flexShrink: 0,
            minHeight: 0,
            transform: `perspective(1400px) rotateY(${tiltY}deg)`,
          }}
        >
          <SpecularSheen delay={0} period={124} opacity={0.16} />
          <div style={{ height: 34, padding: '0 16px', background: '#0B1222', borderBottom: '1px solid rgba(148,163,184,0.18)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
            <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: beat.accent }}>● {beat.chrome}</span>
            <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: '#F8FAFC' }}>{beat.num}</span>
          </div>
          <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#070B14', overflow: 'hidden', minHeight: 0 }}>
            <Img
              src={staticFile(`${t.assetDir}/${beat.still}`)}
              style={{ width: '100%', height: '100%', objectFit: 'contain', opacity: fadeIn, transform: `scale(${microZoom})` }}
            />
            <div
              style={{
                position: 'absolute',
                left: 18,
                bottom: 18,
                padding: '8px 16px',
                borderRadius: 12,
                background: 'rgba(7,12,24,0.92)',
                border: `1.5px solid ${beat.accent}`,
                boxShadow: `0 0 26px ${beat.accent}55`,
                fontFamily: FONT_MONO,
                fontSize: 14,
                fontWeight: 900,
                color: beat.accent,
                opacity: interpolate(local, [12, 24], [0, 1], clamp),
              }}
            >
              ✦ {beat.highlightV}
            </div>
          </div>
        </div>

        {/* Right: Active Beat Deep-Dive Panel */}
        <div
          style={{
            flex: 1,
            borderRadius: 20,
            padding: '22px 24px',
            background: 'linear-gradient(160deg, rgba(14,22,38,0.96), rgba(7,11,22,0.98))',
            border: `1.5px solid ${beat.accent}77`,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            minWidth: 0,
            minHeight: 0,
          }}
        >
          {/* 3-Beat Selector Pills */}
          <div style={{ display: 'flex', gap: 8 }}>
            {t.c5Beats.map((b, i) => (
              <div
                key={b.num}
                style={{
                  flex: 1,
                  padding: '8px 10px',
                  borderRadius: 10,
                  background: i === beatIdx ? `${b.accent}28` : 'rgba(15,23,42,0.8)',
                  border: `1.5px solid ${i === beatIdx ? b.accent : 'rgba(148,163,184,0.2)'}`,
                  fontSize: 12.5,
                  fontWeight: 800,
                  color: i === beatIdx ? '#FFF' : C.muted,
                  textAlign: 'center',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                0{i + 1} · {b.name}
              </div>
            ))}
          </div>

          <div style={{ opacity: fadeIn, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ fontSize: 25, fontWeight: 900, color: '#F8FAFC', lineHeight: 1.24 }}>{beat.headline}</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {beat.bullets.map((line, i) => (
                <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 16, color: C.soft, lineHeight: 1.45 }}>
                  <span style={{ color: beat.accent, fontWeight: 900, marginTop: 1 }}>▸</span>
                  <span>{line}</span>
                </div>
              ))}
            </div>
          </div>

          <div style={{ padding: '15px 18px', borderRadius: 14, background: `${beat.accent}1c`, border: `1.5px solid ${beat.accent}`, opacity: fadeIn }}>
            <div style={{ fontFamily: FONT_MONO, fontSize: 12, fontWeight: 800, color: beat.accent }}>{beat.highlightK}</div>
            <div style={{ fontFamily: FONT_MONO, fontSize: 16, fontWeight: 900, color: '#F8FAFC', marginTop: 5 }}>{beat.highlightV}</div>
          </div>
        </div>
      </div>

      {/* Persistent Bottom Strip: 6 Built-In v1.0.0 Hot-Reload Skills */}
      <div style={{ flexShrink: 0, padding: '12px 18px', borderRadius: 16, background: 'rgba(10,16,30,0.95)', border: '1.5px solid rgba(148,163,184,0.24)', display: 'flex', flexDirection: 'column', gap: 9 }}>
        <div style={{ fontFamily: FONT_MONO, fontSize: 12, fontWeight: 800, color: VIOLET, letterSpacing: '0.06em' }}>
          ✦ {t.c5SkillsTitle}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 10 }}>
          {t.c5Skills.map((sk, idx) => {
            const lit = (beatIdx === 2) || (beatIdx === 0 && idx === 0) || (beatIdx === 1 && (idx === 0 || idx === 4));
            return (
              <div
                key={sk.id}
                style={{
                  padding: '9px 12px',
                  borderRadius: 11,
                  background: lit ? `${sk.c}22` : 'rgba(15,23,42,0.82)',
                  border: `1.5px solid ${lit ? sk.c : `${sk.c}44`}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                }}
              >
                <div style={{ fontFamily: FONT_MONO, fontSize: 13.5, fontWeight: 900, color: sk.c }}>{sk.id}</div>
                <div style={{ fontSize: 12, color: C.soft, fontWeight: 600 }}>{sk.desc}</div>
              </div>
            );
          })}
        </div>
      </div>
    </ChapterShell>
  );
};

// ===========================================================================
// CH 06 (56–67s, 342f): 4B/9B Pruning, Quantization Cliff + MCP & Hermes
// ===========================================================================
const Chapter06BenchMCP = ({ t }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const cliffBoom = spring({ frame: Math.max(0, frame - 118), fps, config: { damping: 14, stiffness: 155 } });
  const cmd1 = '$ npm ci --ignore-scripts && npm run demo';
  const cmd2 = '$ node bin/zhidian-mcp.mjs --standalone --workspace ./docs';
  // Exact match to audio_trailer_76s.mp3 typing_ranges: f=24..96 and f=136..220
  const chars1 = Math.floor(interpolate(frame, [24, 96], [0, cmd1.length], clamp));
  const chars2 = Math.floor(interpolate(frame, [136, 220], [0, cmd2.length], clamp));
  const out1Op = interpolate(frame, [98, 112], [0, 1], clamp);
  const out2Op = interpolate(frame, [224, 240], [0, 1], clamp);
  const pulse = (frame % 54) / 54;

  return (
    <ChapterShell accentA={ROSE} accentB={EMERALD} accentC={VIOLET}>
      <ChapterHeader badge={t.c6Badge} title={t.c6Title} sub={t.c6Sub} accent={EMERALD} rightTag={t.c6RightTag} />

      <div style={{ flex: 1, display: 'flex', gap: 24, minHeight: 0 }}>
        {/* Left: Verified Quantization Cliff & Pruning Panel (916px wide) */}
        <div
          style={{
            width: 916,
            padding: '24px 28px',
            borderRadius: 22,
            background: 'linear-gradient(160deg, rgba(13,20,36,0.96), rgba(7,11,22,0.98))',
            border: '1.5px solid rgba(148,163,184,0.26)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <span style={{ fontFamily: FONT_MONO, fontSize: 14, fontWeight: 800, color: EMERALD }}>{t.c6LeftHead}</span>
            <span style={{ fontFamily: FONT_MONO, fontSize: 12, fontWeight: 800, color: C.cyan, padding: '4px 10px', borderRadius: 8, background: `${C.cyan}1c`, border: `1px solid ${C.cyan}55` }}>
              {t.c6PruneTag}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            {t.c6Bars.map((bar, idx) => {
              const st = 14 + idx * 34;
              const fill = interpolate(frame, [st, st + 34], [0, bar.pct], { ...clamp, easing: easeOut });
              const win = idx === 2;
              return (
                <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
                    <div style={{ minWidth: 0 }}>
                      <span style={{ fontSize: 21, fontWeight: 800, color: '#F8FAFC' }}>{bar.label}</span>
                      <span style={{ fontSize: 13.5, color: C.muted, marginLeft: 10, fontFamily: FONT_MONO }}>{bar.sub}</span>
                    </div>
                    <span style={{ fontFamily: FONT_MONO, fontSize: win ? 36 : 27, fontWeight: 900, color: bar.col, textShadow: win ? `0 0 22px ${EMERALD}88` : 'none', whiteSpace: 'nowrap' }}>
                      {fill.toFixed(2)}%
                    </span>
                  </div>
                  <div style={{ height: win ? 34 : 25, borderRadius: 10, background: 'rgba(30,41,59,0.8)', overflow: 'hidden' }}>
                    <div style={{ width: `${fill}%`, height: '100%', borderRadius: 10, background: win ? `linear-gradient(90deg, ${C.cyan}, ${EMERALD})` : bar.col, boxShadow: win ? `0 0 26px ${EMERALD}88` : 'none' }} />
                  </div>
                </div>
              );
            })}
          </div>

          <div
            style={{
              padding: '18px 20px',
              borderRadius: 16,
              background: 'rgba(52,245,197,0.12)',
              border: `1.5px solid ${EMERALD}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 14,
              opacity: cliffBoom,
              transform: `scale(${interpolate(cliffBoom, [0, 1], [0.94, 1], clamp)})`,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ fontFamily: FONT_MONO, fontSize: 13, color: EMERALD, fontWeight: 800 }}>{t.c6CalloutK}</div>
              <div style={{ fontSize: 15.5, fontWeight: 700, color: '#F8FAFC' }}>{t.c6CalloutL1}</div>
              <div style={{ fontSize: 14.5, fontWeight: 700, color: C.cyan }}>{t.c6CalloutL2}</div>
            </div>
            <div style={{ fontFamily: FONT_MONO, fontSize: 32, fontWeight: 900, color: EMERALD, whiteSpace: 'nowrap' }}>+45.8pp</div>
          </div>

          <div style={{ fontFamily: FONT_MONO, fontSize: 12.5, color: C.muted }}>{t.c6Foot}</div>
        </div>

        {/* Right: 15s npm run demo Terminal + Headless MCP & Hermes Constellation */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0, minHeight: 0 }}>
          {/* Top Terminal */}
          <div style={{ height: 374, borderRadius: 20, background: '#070B14', border: '1.5px solid rgba(56,189,248,0.48)', boxShadow: '0 22px 54px rgba(0,0,0,0.65)', display: 'flex', flexDirection: 'column', overflow: 'hidden', flexShrink: 0 }}>
            <div style={{ padding: '11px 18px', background: '#0E1627', borderBottom: '1px solid rgba(148,163,184,0.16)', display: 'flex', alignItems: 'center', gap: 9 }}>
              <span style={{ width: 11, height: 11, borderRadius: 999, background: ROSE }} />
              <span style={{ width: 11, height: 11, borderRadius: 999, background: AMBER }} />
              <span style={{ width: 11, height: 11, borderRadius: 999, background: EMERALD }} />
              <span style={{ marginLeft: 10, fontFamily: FONT_MONO, fontSize: 13.5, color: C.soft, fontWeight: 700 }}>{t.c6TermTitle}</span>
            </div>
            <div style={{ padding: '18px 22px', fontFamily: FONT_MONO, fontSize: 16.5, lineHeight: 1.65, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ color: C.cyan, fontWeight: 800 }}>
                {cmd1.slice(0, chars1)}
                {frame >= 24 && frame < 100 ? <span style={{ color: EMERALD }}>▌</span> : null}
              </div>
              <div style={{ opacity: out1Op, fontSize: 15 }}>
                <div style={{ color: EMERALD, fontWeight: 700 }}>{t.c6Out1A}</div>
                <div style={{ color: C.soft }}>{t.c6Out1B}</div>
              </div>
              <div style={{ marginTop: 10, color: VIOLET, fontWeight: 800 }}>
                {cmd2.slice(0, chars2)}
                {frame >= 136 && frame < 224 ? <span style={{ color: EMERALD }}>▌</span> : null}
              </div>
              <div style={{ opacity: out2Op, fontSize: 15 }}>
                <div style={{ color: EMERALD, fontWeight: 700 }}>{t.c6Out2A}</div>
                <div style={{ color: AMBER }}>{t.c6Out2B}</div>
              </div>
            </div>
          </div>

          {/* Bottom Ecosystem Constellation */}
          <div style={{ flex: 1, borderRadius: 20, background: 'linear-gradient(160deg, rgba(13,20,36,0.96), rgba(7,11,22,0.98))', border: `1.5px solid ${VIOLET}66`, padding: '14px 20px', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <div style={{ fontFamily: FONT_MONO, fontSize: 13, color: VIOLET, fontWeight: 800, letterSpacing: '0.06em' }}>{t.c6EcoTitle}</div>
            <svg viewBox="0 0 780 440" style={{ width: '100%', flex: 1 }}>
              {t.c6Nodes.map((n, i) => {
                const pathD = `M 205 220 C 330 220, 330 ${n.y}, 435 ${n.y}`;
                const pt = (pulse + i * 0.24) % 1;
                const px = 205 + (435 - 205) * pt;
                const py = 220 + (n.y - 220) * (3 * pt * pt - 2 * pt * pt * pt);
                return (
                  <g key={i}>
                    <path d={pathD} fill="none" stroke={`${n.col}55`} strokeWidth="3" />
                    <circle cx={px} cy={py} r="6.5" fill={n.col} />
                    <rect x="435" y={n.y - 36} width="332" height="72" rx="15" fill="rgba(15,23,42,0.94)" stroke={n.col} strokeWidth="2" />
                    <text x="456" y={n.y - 6} fill="#F8FAFC" fontSize="21" fontWeight="800" fontFamily="sans-serif">{n.name}</text>
                    <text x="456" y={n.y + 19} fill="#CBD5E1" fontSize="14.5" fontFamily="monospace">{n.sub}</text>
                  </g>
                );
              })}
              <rect x="14" y="142" width="194" height="156" rx="22" fill="rgba(8,14,28,0.98)" stroke={EMERALD} strokeWidth="2.8" />
              <text x="111" y="206" textAnchor="middle" fill={EMERALD} fontSize="28" fontWeight="900" fontFamily="sans-serif">{t.c6HubName}</text>
              <text x="111" y="238" textAnchor="middle" fill="#CBD5E1" fontSize="14.5" fontFamily="monospace">{t.c6HubSub}</text>
              <text x="111" y="268" textAnchor="middle" fill="#38BDF8" fontSize="13.5" fontFamily="monospace">{t.c6HubAddr}</text>
            </svg>
          </div>
        </div>
      </div>
    </ChapterShell>
  );
};

// ===========================================================================
// CH 07 (67–76s, 270f): Verified v1.0.0 Finale
// ===========================================================================
const Chapter07Finale = ({ t }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pLogo = spring({ frame: Math.max(0, frame - 10), fps, config: { damping: 16, stiffness: 130 } });
  const pRecap = spring({ frame: Math.max(0, frame - 34), fps, config: { damping: 18, stiffness: 140 } });
  const pCta = spring({ frame: Math.max(0, frame - 56), fps, config: { damping: 17, stiffness: 145 } });

  return (
    <ChapterShell accentA={EMERALD} accentB={C.cyan} accentC={VIOLET}>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'space-between', textAlign: 'center', padding: '18px 28px 10px' }}>
        {/* Top 4 Verified Engineering KPI Cards */}
        <div style={{ width: '100%', display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 20 }}>
          {t.c7Stats.map((st, idx) => {
            const p = spring({ frame: Math.max(0, frame - idx * 8), fps, config: { damping: 18, stiffness: 145 } });
            return (
              <div
                key={idx}
                style={{
                  position: 'relative',
                  overflow: 'hidden',
                  padding: '22px 18px',
                  borderRadius: 20,
                  background: 'linear-gradient(160deg, rgba(14,22,38,0.96), rgba(7,12,23,0.98))',
                  border: `1.5px solid ${st.c}99`,
                  boxShadow: `0 20px 48px rgba(0,0,0,0.58), 0 0 30px ${st.c}28`,
                  opacity: p,
                  transform: `translate3d(0, ${interpolate(p, [0, 1], [26, 0], clamp)}px, 0)`,
                }}
              >
                <SpecularSheen delay={idx * 18} period={110} opacity={0.18} />
                <div style={{ fontFamily: FONT_MONO, fontSize: 44, fontWeight: 900, color: st.c, textShadow: `0 0 24px ${st.c}55` }}>
                  <AnimatedCounter from={0} to={st.v} start={4 + idx * 8} duration={28} suffix={st.s} />
                </div>
                <div style={{ fontSize: 15.5, fontWeight: 700, color: C.soft, marginTop: 8 }}>{st.l}</div>
              </div>
            );
          })}
        </div>

        {/* Center Hero Emblem + Title + Complete Feature Recap Pills */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, opacity: pLogo, transform: `scale(${interpolate(pLogo, [0, 1], [0.9, 1], clamp)})` }}>
          <PointerEmblem size={102} spinRing />
          <div style={{ fontFamily: FONT_MONO, fontSize: 15.5, color: EMERALD, fontWeight: 800, letterSpacing: '0.12em' }}>{t.c7Eyebrow}</div>
          <div style={{ fontSize: 80, fontWeight: 900, letterSpacing: '-0.035em', lineHeight: 1.06, background: `linear-gradient(92deg, #FFFFFF 0%, ${EMERALD} 48%, ${C.cyan} 100%)`, WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', filter: 'drop-shadow(0 0 32px rgba(52,245,197,0.35))' }}>
            {t.c7Title}
          </div>
          <div style={{ fontSize: 22, color: C.soft, fontWeight: 600 }}>{t.c7Sub}</div>

          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 10, maxWidth: 1620, marginTop: 8, opacity: pRecap }}>
            {t.c7Recap.map((item) => (
              <span key={item} style={{ padding: '7px 15px', borderRadius: 999, background: 'rgba(15,23,42,0.9)', border: `1px solid ${C.cyan}66`, fontSize: 14.5, fontWeight: 700, color: '#E2E8F0', boxShadow: `0 0 16px ${C.cyan}18` }}>
                ✓ {item}
              </span>
            ))}
          </div>
        </div>

        {/* Bottom CTA Command + Repo URL */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, opacity: pCta, transform: `translateY(${interpolate(pCta, [0, 1], [20, 0], clamp)}px)` }}>
          <div style={{ position: 'relative', overflow: 'hidden', padding: '15px 38px', borderRadius: 16, background: 'rgba(8,14,26,0.97)', border: `2px solid ${EMERALD}`, boxShadow: `0 0 46px ${EMERALD}55`, fontFamily: FONT_MONO, fontSize: 24, fontWeight: 800, color: EMERALD }}>
            <SpecularSheen delay={12} period={90} opacity={0.28} />
            $ {t.c7Cta}
          </div>
          <div style={{ fontFamily: FONT_MONO, fontSize: 20, color: C.cyan, fontWeight: 700 }}>
            github.com/misakamikotoghr-5205/ZhiDian-Open  ·  Apache-2.0
          </div>
        </div>
      </div>
    </ChapterShell>
  );
};

// ===========================================================================
// Persistent Bottom 8-Chapter Progress Pill Bar
// ===========================================================================
const GlobalChapterBar = ({ chapters }) => {
  const frame = useCurrentFrame();
  const progress = interpolate(frame, [0, V1_TOTAL_FRAMES - 1], [0, 1], clamp);

  let cursor = 0;
  let active = 0;
  for (let i = 0; i < DURS.length; i++) {
    const start = cursor;
    const end = start + DURS[i] - (i < DURS.length - 1 ? T_OVERLAP : 0);
    if (frame >= start && frame < end) {
      active = i;
      break;
    }
    if (i === DURS.length - 1) active = i;
    cursor = end;
  }

  return (
    <div
      style={{
        position: 'absolute',
        zIndex: 30,
        left: 48,
        right: 48,
        bottom: 10,
        height: 36,
        display: 'flex',
        alignItems: 'center',
        gap: 14,
        pointerEvents: 'none',
        fontFamily: FONT_SANS,
      }}
    >
      <div style={{ display: 'flex', gap: 8, flex: 1 }}>
        {chapters.map((ch, i) => {
          const isCur = i === active;
          const isDone = i < active;
          return (
            <div key={ch.id} style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: isCur ? 800 : 600, color: isCur ? EMERALD : isDone ? C.soft : C.dim, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                <span style={{ fontFamily: FONT_MONO, marginRight: 4 }}>{ch.id}</span>
                {ch.name}
              </div>
              <div style={{ height: 3.5, borderRadius: 99, background: isCur ? EMERALD : isDone ? `${EMERALD}66` : 'rgba(148,163,184,0.22)', boxShadow: isCur ? `0 0 10px ${EMERALD}` : 'none' }} />
            </div>
          );
        })}
      </div>
      <div style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: C.soft, width: 88, textAlign: 'right', flexShrink: 0 }}>
        {Math.floor(frame / V1_FPS).toString().padStart(2, '0')}s / {Math.round(V1_TOTAL_FRAMES / V1_FPS)}s
      </div>
      <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, height: 3, background: 'rgba(255,255,255,0.06)' }}>
        <div style={{ width: `${progress * 100}%`, height: '100%', background: `linear-gradient(90deg, ${EMERALD}, ${C.cyan}, ${VIOLET})` }} />
      </div>
    </div>
  );
};

// ===========================================================================
// Master 8-Chapter 76.0s Composition (EN & ZH)
// ===========================================================================
export const ZhidianV1LaunchFilm = ({ locale = 'en' }) => {
  const isZh = locale === 'zh';
  const t = isZh ? COPY.zh : COPY.en;
  return (
    <AbsoluteFill style={{ backgroundColor: '#04070F' }}>
      <Audio src={staticFile(`${t.assetDir}/audio_trailer_76s.mp3`)} volume={1.0} />
      <TransitionSeries>
        <TransitionSeries.Sequence durationInFrames={DURS[0]}>
          <Chapter00Overview t={t} isZh={isZh} />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition presentation={wipe({ direction: 'from-right' })} timing={linearTiming({ durationInFrames: T_OVERLAP })} />

        <TransitionSeries.Sequence durationInFrames={DURS[1]}>
          <Chapter01LayersCU t={t} />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition presentation={slide({ direction: 'from-right' })} timing={springTiming({ config: { damping: 200 }, durationInFrames: T_OVERLAP })} />

        <TransitionSeries.Sequence durationInFrames={DURS[2]}>
          <Chapter02Organizer t={t} />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition presentation={wipe({ direction: 'from-left' })} timing={linearTiming({ durationInFrames: T_OVERLAP })} />

        <TransitionSeries.Sequence durationInFrames={DURS[3]}>
          <Chapter03AutoArchive t={t} />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition presentation={wipe({ direction: 'from-top' })} timing={linearTiming({ durationInFrames: T_OVERLAP })} />

        <TransitionSeries.Sequence durationInFrames={DURS[4]}>
          <Chapter04ImageStudio t={t} />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition presentation={slide({ direction: 'from-left' })} timing={springTiming({ config: { damping: 200 }, durationInFrames: T_OVERLAP })} />

        <TransitionSeries.Sequence durationInFrames={DURS[5]}>
          <Chapter05OfficeSkills t={t} />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition presentation={wipe({ direction: 'from-bottom' })} timing={linearTiming({ durationInFrames: T_OVERLAP })} />

        <TransitionSeries.Sequence durationInFrames={DURS[6]}>
          <Chapter06BenchMCP t={t} />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition presentation={fade()} timing={linearTiming({ durationInFrames: T_OVERLAP })} />

        <TransitionSeries.Sequence durationInFrames={DURS[7]}>
          <Chapter07Finale t={t} />
        </TransitionSeries.Sequence>
      </TransitionSeries>

      <GlobalChapterBar chapters={t.chapters} />
    </AbsoluteFill>
  );
};
