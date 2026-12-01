import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Easing,
  Img,
  interpolate,
  Sequence,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { FONT_MONO, FONT_SANS } from './theme.jsx';

export const CINEMA_FPS = 30;
export const CINEMA_TOTAL_FRAMES = 2250; // 75.0s exact sync with audio_cinema_75s.mp3

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' };
const easeOut = Easing.out(Easing.cubic);
const easeInOut = Easing.inOut(Easing.cubic);

const EMERALD = '#34F5C5';
const CYAN = '#38BDF8';
const VIOLET = '#A78BFA';
const ROSE = '#FB7185';
const AMBER = '#F59E0B';
const CRIMSON = '#EF4444';

// ===========================================================================
// Bilingual Feature-First Screenplay Copy (100% Pure Language, Zero Bug/Dev Jargon)
// ===========================================================================
const SCRIPT = {
  zh: {
    assetDir: 'v1-live-zh',
    s1BgSheet: 'Q4财务报表.xlsx',
    s1BgDoc: '合作合同_v2.docx',
    s1ChatTitle: '传统 AI Agent 聊天窗口',
    s1ChatBadge: '云端对话侧边栏',
    s1UploadPopup: '正在上传机密文件 48 MB… 12%',
    s1PromptLeak: '> 请读取 C:\\桌面\\Q4财务最终版_v3.xlsx，对照汇报稿第 3 节并…',
    s1ErrToast: '文件超限 · 请复制完整路径并反复粘贴提示词',
    s1ComposerPlaceholder: '继续输入 300 字上下文说明并手动切窗…',
    s1SendBtn: '发送 ↑',
    s1SubPain: '别再伺候臃肿的 AI 聊天窗了',
    s1SubTrash: '直接扔进垃圾桶',
    s1HeroLine: '扔掉聊天框。按 F8，把 Agent 融进鼠标。',
    s2Layer1: 'Layer #1 · 计算器（前景遮挡）',
    s2Layer2: 'Layer #2 · 代码编辑器（底层穿透）',
    s2Cmd: '把版本号更新为 1.2.0 并保存',
    s2Saved: '✓ 已保存',
    s2SkillChip: '✦ 存为技能：一键发版',
    s2PhysMouse: '物理鼠标全程自由',
    s2SubA: '穿透遮挡窗口 · 一句话直控 · 存为可复用技能',
    s2MailHeader: '群发邮件确认 · 收件人：全部 1,248 位客户',
    s2DangerBtn: '群发全部客户',
    s2EscPill: '按 Esc / 轻移 24px 急停',
    s2ShieldBadge: '已急停 · 高危操作需人工确认',
    s2SubB: '微移鼠标 24px 或按 Esc，毫秒级硬件急停',
    s3FileNames: ['产品规划.docx', '财务报表.xlsx', '合作方案.pdf', '主视觉.png'],
    s3PptTitle: 'Q4 战略发布蓝图',
    s3Themes: ['极光深蓝', '翡翠科技', '琥珀暖金', '星云紫韵', '极简象牙', '石墨商务', '珊瑚活力', '午夜松青'],
    s3ChartEdit: '双击数值实时联动 · 原生可编辑图表',
    s3SubPpt: '一框多文档直出 PPT · 8 套主题 · 原生可编辑图表',
    s3SheetTitle: 'Q4 财务活公式分析',
    s3SheetRows: ['Q1 营收', 'Q2 营收', 'Q3 营收', 'Q4 营收', '总计  =SUM(B2:B5)'],
    s3SheetChartLbl: '实时 KPI 与动态图表',
    s3SheetUndo: '↺ 撤销筛选',
    s3SheetSub: '真活公式表格分析 · 实时重算 · 随时可撤销',
    s3Cross1: '@1 财务报表.xlsx',
    s3Cross2: '@2 高管汇报.docx',
    s3CrossMetric: 'Q4 实际净利润（万元）',
    s3CrossYoY: '✓ =SUM(C2:C4) · 同比 +55.1%',
    s3CrossDraft: '第三节 · 汇报草稿段落',
    s3CrossDraftP1: '本季度核心业务保持高速增长，实绩净利润录得',
    s3CrossDiff: '少计 -45.0 万',
    s3CrossSub: '@1 / @2 双窗交叉核对 · 错数一秒指出来',
    s3RedFiles: '采购合同_v1.docx  →  采购合同_v2.docx',
    s3RedClause1: '第三条 · 违约金上限：',
    s3RedClause2: '第七条 · 付款结算账期：',
    s3RedClause2Old: '30 天',
    s3RedClause2New: '→ 15 天',
    s3RedHigh: '高危 · 违约金暴涨 3 倍 (5% → 15%)',
    s3RedMed: '中危 · 账期腰斩 (30 天 → 15 天)',
    s3RedLow: '低危 · 附件编号措辞微调',
    s3RedOut1: '导出红线评审报告',
    s3RedOut2: '一键生成评审 PPT',
    s3RedSub: '合同红线风险分级 · 直出报告与评审 PPT',
    s4RmbgBadge: '离线智能抠图 · 秒换极光背景',
    s4UpBadge: '离线真 4× 超分重建 · 2.5× 细节放大镜',
    s4InpaintBadge: '智能去水印 · 无痕还原实景',
    s4InsertPpt: '✦ 一键插入当前 PPT',
    s4PptBullets: ['高海拔生态实景视觉无水印直出', '本地离线重建 4K 细节，素材零外传', '一键插入当前演示文稿对应版面'],
    s4PhotoSub: '离线抠图 · 真 4× 超分 · 去水印 · 一键插入 PPT',
    s4OrgModes: ['按分类', '按项目', '按日期', '自定义'],
    s4OrgFolders: ['合同协议', '财务报表', '产品文档', '设计素材'],
    s4OrgFiles: ['合同_v2.pdf', 'Q4报表.xlsx', '规划稿.docx', '主图.png', '补充协议.pdf', '预算表.xlsx', '周报.docx', '海报.png'],
    s4OrgUndo: '↺ 一键撤销还原',
    s4OrgSub: 'F8 四模式磁吸整理 · 随时一键撤销',
    s4ArchToggle: '自动归档记忆中枢',
    s4ArchToast: '关闭文档 8 秒 · 已静默归档到本地记忆',
    s4ArchSearch: '搜索：Q4 复盘',
    s4ArchDocs: ['Q4产品发布规划.docx', 'Q4经营财务报表.xlsx', '本周研发复盘.md'],
    s4ArchBtn: '✦ 一键生成周报 PPT',
    s4ArchDeckName: '✓ 本周工作周报.pptx',
    s4ArchSlideTitle: '本周工作复盘与下周计划',
    s4ArchSub: '关闭文档自动归档 · 秒搜历史 · 一键出周报 PPT',
    s5Airplane: '飞行模式 · 已断网',
    s5LocalOk: '本地 Qwen3.5 4B/9B 满血运行 · 0 字节云端上传',
    s5Win1Title: 'Windows 11 空间桌面',
    s5Win1Locked: '底层 Layer #2 已锁定 ✓',
    s5Win1Sub: 'F8 集成鼠标 · 7 大本地工坊',
    s5Win2Title: 'macOS / Linux 浏览器试玩',
    s5Win2Tabs: ['PPT', '表格', '红线', '修图', '操控', '整理', '归档'],
    s5Win2Sub: '免显卡 15 秒体验全部 7 大工坊',
    s5Win3Title: 'Claude Code · Cursor · Hermes',
    s5Win3Sub: '无头 MCP 协议 + 纯 Python 插件',
    s5SubEco: '断网照样满血跑 · 15 秒免显卡试玩 · 开放 MCP / Hermes',
    s5EndTitle: '指点 ZhiDian v1.2',
    s5EndHero: '扔掉聊天框，让鼠标直接成为你的本地 AI Agent。',
    s5Trust: 'Apache-2.0 开源 · 100% 本地离线 · github.com/misakamikotoghr-5205/ZhiDian-Open',
  },
  en: {
    assetDir: 'v1-live-en',
    s1BgSheet: 'Q4_Financials.xlsx',
    s1BgDoc: 'Contract_v2.docx',
    s1ChatTitle: 'Traditional AI Agent Chat Window',
    s1ChatBadge: 'CLOUD CHAT SIDEBAR',
    s1UploadPopup: 'Uploading confidential.pdf (48 MB)… 12%',
    s1PromptLeak: '> Please read C:\\Desktop\\Q4_Final_v3.xlsx, compare with Word p.3, then…',
    s1ErrToast: 'File Too Large · Copy Full Path & Paste Prompt Again',
    s1ComposerPlaceholder: 'Write a 300-word context prompt and Alt-Tab back…',
    s1SendBtn: 'Send ↑',
    s1SubPain: 'Stop babysitting clunky AI chat windows',
    s1SubTrash: 'Throw it straight in the trash',
    s1HeroLine: 'Ditch the chat box. Press F8. Your cursor IS the Agent.',
    s2Layer1: 'Layer #1 · Calculator (Occluding)',
    s2Layer2: 'Layer #2 · Code Editor (Penetrated)',
    s2Cmd: 'bump version to 1.2.0 and save',
    s2Saved: '✓ Saved',
    s2SkillChip: '✦ Saved Skill: One-Click Release',
    s2PhysMouse: 'Physical Mouse Stays Free',
    s2SubA: 'See through occluded windows · Type once · Save reusable Skill',
    s2MailHeader: 'Bulk Send Confirmation · To: All 1,248 Clients',
    s2DangerBtn: 'Send All Clients',
    s2EscPill: 'Press Esc / Nudge 24px',
    s2ShieldBadge: 'ABORTED · High-Risk Awaits Approval',
    s2SubB: 'Nudge 24px or tap Esc — instant hardware kill-switch',
    s3FileNames: ['Strategy.docx', 'Q4_Sheet.xlsx', 'Proposal.pdf', 'Hero.png'],
    s3PptTitle: 'Q4 Flagship Launch Deck',
    s3Themes: ['Aurora Navy', 'Emerald Tech', 'Amber Gold', 'Nebula Violet', 'Ivory Minimal', 'Graphite Pro', 'Coral Studio', 'Midnight Pine'],
    s3ChartEdit: 'Double-click to edit live · Native editable charts',
    s3SubPpt: 'Frame desktop files → PPT Blueprint · 8 Themes · Editable Charts',
    s3SheetTitle: 'Live-Formula Sheet Studio',
    s3SheetRows: ['Q1 Revenue', 'Q2 Revenue', 'Q3 Revenue', 'Q4 Revenue', 'Total  =SUM(B2:B5)'],
    s3SheetChartLbl: 'LIVE KPI & INTERACTIVE CHART',
    s3SheetUndo: '↺ Undo Filter',
    s3SheetSub: 'Real live-formula spreadsheets · Instant charts · 1-Click Undo',
    s3Cross1: '@1 Q4_Financials.xlsx',
    s3Cross2: '@2 Executive_Brief.docx',
    s3CrossMetric: 'Q4 Net Profit ($M)',
    s3CrossYoY: '✓ =SUM(C2:C4) · +55.1% YoY',
    s3CrossDraft: 'Section 3 · Executive Draft',
    s3CrossDraftP1: 'Core revenue grew strongly; Q4 net profit reached',
    s3CrossDiff: '-$45.0M Discrepancy',
    s3CrossSub: '@1 / @2 dual-window audit · Spots errors in a second',
    s3RedFiles: 'Agreement_v1.docx  →  Agreement_v2.docx',
    s3RedClause1: 'Clause 3 · Liquidated Damages:',
    s3RedClause2: 'Clause 7 · Payment Terms:',
    s3RedClause2Old: '30d',
    s3RedClause2New: '→ 15d',
    s3RedHigh: 'HIGH · Damages tripled (5% → 15%)',
    s3RedMed: 'MED · Terms halved (30d → 15d)',
    s3RedLow: 'LOW · Appendix numbering edit',
    s3RedOut1: 'Export Redline Report',
    s3RedOut2: '1-Click Review PPT',
    s3RedSub: 'Instant clause risk triage · Export reports & review decks',
    s4RmbgBadge: 'Offline AI Cutout · Instant Aurora Backdrop',
    s4UpBadge: 'Offline True 4× Super-Res · 2.5× Optical Loupe',
    s4InpaintBadge: 'Offline Watermark Removal · Spotless Restore',
    s4InsertPpt: '✦ Insert into Current PPT',
    s4PptBullets: ['Clean alpine hero shot, watermark-free', '4K detail rebuilt 100% locally offline', 'Docked straight into the active slide'],
    s4PhotoSub: 'Offline Cutout · True 4× Upscale · De-Watermark · Insert to PPT',
    s4OrgModes: ['By Type', 'By Project', 'By Date', 'Custom'],
    s4OrgFolders: ['Contracts', 'Finance', 'Docs', 'Media'],
    s4OrgFiles: ['Deal_v2.pdf', 'Q4_Sheet.xlsx', 'Plan.docx', 'Hero.png', 'NDA.pdf', 'Budget.xlsx', 'Notes.docx', 'Cover.png'],
    s4OrgUndo: '↺ 1-Click Undo Rollback',
    s4OrgSub: 'F8 4-mode magnetic file sort · Instant rollback anytime',
    s4ArchToggle: 'Auto-Archive Memory Hub',
    s4ArchToast: 'Doc closed 8s → Silently indexed to local memory',
    s4ArchSearch: 'Search: Q4 Review',
    s4ArchDocs: ['Q4_Launch_Plan.docx', 'Q4_Financials.xlsx', 'Weekly_Notes.md'],
    s4ArchBtn: '✦ Build Weekly Digest PPT',
    s4ArchDeckName: '✓ Weekly_Digest.pptx',
    s4ArchSlideTitle: 'Weekly Recap & Next Priorities',
    s4ArchSub: 'Auto-archive on close · Instant search · 1-Click Weekly PPT',
    s5Airplane: 'Airplane Mode · Offline',
    s5LocalOk: 'Local Qwen3.5 4B/9B Full Speed · 0 Bytes Uploaded',
    s5Win1Title: 'Windows 11 Spatial Desktop',
    s5Win1Locked: 'Layer #2 Locked ✓',
    s5Win1Sub: 'F8 Cursor Agent · 7 Local Studios',
    s5Win2Title: 'macOS / Linux Browser Demo',
    s5Win2Tabs: ['PPT', 'Sheet', 'Redline', 'Image', 'CU', 'Sort', 'Archive'],
    s5Win2Sub: 'Try all 7 studios in 15s · Zero GPU',
    s5Win3Title: 'Claude Code · Cursor · Hermes',
    s5Win3Sub: 'Headless MCP Server + Python Plugin',
    s5SubEco: 'Works in Airplane Mode · 15s Zero-GPU Demo · Open MCP & Hermes',
    s5EndTitle: 'ZhiDian v1.2',
    s5EndHero: 'Trash the chat box. Turn your cursor into a local AI Agent.',
    s5Trust: 'Apache-2.0 Open Source · 100% Offline · github.com/misakamikotoghr-5205/ZhiDian-Open',
  },
};

// ===========================================================================
// Crisp Custom Inline SVG Icons (ZERO Raw Windows Emojis Anywhere!)
// ===========================================================================
const FolderSVG = ({ color = EMERALD, size = 40 }) => (
  <svg width={size} height={size} viewBox="0 0 36 32" style={{ filter: `drop-shadow(0 0 10px ${color}66)` }}>
    <path d="M2 7 C2 4.8 3.8 3 6 3 L13 3 L16 7 L30 7 C32.2 7 34 8.8 34 11 L34 26 C34 28.2 32.2 30 30 30 L6 30 C3.8 30 2 28.2 2 26 Z" fill={`${color}30`} stroke={color} strokeWidth="2.4" />
  </svg>
);

const FileIconSVG = ({ color = CYAN, size = 28 }) => (
  <svg width={size} height={size} viewBox="0 0 28 32">
    <path d="M4 2 L18 2 L24 8 L24 30 L4 30 Z" fill={`${color}24`} stroke={color} strokeWidth="2.2" strokeLinejoin="round" />
    <path d="M18 2 L18 8 L24 8" fill="none" stroke={color} strokeWidth="2" />
    <line x1="8" y1="15" x2="20" y2="15" stroke={color} strokeWidth="2" strokeLinecap="round" />
    <line x1="8" y1="21" x2="16" y2="21" stroke={color} strokeWidth="2" strokeLinecap="round" />
  </svg>
);

const SearchSVG = ({ color = CYAN, size = 22 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round">
    <circle cx="10.5" cy="10.5" r="7" />
    <line x1="16" y1="16" x2="21.5" y2="21.5" />
  </svg>
);

const PlaneSVG = ({ color = AMBER, size = 28 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
    <path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z" />
  </svg>
);

const ChartIconSVG = ({ color = EMERALD, size = 30 }) => (
  <svg width={size} height={size} viewBox="0 0 28 28" fill="none">
    <rect x="3" y="14" width="5" height="11" rx="1.5" fill={CYAN} />
    <rect x="11.5" y="9" width="5" height="16" rx="1.5" fill={VIOLET} />
    <rect x="20" y="4" width="5" height="21" rx="1.5" fill={color} />
  </svg>
);

const CheckBoxSVG = ({ color = EMERALD, size = 22 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <rect x="2" y="2" width="20" height="20" rx="5" fill={`${color}28`} stroke={color} strokeWidth="2.2" />
    <path d="M6.5 12.2 L10.2 15.8 L17.5 8.2" stroke={color} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const TrashBin3D = ({ openAngle = 0, glowing = false, scale = 1 }) => (
  <svg width={240 * scale} height={270 * scale} viewBox="0 0 240 270" style={{ filter: glowing ? `drop-shadow(0 0 46px ${EMERALD}AA)` : 'drop-shadow(0 30px 54px rgba(0,0,0,0.88))' }}>
    <defs>
      <linearGradient id="binMetal" x1="0" y1="0" x2="1" y2="0.4">
        <stop offset="0%" stopColor="#334155" />
        <stop offset="35%" stopColor="#1E293B" />
        <stop offset="72%" stopColor="#0F172A" />
        <stop offset="100%" stopColor="#1E293B" />
      </linearGradient>
      <linearGradient id="binLid" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#475569" />
        <stop offset="50%" stopColor="#1E293B" />
        <stop offset="100%" stopColor="#334155" />
      </linearGradient>
    </defs>
    {/* Dark inner cavity oval */}
    <ellipse cx="120" cy="86" rx="76" ry="15" fill={glowing ? '#064E3B' : '#020617'} stroke={glowing ? EMERALD : '#475569'} strokeWidth="3" />
    {/* Hinged 3D Metallic Lid (pivots cleanly UPWARD around top-right hinge!) */}
    <g style={{ transformOrigin: '196px 80px', transform: `rotate(${openAngle}deg)` }}>
      <ellipse cx="120" cy="76" rx="82" ry="14" fill="url(#binLid)" stroke={glowing ? EMERALD : '#94A3B8'} strokeWidth="3" />
      <rect x="92" y="54" width="56" height="16" rx="8" fill="#1E293B" stroke={glowing ? EMERALD : '#94A3B8'} strokeWidth="3" />
    </g>
    {/* Tapered 3D Cylindrical Metallic Body */}
    <path d="M 44 86 L 62 246 C 64 256 176 256 178 246 L 196 86 C 196 96 44 96 44 86 Z" fill="url(#binMetal)" stroke={glowing ? EMERALD : '#64748B'} strokeWidth="3" />
    {/* Glowing emerald core seam after slam */}
    {glowing && <ellipse cx="120" cy="88" rx="68" ry="8" fill={EMERALD} opacity="0.88" />}
    {/* Subtle vertical metallic ribs */}
    <line x1="84" y1="114" x2="92" y2="232" stroke={glowing ? `${EMERALD}88` : 'rgba(148,163,184,0.35)'} strokeWidth="5" strokeLinecap="round" />
    <line x1="120" y1="116" x2="120" y2="236" stroke={glowing ? `${EMERALD}AA` : 'rgba(148,163,184,0.45)'} strokeWidth="5" strokeLinecap="round" />
    <line x1="156" y1="114" x2="148" y2="232" stroke={glowing ? `${EMERALD}88` : 'rgba(148,163,184,0.35)'} strokeWidth="5" strokeLinecap="round" />
  </svg>
);

// ===========================================================================
// Unified Obsidian Studio Stage (100% Rock-Solid — ZERO Screen Shake, ZERO Spin!)
// ===========================================================================
const SMOOTH_SPRING = { damping: 200, stiffness: 120, overshootClamping: true };

const CinemaStage = ({ a = EMERALD, b = CYAN, danger = 0, children }) => (
  <AbsoluteFill style={{ backgroundColor: '#03060E', overflow: 'hidden', fontFamily: FONT_SANS, color: '#F8FAFC' }}>
    <div style={{ position: 'absolute', inset: -220, background: danger > 0.08 ? `radial-gradient(circle at 50% 42%, rgba(239,68,68,${0.22 * danger}), transparent 54%), radial-gradient(circle at 18% 82%, ${b}14, transparent 48%)` : `radial-gradient(circle at 22% 18%, ${a}24, transparent 48%), radial-gradient(circle at 80% 78%, ${b}1E, transparent 50%)`, filter: 'blur(26px)' }} />
    <div style={{ position: 'absolute', left: -300, right: -300, bottom: -240, height: 500, transformOrigin: '50% 100%', transform: 'perspective(900px) rotateX(68deg)', backgroundImage: `linear-gradient(${danger > 0.3 ? CRIMSON : a}18 1px, transparent 1px), linear-gradient(90deg, ${b}14 1px, transparent 1px)`, backgroundSize: '72px 72px', maskImage: 'linear-gradient(to top, rgba(0,0,0,0.75) 0%, transparent 90%)', WebkitMaskImage: 'linear-gradient(to top, rgba(0,0,0,0.75) 0%, transparent 90%)', pointerEvents: 'none' }} />
    <AbsoluteFill>{children}</AbsoluteFill>
    <div style={{ position: 'absolute', inset: 0, background: danger > 0.1 ? `radial-gradient(ellipse at 50% 50%, transparent 46%, rgba(127,29,29,${0.40 * danger}) 100%)` : 'radial-gradient(ellipse at 50% 50%, transparent 56%, rgba(2,4,10,0.72) 100%)', pointerEvents: 'none' }} />
  </AbsoluteFill>
);

const CinemaCaption = ({ text, accent = EMERALD, enter = 0, exit = 999 }) => {
  const frame = useCurrentFrame();
  const opIn = interpolate(frame, [enter, enter + 10], [0, 1], clamp);
  const opOut = interpolate(frame, [exit - 8, exit], [1, 0], clamp);
  const y = interpolate(frame, [enter, enter + 12], [16, 0], { ...clamp, easing: easeOut });
  const opacity = opIn * opOut;
  if (opacity <= 0.01) return null;
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, bottom: 32, display: 'flex', justifyContent: 'center', zIndex: 70, opacity, transform: `translate3d(0, ${y}px, 0)`, pointerEvents: 'none' }}>
      <div style={{ padding: '11px 32px', borderRadius: 999, background: 'rgba(4,8,18,0.9)', border: `1.5px solid ${accent}88`, boxShadow: `0 16px 44px rgba(0,0,0,0.8), 0 0 28px ${accent}24`, fontSize: 26, fontWeight: 800, color: '#F8FAFC' }}>
        {text}
      </div>
    </div>
  );
};

const CursorSVG = ({ color = '#FFFFFF', glow = '#FFFFFF', size = 36 }) => (
  <svg width={size} height={size} viewBox="0 0 28 28" style={{ filter: `drop-shadow(0 0 12px ${glow})` }}>
    <path d="M5 3 L23 13 L14.5 15.8 L11.5 24 Z" fill={color} stroke="#03060E" strokeWidth="1.8" />
  </svg>
);

const PointerEmblem = ({ size = 122 }) => (
  <div style={{ position: 'relative', width: size, height: size, display: 'grid', placeItems: 'center' }}>
    <div style={{ position: 'absolute', inset: -16, borderRadius: size * 0.34, background: `linear-gradient(135deg, ${EMERALD}, ${CYAN}, ${VIOLET})`, filter: 'blur(18px)', opacity: 0.65 }} />
    <div style={{ position: 'relative', width: size, height: size, borderRadius: size * 0.28, background: 'linear-gradient(145deg, #0D162B, #050914)', border: `2.5px solid ${EMERALD}`, display: 'grid', placeItems: 'center', boxShadow: `0 24px 60px rgba(0,0,0,0.82), inset 0 0 26px ${EMERALD}22` }}>
      <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 40 40">
        <defs>
          <linearGradient id="zdFinG2" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={EMERALD} />
            <stop offset="100%" stopColor={CYAN} />
          </linearGradient>
        </defs>
        <path d="M9 6 L33 18 L21.5 21.5 L17.5 33.5 Z" fill="url(#zdFinG2)" />
        <circle cx="29.5" cy="29.5" r="4.2" fill={EMERALD} />
      </svg>
    </div>
  </div>
);

// ===========================================================================
// ACT 1 (0–285f · 00:00–00:09.5): BLOATED AGENT CHAT -> SHADED 3D TRASH SLAM -> FORGE F8 CURSOR!
// ===========================================================================
const Act1TrashToCursor = ({ t }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const grabP = interpolate(frame, [56, 68], [0, 1], { ...clamp, easing: easeInOut });
  const throwP = interpolate(frame, [68, 102], [0, 1], { ...clamp, easing: easeInOut });
  const inBin = frame >= 102;
  const binRise = spring({ frame: Math.max(0, frame - 50), fps, config: SMOOTH_SPRING });
  const lidOpen = frame >= 66 && frame < 105 ? interpolate(frame, [66, 84], [0, 62], { ...clamp, easing: easeOut }) : 0;
  const slamRingR = interpolate(frame, [102, 138], [40, 1100], { ...clamp, easing: easeOut });
  const slamRingOp = interpolate(frame, [102, 138], [0.85, 0], clamp);

  const forgeP = interpolate(frame, [132, 186], [0, 1], { ...clamp, easing: easeInOut });
  const forged = frame >= 186;
  const forgePop = spring({ frame: Math.max(0, frame - 186), fps, config: SMOOTH_SPRING });
  const binFadeOut = interpolate(frame, [176, 198], [1, 0], clamp);

  const chatDx = interpolate(throwP, [0, 1], [0, 1060], clamp) - grabP * (1 - throwP) * 20;
  const chatDy = interpolate(throwP, [0, 1], [0, 480], clamp) - Math.sin(throwP * Math.PI) * 190;
  const chatScale = interpolate(throwP, [0, 0.72, 1], [1, 0.44, 0.16], clamp);
  const chatRot = interpolate(throwP, [0, 1], [0, 18], clamp);

  const dragCurX = frame < 56 ? interpolate(frame, [36, 56], [1560, 740], { ...clamp, easing: easeOut }) : 340 + chatDx + 280 * chatScale;
  const dragCurY = frame < 56 ? interpolate(frame, [36, 56], [860, 174], { ...clamp, easing: easeOut }) : 140 + chatDy + 26 * chatScale;

  return (
    <CinemaStage a={inBin ? EMERALD : CRIMSON} b={CYAN} danger={inBin ? 0 : 0.65}>
      {!forged && (
        <AbsoluteFill style={{ opacity: 0.36 * binFadeOut }}>
          <div style={{ position: 'absolute', left: 110, top: 170, width: 580, height: 390, borderRadius: 20, background: 'rgba(15,23,42,0.9)', border: '1.5px solid rgba(148,163,184,0.28)', padding: 24 }}>
            <div style={{ fontFamily: FONT_MONO, fontSize: 16, color: '#94A3B8' }}>{t.s1BgSheet}</div>
            <div style={{ marginTop: 22, display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 12 }}>
              {Array.from({ length: 9 }).map((_, i) => <div key={i} style={{ height: 38, borderRadius: 8, background: 'rgba(51,65,85,0.45)' }} />)}
            </div>
          </div>
          <div style={{ position: 'absolute', right: 140, top: 200, width: 520, height: 360, borderRadius: 20, background: 'rgba(15,23,42,0.9)', border: '1.5px solid rgba(148,163,184,0.28)', padding: 24 }}>
            <div style={{ fontFamily: FONT_MONO, fontSize: 16, color: '#94A3B8' }}>{t.s1BgDoc}</div>
            <div style={{ marginTop: 24, display: 'flex', flexDirection: 'column', gap: 14 }}>
              {[90, 75, 84, 60, 88].map((w, i) => <div key={i} style={{ height: 14, width: `${w}%`, borderRadius: 6, background: 'rgba(71,85,105,0.45)' }} />)}
            </div>
          </div>
        </AbsoluteFill>
      )}

      {/* Full Bloated AI Agent Chat Window (GPU Smooth translate3d, ZERO Jitter!) */}
      {!inBin && (
        <div style={{ position: 'absolute', left: 340, top: 140, width: 1120, height: 670, borderRadius: 26, background: 'linear-gradient(160deg, rgba(24,28,42,0.98), rgba(12,15,26,0.99))', border: `3px solid ${throwP > 0.1 ? ROSE : '#64748B'}`, boxShadow: '0 40px 100px rgba(0,0,0,0.88)', transformOrigin: 'center center', transform: `translate3d(${chatDx}px, ${chatDy}px, 0) scale(${chatScale}) rotate(${chatRot}deg)`, overflow: 'hidden', zIndex: 25, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <div style={{ height: 58, padding: '0 24px', background: '#1E2436', borderBottom: '1px solid rgba(148,163,184,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{ width: 14, height: 14, borderRadius: '50%', background: '#EF4444' }} />
                <span style={{ width: 14, height: 14, borderRadius: '50%', background: '#F59E0B' }} />
                <span style={{ width: 14, height: 14, borderRadius: '50%', background: '#64748B' }} />
                <span style={{ fontFamily: FONT_MONO, fontSize: 20, fontWeight: 900, color: '#CBD5E1', marginLeft: 10 }}>{t.s1ChatTitle}</span>
              </div>
              <span style={{ fontFamily: FONT_MONO, fontSize: 16, color: ROSE, fontWeight: 800 }}>{t.s1ChatBadge}</span>
            </div>
            <div style={{ padding: '28px 34px', display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div style={{ padding: '18px 24px', borderRadius: 16, background: 'rgba(51,65,85,0.45)', border: '2px dashed #94A3B8', fontFamily: FONT_MONO, fontSize: 22, color: '#E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>↑ {t.s1UploadPopup}</span>
                <div style={{ width: 140, height: 10, borderRadius: 99, background: '#0F172A', overflow: 'hidden' }}>
                  <div style={{ width: '24%', height: '100%', background: AMBER }} />
                </div>
              </div>
              <div style={{ padding: '18px 24px', borderRadius: 16, background: 'rgba(15,23,42,0.88)', border: '1px solid rgba(148,163,184,0.25)', fontFamily: FONT_MONO, fontSize: 19, color: '#94A3B8', lineHeight: 1.65 }}>
                {t.s1PromptLeak}
              </div>
              <div style={{ padding: '18px 24px', borderRadius: 16, background: 'rgba(127,29,29,0.92)', border: `2.5px solid ${CRIMSON}`, fontFamily: FONT_MONO, fontSize: 22, fontWeight: 900, color: '#FECACA', opacity: interpolate(frame, [16, 24], [0, 1], clamp) }}>
                ! {t.s1ErrToast}
              </div>
            </div>
          </div>
          {/* Clunky Bottom Chat Composer */}
          <div style={{ padding: '18px 34px 26px', borderTop: '1px solid rgba(148,163,184,0.18)', background: 'rgba(15,23,42,0.85)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 18 }}>
            <div style={{ flex: 1, padding: '16px 22px', borderRadius: 14, background: '#070B14', border: '1.5px solid rgba(148,163,184,0.3)', fontFamily: FONT_MONO, fontSize: 19, color: '#64748B' }}>
              {t.s1ComposerPlaceholder}
            </div>
            <div style={{ padding: '16px 28px', borderRadius: 14, background: '#334155', fontFamily: FONT_MONO, fontSize: 20, fontWeight: 900, color: '#94A3B8' }}>
              {t.s1SendBtn}
            </div>
          </div>
          {throwP > 0.12 && (
            <svg width="1120" height="670" style={{ position: 'absolute', inset: 0, opacity: Math.min(1, throwP * 1.4) }}>
              <line x1="120" y1="0" x2="880" y2="670" stroke="rgba(255,255,255,0.45)" strokeWidth="4" />
              <line x1="940" y1="0" x2="220" y2="670" stroke="rgba(255,255,255,0.4)" strokeWidth="4" />
              <line x1="0" y1="320" x2="1120" y2="280" stroke="rgba(251,113,133,0.65)" strokeWidth="5" />
            </svg>
          )}
        </div>
      )}

      {!inBin && frame >= 36 && (
        <div style={{ position: 'absolute', left: 0, top: 0, transform: `translate3d(${dragCurX}px, ${dragCurY}px, 0)`, zIndex: 45 }}>
          <CursorSVG color="#FFFFFF" glow="#FFFFFF" size={44} />
        </div>
      )}

      {/* Upgraded Shaded 3D Metallic Trash Bin (100% Rock-Solid — ZERO Wobble!) */}
      {binRise > 0.01 && binFadeOut > 0.01 && (
        <div style={{ position: 'absolute', right: 168, bottom: 118, opacity: binRise * binFadeOut, transform: `translate3d(0, ${interpolate(binRise, [0, 1], [160, 0], clamp)}px, 0)`, zIndex: 35 }}>
          {inBin && (
            <div style={{ position: 'absolute', left: 120 - slamRingR / 2, top: 90 - slamRingR / 2, width: slamRingR, height: slamRingR, borderRadius: '50%', border: `5px solid ${EMERALD}`, boxShadow: `0 0 54px ${EMERALD}`, opacity: slamRingOp, pointerEvents: 'none' }} />
          )}
          <TrashBin3D openAngle={lidOpen} glowing={inBin} />
        </div>
      )}

      {/* Helical Energy Vortex Forging the F8 Cursor */}
      {frame >= 130 && frame < 204 && (
        <svg width="1920" height="1080" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 42 }}>
          {Array.from({ length: 14 }).map((_, i) => {
            const p = interpolate(forgeP, [i * 0.03, Math.min(1, 0.55 + i * 0.03)], [0, 1], clamp);
            const sx = 1630 + Math.cos(i) * 40;
            const sy = 720;
            const angle = p * Math.PI * 3.5 + i * 0.6;
            const rad = (1 - p) * 140;
            const x = interpolate(p, [0, 1], [sx, 960], clamp) + Math.cos(angle) * rad;
            const y = interpolate(p, [0, 1], [sy, 440], clamp) + Math.sin(angle) * rad * 0.55;
            const col = i % 2 === 0 ? EMERALD : CYAN;
            return <circle key={i} cx={x} cy={y} r={6 + (i % 3) * 3} fill={col} opacity={Math.sin(p * Math.PI)} style={{ filter: `drop-shadow(0 0 14px ${col})` }} />;
          })}
        </svg>
      )}

      {forged && (
        <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', gap: 36, opacity: forgePop, transform: `scale(${interpolate(forgePop, [0, 1], [0.92, 1], clamp)})` }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 28 }}>
            <div style={{ position: 'relative', width: 220, height: 220, display: 'grid', placeItems: 'center' }}>
              <div style={{ position: 'absolute', inset: 0, borderRadius: '50%', border: `2.5px dashed ${EMERALD}`, boxShadow: `0 0 42px ${EMERALD}44` }} />
              <div style={{ position: 'absolute', inset: 22, borderRadius: '50%', border: `2px solid ${CYAN}88` }} />
              <PointerEmblem size={130} />
            </div>
            <div style={{ padding: '14px 28px', borderRadius: 20, background: 'linear-gradient(180deg, #1E3254, #0A1326)', border: `3px solid ${EMERALD}`, boxShadow: `0 10px 0 #052620, 0 0 54px ${EMERALD}66`, fontFamily: FONT_MONO, fontSize: 54, fontWeight: 900, color: EMERALD }}>
              F8
            </div>
          </div>
          <div style={{ fontSize: 64, fontWeight: 900, letterSpacing: '-0.02em', textAlign: 'center', maxWidth: 1520, background: `linear-gradient(92deg, #FFFFFF, ${EMERALD}, ${CYAN})`, WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', filter: 'drop-shadow(0 0 32px rgba(52,245,197,0.35))' }}>
            {t.s1HeroLine}
          </div>
        </AbsoluteFill>
      )}

      <CinemaCaption text={t.s1SubPain} accent={CRIMSON} enter={2} exit={56} />
      <CinemaCaption text={t.s1SubTrash} accent={AMBER} enter={58} exit={130} />
    </CinemaStage>
  );
};

// ===========================================================================
// ACT 2 (285–675f): 3D Occluded Penetration (Clean Arc!) + 24px Curved Energy Shield (Real Mail UI!)
// ===========================================================================
const Act2SpatialControl = ({ t }) => {
  const frame = useCurrentFrame(); // 0..390f
  const { fps } = useVideoConfig();

  const peel = interpolate(frame, [28, 86], [0, 1], { ...clamp, easing: easeInOut });
  const nlChars = Math.floor(interpolate(frame, [60, 124], [0, t.s2Cmd.length], clamp));
  const arcP = interpolate(frame, [124, 166], [0, 1], { ...clamp, easing: easeInOut });
  const saved = frame >= 166;
  const skillPop = spring({ frame: Math.max(0, frame - 174), fps, config: SMOOTH_SPRING });

  const bF = Math.max(0, frame - 210);
  const chargeP = interpolate(bF, [6, 74], [0, 0.90], { ...clamp, easing: easeInOut });
  const frozen = bF >= 75;
  const shieldIn = spring({ frame: Math.max(0, bF - 75), fps, config: SMOOTH_SPRING });
  const flinchPx = interpolate(bF, [64, 75], [0, 38], { ...clamp, easing: easeOut });

  return (
    <CinemaStage a={frame < 210 ? EMERALD : frozen ? EMERALD : CRIMSON} b={VIOLET} danger={frame >= 210 && !frozen ? 0.65 : 0}>
      {/* Shot 2A: 100% Rock-Solid Flat Layer #2 Editor + Smooth GPU Slide-Aside on Layer #1 Calculator (ZERO Tilt/Sway!) */}
      {frame < 210 && (
        <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ position: 'relative', width: 1560, height: 680, marginTop: -56 }}>
            {/* Layer #2 Code Editor */}
            <div style={{ position: 'absolute', left: 460, top: 48, width: 960, height: 460, borderRadius: 26, background: 'linear-gradient(155deg, rgba(10,18,36,0.98), rgba(5,10,22,0.99))', border: `3px solid ${EMERALD}`, boxShadow: `0 36px 90px rgba(0,0,0,0.85), 0 0 54px ${EMERALD}40`, overflow: 'hidden' }}>
              <div style={{ height: 54, padding: '0 24px', background: `${EMERALD}18`, borderBottom: `1px solid ${EMERALD}44`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontFamily: FONT_MONO, fontSize: 19, fontWeight: 900, color: EMERALD }}>● {t.s2Layer2}</span>
                <span style={{ padding: '7px 18px', borderRadius: 10, background: saved ? EMERALD : `${VIOLET}33`, color: saved ? '#041214' : '#E9D5FF', fontFamily: FONT_MONO, fontSize: 17, fontWeight: 900 }}>
                  {saved ? t.s2Saved : 'Ctrl+S'}
                </span>
              </div>
              <div style={{ padding: '36px 42px', fontFamily: FONT_MONO, fontSize: 28, lineHeight: 1.88, color: '#E2E8F0' }}>
                <div><span style={{ color: '#475569' }}>01</span>  {'{'}</div>
                <div><span style={{ color: '#475569' }}>02</span>    <span style={{ color: CYAN }}>"name"</span>: <span style={{ color: EMERALD }}>"zhidian-app"</span>,</div>
                <div style={{ background: saved ? 'rgba(52,245,197,0.16)' : 'rgba(167,139,250,0.16)', borderRadius: 10, padding: '2px 14px', margin: '4px -14px' }}>
                  <span style={{ color: '#475569' }}>03</span>    <span style={{ color: CYAN }}>"version"</span>:{' '}
                  <span style={{ color: saved ? EMERALD : AMBER, fontWeight: 900 }}>{saved ? '"1.2.0"' : '"1.1.0"'}</span>
                </div>
                <div><span style={{ color: '#475569' }}>04</span>  {'}'}</div>
              </div>
            </div>

            {/* Layer #1 Calculator: Smooth GPU Glide Left into Translucent Frosted Glass (ZERO 3D Wobble!) */}
            <div style={{ position: 'absolute', left: 320, top: 86, width: 400, height: 370, borderRadius: 24, background: 'rgba(22,31,52,0.92)', border: `2.5px solid ${AMBER}`, opacity: interpolate(peel, [0, 1], [0.98, 0.36], clamp), transform: `translate3d(${-peel * 285}px, 0, 0) scale(${1 - peel * 0.06})`, padding: 24, zIndex: 12 }}>
              <div style={{ fontFamily: FONT_MONO, fontSize: 15, fontWeight: 900, color: AMBER }}>{t.s2Layer1}</div>
              <div style={{ marginTop: 20, padding: '16px 20px', borderRadius: 14, background: '#070C17', fontFamily: FONT_MONO, fontSize: 38, fontWeight: 900, textAlign: 'right' }}>294.80</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 8, marginTop: 18 }}>
                {['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '-'].map((k) => (
                  <div key={k} style={{ height: 42, borderRadius: 8, background: 'rgba(148,163,184,0.14)', display: 'grid', placeItems: 'center', fontFamily: FONT_MONO, fontSize: 18, color: '#94A3B8' }}>{k}</div>
                ))}
              </div>
            </div>
          </div>

          {/* Clean Right-Margin AI Co-Cursor Swoop Directly to "1.2.0" (Never Crosses Code Text!) */}
          {frame >= 124 && (
            <>
              <svg width="1920" height="1080" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 30, opacity: interpolate(frame, [166, 182], [0.85, 0.15], clamp) }}>
                <path d="M 1460 540 Q 1340 440 1070 430" fill="none" stroke={VIOLET} strokeWidth="4" strokeLinecap="round" strokeDasharray="460" strokeDashoffset={460 * (1 - arcP)} style={{ filter: `drop-shadow(0 0 12px ${VIOLET})` }} />
              </svg>
              <div style={{ position: 'absolute', left: interpolate(arcP, [0, 1], [1460, 1070], clamp) - 6, top: interpolate(arcP, [0, 1], [540, 430], clamp) - Math.sin(arcP * Math.PI) * 30 - 6, zIndex: 35 }}>
                <CursorSVG color={VIOLET} glow={VIOLET} size={40} />
              </div>
            </>
          )}

          {saved && (
            <div style={{ position: 'absolute', right: 88, top: 82, padding: '16px 26px', borderRadius: 18, background: 'rgba(24,14,56,0.96)', border: `2.5px solid ${VIOLET}`, boxShadow: `0 0 46px ${VIOLET}66`, fontFamily: FONT_MONO, fontSize: 22, fontWeight: 900, color: '#E9D5FF', opacity: skillPop, transform: `scale(${0.8 + skillPop * 0.2})`, zIndex: 45 }}>
              {t.s2SkillChip}
            </div>
          )}

          {/* Generous Vertical Breathing Room Above Caption! */}
          <div style={{ position: 'absolute', left: 96, bottom: 138, display: 'flex', alignItems: 'center', gap: 14, padding: '12px 22px', borderRadius: 999, background: 'rgba(10,16,32,0.92)', border: '1.5px dashed rgba(248,250,252,0.35)' }}>
            <CursorSVG color="#FFFFFF" glow="#FFFFFF" size={28} />
            <span style={{ fontFamily: FONT_MONO, fontSize: 19, fontWeight: 800 }}>{t.s2PhysMouse}</span>
          </div>
          {frame >= 56 && (
            <div style={{ position: 'absolute', bottom: 134, padding: '14px 30px', minWidth: 660, borderRadius: 20, background: 'rgba(18,12,42,0.96)', border: `2.5px solid ${VIOLET}`, boxShadow: `0 22px 60px rgba(0,0,0,0.85), 0 0 40px ${VIOLET}55`, display: 'flex', alignItems: 'center', gap: 16, zIndex: 40 }}>
              <span style={{ padding: '5px 12px', borderRadius: 8, background: `${EMERALD}22`, border: `1px solid ${EMERALD}`, color: EMERALD, fontFamily: FONT_MONO, fontSize: 16, fontWeight: 900 }}>F8</span>
              <span style={{ fontFamily: FONT_MONO, fontSize: 26, fontWeight: 900 }}>
                {t.s2Cmd.slice(0, nlChars)}
                <span style={{ color: EMERALD }}>▌</span>
              </span>
            </div>
          )}
          <CinemaCaption text={t.s2SubA} accent={EMERALD} enter={4} exit={206} />
        </AbsoluteFill>
      )}

      {/* Shot 2B: Real Email Send Dialog + Unclipped 24px Telemetry + Curved Hexagonal Energy Shield! */}
      {frame >= 210 && (
        <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ position: 'relative', width: 1580, height: 420, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 60px' }}>
            {/* Left: Wide 24px Physical Mouse Flinch Box (ZERO Cursor/Text Overlap!) */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18 }}>
              <div style={{ position: 'relative', width: 290, height: 96, borderRadius: 20, background: 'rgba(10,18,36,0.94)', border: `2.5px solid ${frozen ? EMERALD : '#64748B'}`, display: 'flex', alignItems: 'center' }}>
                {bF >= 64 && (
                  <div style={{ position: 'absolute', left: 36, top: 47, width: flinchPx + 14, height: 4, borderRadius: 4, background: EMERALD, boxShadow: `0 0 18px ${EMERALD}` }} />
                )}
                <div style={{ position: 'absolute', left: 28 + flinchPx, top: 28 }}>
                  <CursorSVG color="#FFFFFF" glow={EMERALD} size={38} />
                </div>
                <span style={{ position: 'absolute', right: 24, fontFamily: FONT_MONO, fontSize: 24, fontWeight: 900, color: frozen ? EMERALD : '#64748B' }}>
                  Δ 24px
                </span>
              </div>
              <div style={{ padding: '10px 24px', borderRadius: 12, background: frozen ? `${EMERALD}22` : 'rgba(30,41,59,0.75)', border: `2px solid ${frozen ? EMERALD : '#64748B'}`, fontFamily: FONT_MONO, fontSize: 21, fontWeight: 900, color: frozen ? EMERALD : '#CBD5E1' }}>
                {t.s2EscPill}
              </div>
            </div>

            {/* Purple AI Co-Cursor Racing Toward Email Dialog */}
            <div style={{ position: 'absolute', left: 400, width: 470, top: '50%', height: 8, marginTop: -4, borderRadius: 99, background: 'rgba(255,255,255,0.06)', overflow: 'hidden' }}>
              <div style={{ width: `${chargeP * 100}%`, height: '100%', background: `linear-gradient(90deg, ${VIOLET}33, ${frozen ? ROSE : CRIMSON})` }} />
            </div>
            <div style={{ position: 'absolute', left: 400 + chargeP * 440, top: '50%', marginTop: -22, zIndex: 25 }}>
              <CursorSVG color={frozen ? ROSE : VIOLET} glow={CRIMSON} size={46} />
            </div>

            {/* Curved Hexagonal Emerald Force-Field Shield + Sparks! */}
            {frozen && (
              <svg width="160" height="340" viewBox="0 0 160 340" style={{ position: 'absolute', left: 850, top: 40, zIndex: 35, transform: `scaleY(${shieldIn})`, filter: `drop-shadow(0 0 28px ${EMERALD})` }}>
                <path d="M 118 18 Q 36 170 118 322" fill="none" stroke={EMERALD} strokeWidth="10" strokeLinecap="round" />
                <path d="M 118 18 Q 36 170 118 322" fill="none" stroke="#FFFFFF" strokeWidth="3.5" strokeLinecap="round" />
                <path d="M 134 48 Q 66 170 134 292" fill="none" stroke={CYAN} strokeWidth="3" strokeDasharray="10 10" opacity="0.7" />
              </svg>
            )}

            {/* Right: Recognizable Bulk-Send Mail Dialog Frame */}
            <div style={{ width: 520, borderRadius: 24, background: 'rgba(15,20,34,0.96)', border: `2.5px solid ${frozen ? '#475569' : CRIMSON}`, boxShadow: '0 28px 72px rgba(0,0,0,0.85)', overflow: 'hidden', zIndex: 20 }}>
              <div style={{ padding: '14px 22px', background: 'rgba(127,29,29,0.55)', borderBottom: '1px solid rgba(251,113,133,0.35)', fontFamily: FONT_MONO, fontSize: 16, fontWeight: 900, color: '#FECACA' }}>
                ● {t.s2MailHeader}
              </div>
              <div style={{ padding: '26px 26px', display: 'flex', flexDirection: 'column', gap: 18 }}>
                <div style={{ height: 14, width: '88%', borderRadius: 6, background: 'rgba(148,163,184,0.22)' }} />
                <div style={{ height: 14, width: '68%', borderRadius: 6, background: 'rgba(148,163,184,0.18)' }} />
                <div style={{ marginTop: 8, padding: '20px 30px', borderRadius: 16, background: 'linear-gradient(135deg, rgba(185,28,28,0.95), rgba(127,29,29,0.98))', border: `2.5px solid ${ROSE}`, boxShadow: `0 0 ${frozen ? 14 : 46}px ${CRIMSON}88`, fontSize: 26, fontWeight: 900, textAlign: 'center' }}>
                  {t.s2DangerBtn}
                </div>
              </div>
            </div>
          </div>

          {frozen && (
            <div style={{ marginTop: 18, padding: '13px 34px', borderRadius: 16, background: 'rgba(6,24,28,0.94)', border: `2px solid ${EMERALD}`, boxShadow: `0 0 38px ${EMERALD}44`, fontFamily: FONT_MONO, fontSize: 25, fontWeight: 900, color: EMERALD, opacity: shieldIn }}>
              ✦ {t.s2ShieldBadge}
            </div>
          )}
          <CinemaCaption text={t.s2SubB} accent={EMERALD} enter={214} exit={386} />
        </AbsoluteFill>
      )}
    </CinemaStage>
  );
};

// ===========================================================================
// ACT 3 (675–1320f): 4 Dedicated Full-Frame Office Studios (Exact Math, Zero Emojis, Zero Protrusions!)
// ===========================================================================
const Act3OfficeStudios = ({ t }) => {
  const frame = useCurrentFrame(); // 0..645f
  const { fps } = useVideoConfig();

  // 3A (0..210f): Zero-Upload Desktop Framing -> Steady Flat PPT Blueprint + Smooth Theme Step (ZERO Strobe, ZERO Tilt!)
  const lasso3A = interpolate(frame, [4, 48], [0, 1], { ...clamp, easing: easeOut });
  const pptOpen = spring({ frame: Math.max(0, frame - 54), fps, config: SMOOTH_SPRING });
  const themePalettes = [
    ['#0A1529', EMERALD, CYAN],
    ['#081B1D', '#10B981', '#5EEAD4'],
    ['#181410', AMBER, '#FDE68A'],
    ['#141028', VIOLET, '#F472B6'],
    ['#121C2E', '#60A5FA', '#93C5FD'],
    ['#0E1724', '#34D399', '#A7F3D0'],
    ['#1D1119', ROSE, '#FDBA74'],
    ['#0A1C22', '#2DD4BF', '#38BDF8'],
  ];
  const themeSteps = [0, 3, 4, 7];
  const themeIdx = themeSteps[Math.min(3, Math.floor(Math.max(0, frame - 66) / 28))];
  const [tBg, tAcc1, tAcc2] = themePalettes[themeIdx];
  const barEditP = interpolate(frame, [146, 186], [0, 1], { ...clamp, easing: easeInOut });
  const q4Val = (294.8 + barEditP * 45.2).toFixed(1);

  // 3B-1 (210..345f): EXACT MATH! 142.0 + 161.0 + (186.0->210.0) + 294.8 = 783.8 -> 807.8 (=SUM(B2:B5))!
  const sF = Math.max(0, frame - 210);
  const sumEditP = interpolate(sF, [42, 82], [0, 1], { ...clamp, easing: easeInOut });
  const q3Num = 186.0 + sumEditP * 24.0;
  const totalNum = 142.0 + 161.0 + q3Num + 294.8; // EXACT mathematical sum every single frame!
  const undoFlash = sF >= 98;

  // 3B-2 (345..480f): @1 / @2 Cross-Check WITH Violet AI Co-Cursor Pointing Directly at 249.8!
  const cF = Math.max(0, frame - 345);
  const bridgeP = interpolate(cF, [18, 66], [0, 1], { ...clamp, easing: easeOut });

  // 3C (480..645f): Dual Contract Redline Document Page + Sweeping Laser + Risk Triage Chips!
  const rF = Math.max(0, frame - 480);
  const radarY = interpolate(rF, [8, 92], [6, 94], { ...clamp, easing: easeInOut });
  const outPop = spring({ frame: Math.max(0, rF - 94), fps, config: SMOOTH_SPRING });

  return (
    <CinemaStage a={frame < 210 ? tAcc1 : frame < 480 ? EMERALD : ROSE} b={CYAN}>
      {/* SHOT 3A: Desktop Framing -> PPT Blueprint + 8 Themes + Clean Executive Columns */}
      {frame < 210 && (
        <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
          {frame < 62 && (
            <div style={{ position: 'relative', width: 1120, height: 420, opacity: interpolate(frame, [48, 62], [1, 0], clamp) }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 28, padding: 48 }}>
                {t.s3FileNames.map((fn, i) => (
                  <div key={i} style={{ padding: '30px 20px', borderRadius: 20, background: 'rgba(14,22,38,0.95)', border: `2px solid ${[CYAN, EMERALD, ROSE, VIOLET][i]}`, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, fontFamily: FONT_MONO, fontSize: 20, fontWeight: 900 }}>
                    <FileIconSVG color={[CYAN, EMERALD, ROSE, VIOLET][i]} size={46} />
                    {fn}
                  </div>
                ))}
              </div>
              <div style={{ position: 'absolute', left: 22, top: 22, width: lasso3A * 1076, height: lasso3A * 330, borderRadius: 24, border: `3px dashed ${EMERALD}`, background: `${EMERALD}10`, boxShadow: `0 0 36px ${EMERALD}44` }} />
            </div>
          )}

          {frame >= 54 && (
            <div style={{ width: 1420, height: 640, borderRadius: 30, background: tBg, border: `3px solid ${tAcc1}`, boxShadow: `0 36px 96px rgba(0,0,0,0.85), 0 0 56px ${tAcc1}33`, padding: '38px 52px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', opacity: pptOpen, transform: `scale(${0.95 + pptOpen * 0.05})` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ fontSize: 44, fontWeight: 900 }}>{t.s3PptTitle}</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {themePalettes.map((pal, i) => (
                    <div key={i} style={{ width: i === themeIdx ? 34 : 20, height: 20, borderRadius: 99, background: pal[1], border: i === themeIdx ? '2.5px solid #FFF' : 'none', boxShadow: i === themeIdx ? `0 0 18px ${pal[1]}` : 'none' }} />
                  ))}
                  <span style={{ fontFamily: FONT_MONO, fontSize: 18, fontWeight: 900, color: tAcc1, marginLeft: 10 }}>{t.s3Themes[themeIdx]}</span>
                </div>
              </div>

              {/* Sleek Executive Columns + Generous Top Padding so Value Pill NEVER Touches Border! */}
              <div style={{ position: 'relative', display: 'flex', alignItems: 'flex-end', justifyContent: 'space-around', height: 350, padding: '56px 76px 24px', borderRadius: 22, background: 'rgba(6,11,22,0.72)', border: `1.5px solid ${tAcc1}55` }}>
                {[
                  { lbl: 'Q1', h: 98, val: '128.5', c: tAcc2 },
                  { lbl: 'Q2', h: 136, val: '186.2', c: VIOLET },
                  { lbl: 'Q3', h: 168, val: '224.0', c: tAcc2 },
                  { lbl: 'Q4', h: 178 + barEditP * 44, val: q4Val, c: tAcc1, active: true },
                ].map((bar, i) => (
                  <div key={i} style={{ width: 128, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                    <div style={{ fontFamily: FONT_MONO, fontSize: 21, fontWeight: 900, color: bar.active ? tAcc1 : '#CBD5E1', padding: bar.active && barEditP > 0.05 ? '4px 14px' : '4px 0', borderRadius: 8, background: bar.active && barEditP > 0.05 ? `${tAcc1}28` : 'transparent', border: bar.active && barEditP > 0.05 ? `2px solid ${tAcc1}` : '2px solid transparent' }}>
                      {bar.val}
                    </div>
                    <div style={{ width: 96, height: bar.h, borderRadius: '12px 12px 4px 4px', background: `linear-gradient(180deg, ${bar.c}, ${bar.c}55)`, boxShadow: `0 0 26px ${bar.c}55` }} />
                    <div style={{ fontFamily: FONT_MONO, fontSize: 19, fontWeight: 900 }}>{bar.lbl}</div>
                  </div>
                ))}
                {barEditP > 0.05 && (
                  <div style={{ position: 'absolute', right: 178, top: 76 - barEditP * 26 }}>
                    <CursorSVG color="#FFFFFF" glow={tAcc1} size={34} />
                  </div>
                )}
              </div>
              <div style={{ fontFamily: FONT_MONO, fontSize: 21, fontWeight: 900, color: tAcc1 }}>✦ {t.s3ChartEdit}</div>
            </div>
          )}
          <CinemaCaption text={t.s3SubPpt} accent={tAcc1} enter={4} exit={206} />
        </AbsoluteFill>
      )}

      {/* SHOT 3B-1: EXACT 4-Row Math (=SUM(B2:B5) == 783.8 -> 807.8) + 4 Labeled Bars + Custom SVG Icon */}
      {frame >= 210 && frame < 345 && (
        <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ width: 1460, height: 650, borderRadius: 30, background: 'rgba(9,15,30,0.96)', border: `3px solid ${EMERALD}`, boxShadow: `0 36px 96px rgba(0,0,0,0.85), 0 0 54px ${EMERALD}28`, padding: '34px 46px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <ChartIconSVG color={EMERALD} size={34} />
                <span style={{ fontSize: 34, fontWeight: 900, color: EMERALD }}>{t.s3SheetTitle}</span>
              </div>
              <div style={{ display: 'flex', gap: 16 }}>
                <span style={{ padding: '10px 22px', borderRadius: 12, background: 'rgba(15,23,42,0.95)', border: `2px solid ${CYAN}`, fontFamily: FONT_MONO, fontSize: 21, fontWeight: 900, color: CYAN }}>
                  fx  =SUM(B2:B5)
                </span>
                <span style={{ padding: '10px 22px', borderRadius: 12, background: undoFlash ? EMERALD : `${EMERALD}22`, border: `2px solid ${EMERALD}`, fontFamily: FONT_MONO, fontSize: 21, fontWeight: 900, color: undoFlash ? '#041214' : EMERALD }}>
                  {t.s3SheetUndo}
                </span>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.22fr 0.98fr', gap: 36, flex: 1, marginTop: 22, alignItems: 'center' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontFamily: FONT_MONO, fontSize: 22 }}>
                {[
                  [t.s3SheetRows[0], '142.0', false],
                  [t.s3SheetRows[1], '161.0', false],
                  [t.s3SheetRows[2], q3Num.toFixed(1), sumEditP > 0.05],
                  [t.s3SheetRows[3], '294.8', false],
                  [t.s3SheetRows[4], totalNum.toFixed(1), true],
                ].map(([k, v, hi], idx) => (
                  <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', padding: '14px 24px', borderRadius: 14, background: idx === 4 ? `${EMERALD}20` : hi ? `${CYAN}22` : 'rgba(30,41,59,0.6)', border: `2px solid ${idx === 4 ? EMERALD : hi ? CYAN : 'rgba(148,163,184,0.2)'}`, fontWeight: 900, color: idx === 4 ? EMERALD : '#F8FAFC' }}>
                    <span>{k}</span>
                    <span>{v}</span>
                  </div>
                ))}
              </div>
              <div style={{ height: 390, padding: '26px 32px', borderRadius: 22, background: 'rgba(15,23,42,0.75)', border: `1.5px solid ${CYAN}44`, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                <div style={{ fontFamily: FONT_MONO, fontSize: 19, color: CYAN, fontWeight: 800 }}>{t.s3SheetChartLbl}</div>
                <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-around', height: 270 }}>
                  {[
                    { lbl: 'Q1', h: 112, c: VIOLET },
                    { lbl: 'Q2', h: 128, c: VIOLET },
                    { lbl: 'Q3', h: 148 + sumEditP * 22, c: CYAN },
                    { lbl: 'Q4', h: 232, c: EMERALD },
                  ].map((b, i) => (
                    <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                      <div style={{ width: 68, height: b.h, borderRadius: '10px 10px 4px 4px', background: b.c, boxShadow: `0 0 22px ${b.c}55` }} />
                      <span style={{ fontFamily: FONT_MONO, fontSize: 18, fontWeight: 900, color: '#CBD5E1' }}>{b.lbl}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
          <CinemaCaption text={t.s3SheetSub} accent={EMERALD} enter={214} exit={341} />
        </AbsoluteFill>
      )}

      {/* SHOT 3B-2: @1 / @2 Cross-Check with Localized YoY + Document Paragraph + Purple AI Co-Cursor Pointing at 249.8! */}
      {frame >= 345 && frame < 480 && (
        <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 110 }}>
            <div style={{ width: 620, height: 490, borderRadius: 28, background: 'rgba(9,16,32,0.96)', border: `3px solid ${EMERALD}`, boxShadow: `0 34px 90px rgba(0,0,0,0.85), 0 0 46px ${EMERALD}30`, padding: 38 }}>
              <div style={{ fontFamily: FONT_MONO, fontSize: 22, fontWeight: 900, color: EMERALD }}>{t.s3Cross1}</div>
              <div style={{ marginTop: 38, fontSize: 24, color: '#94A3B8' }}>{t.s3CrossMetric}</div>
              <div style={{ fontFamily: FONT_MONO, fontSize: 78, fontWeight: 900, color: '#F8FAFC', marginTop: 10 }}>294.8</div>
              <div style={{ marginTop: 36, padding: '16px 24px', borderRadius: 16, background: `${EMERALD}22`, border: `2px solid ${EMERALD}`, fontFamily: FONT_MONO, fontSize: 25, fontWeight: 900, color: EMERALD }}>
                {t.s3CrossYoY}
              </div>
            </div>

            <div style={{ position: 'relative', width: 620, height: 490, borderRadius: 28, background: 'rgba(9,16,32,0.96)', border: `3px solid ${bridgeP > 0.7 ? ROSE : CYAN}`, boxShadow: `0 34px 90px rgba(0,0,0,0.85), 0 0 46px ${bridgeP > 0.7 ? ROSE : CYAN}33`, padding: 38 }}>
              <div style={{ fontFamily: FONT_MONO, fontSize: 22, fontWeight: 900, color: CYAN }}>{t.s3Cross2}</div>
              <div style={{ marginTop: 28, fontSize: 22, color: '#94A3B8', fontWeight: 700 }}>{t.s3CrossDraft}</div>
              <div style={{ marginTop: 14, fontSize: 21, color: '#CBD5E1', lineHeight: 1.55 }}>{t.s3CrossDraftP1}</div>
              <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 16, marginTop: 12 }}>
                <span style={{ fontFamily: FONT_MONO, fontSize: 72, fontWeight: 900, color: bridgeP > 0.7 ? ROSE : '#F8FAFC', textDecoration: bridgeP > 0.7 ? 'underline' : 'none' }}>249.8</span>
                {bridgeP > 0.7 && (
                  <div style={{ transform: 'translate(10px, 14px)' }}>
                    <CursorSVG color={VIOLET} glow={VIOLET} size={44} />
                  </div>
                )}
              </div>
              {bridgeP > 0.7 && (
                <div style={{ marginTop: 26, padding: '15px 24px', borderRadius: 16, background: `${AMBER}24`, border: `2.5px solid ${AMBER}`, fontFamily: FONT_MONO, fontSize: 30, fontWeight: 900, color: '#FDE68A', textAlign: 'center' }}>
                  ! {t.s3CrossDiff}
                </div>
              )}
            </div>
          </div>
          <svg width="1920" height="1080" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
            <path d={`M 900 540 Q 960 500 ${900 + bridgeP * 120} 540`} fill="none" stroke={EMERALD} strokeWidth="6" strokeLinecap="round" style={{ filter: `drop-shadow(0 0 18px ${EMERALD})` }} />
            <circle cx="900" cy="540" r="8" fill={EMERALD} />
            {bridgeP > 0.9 && <circle cx="1020" cy="540" r="8" fill={ROSE} />}
          </svg>
          <CinemaCaption text={t.s3CrossSub} accent={CYAN} enter={349} exit={476} />
        </AbsoluteFill>
      )}

      {/* SHOT 3C: Split 3D Contract Redline Page with Strikethrough Diffs + Sweeping Laser + Custom SVG Risk Chips */}
      {frame >= 480 && (
        <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ display: 'flex', gap: 36, width: 1500, height: 610 }}>
            {/* Left: Real Translucent Contract Page with Inline Redline Strikethroughs & Sweeping Crimson Laser */}
            <div style={{ position: 'relative', flex: 1.15, borderRadius: 28, background: 'rgba(8,13,26,0.96)', border: `3px solid ${ROSE}`, boxShadow: `0 34px 90px rgba(0,0,0,0.85), 0 0 46px ${ROSE}28`, overflow: 'hidden', padding: '36px 42px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div style={{ position: 'absolute', left: 0, right: 0, top: `${radarY}%`, height: 6, background: `linear-gradient(90deg, transparent, ${ROSE}, #FFF, ${ROSE}, transparent)`, boxShadow: `0 0 38px ${ROSE}`, zIndex: 20 }} />
              <div style={{ fontFamily: FONT_MONO, fontSize: 19, fontWeight: 900, color: ROSE }}>● {t.s3RedFiles}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 26 }}>
                <div style={{ padding: '22px 26px', borderRadius: 16, background: 'rgba(239,68,68,0.16)', border: `2px solid ${CRIMSON}` }}>
                  <div style={{ fontSize: 22, color: '#CBD5E1', marginBottom: 10 }}>{t.s3RedClause1}</div>
                  <div style={{ fontFamily: FONT_MONO, fontSize: 34, fontWeight: 900 }}>
                    <span style={{ color: '#94A3B8', textDecoration: 'line-through', marginRight: 18 }}>5%</span>
                    <span style={{ color: '#FECACA' }}>→ 15%</span>
                  </div>
                </div>
                <div style={{ padding: '22px 26px', borderRadius: 16, background: 'rgba(245,158,11,0.14)', border: `2px solid ${AMBER}` }}>
                  <div style={{ fontSize: 22, color: '#CBD5E1', marginBottom: 10 }}>{t.s3RedClause2}</div>
                  <div style={{ fontFamily: FONT_MONO, fontSize: 34, fontWeight: 900 }}>
                    <span style={{ color: '#94A3B8', textDecoration: 'line-through', marginRight: 18 }}>{t.s3RedClause2Old}</span>
                    <span style={{ color: '#FDE68A' }}>{t.s3RedClause2New}</span>
                  </div>
                </div>
              </div>
              <div style={{ height: 12, width: '74%', borderRadius: 6, background: 'rgba(148,163,184,0.22)' }} />
            </div>

            {/* Right: 3 Z-Popped Custom SVG Risk Triage Badges + Deliverables */}
            <div style={{ flex: 0.95, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              {[
                { txt: t.s3RedHigh, col: CRIMSON, bg: 'rgba(239,68,68,0.22)', th: 28 },
                { txt: t.s3RedMed, col: AMBER, bg: 'rgba(245,158,11,0.18)', th: 52 },
                { txt: t.s3RedLow, col: CYAN, bg: 'rgba(56,189,248,0.14)', th: 74 },
              ].map((item, idx) => (
                <div key={idx} style={{ padding: '24px 28px', borderRadius: 20, background: item.bg, border: `2.5px solid ${item.col}`, display: 'flex', alignItems: 'center', gap: 16, opacity: interpolate(radarY, [item.th - 16, item.th], [0.25, 1], clamp), transform: `translate3d(${interpolate(radarY, [item.th - 16, item.th], [18, 0], clamp)}px, 0, 0)` }}>
                  <span style={{ width: 16, height: 16, borderRadius: '50%', background: item.col, boxShadow: `0 0 14px ${item.col}`, flexShrink: 0 }} />
                  <span style={{ fontFamily: FONT_MONO, fontSize: 24, fontWeight: 900, color: '#F8FAFC' }}>{item.txt}</span>
                </div>
              ))}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18, opacity: outPop }}>
                <div style={{ padding: '18px 18px', borderRadius: 16, background: `${EMERALD}20`, border: `2px solid ${EMERALD}`, fontFamily: FONT_MONO, fontSize: 19, fontWeight: 900, color: EMERALD, textAlign: 'center' }}>
                  ✦ {t.s3RedOut1}
                </div>
                <div style={{ padding: '18px 18px', borderRadius: 16, background: `${VIOLET}20`, border: `2px solid ${VIOLET}`, fontFamily: FONT_MONO, fontSize: 19, fontWeight: 900, color: '#E9D5FF', textAlign: 'center' }}>
                  ✦ {t.s3RedOut2}
                </div>
              </div>
            </div>
          </div>
          <CinemaCaption text={t.s3RedSub} accent={ROSE} enter={484} exit={641} />
        </AbsoluteFill>
      )}
    </CinemaStage>
  );
};

// ===========================================================================
// ACT 4 (1320–1905f): Photorealistic Trio (Unclipped Loupe + 100% Clean PPT Dock!) + Vivid Organizer + Localized Memory Hub
// ===========================================================================
const Act4PhotoTidyMemory = ({ t }) => {
  const frame = useCurrentFrame(); // 0..585f
  const { fps } = useVideoConfig();

  // 4A-1 (0..85f): RMBG Cutout + Crisp Backlight + Deep-Sapphire Aurora Swap
  const rmbgWipe = interpolate(frame, [4, 48], [8, 100], { ...clamp, easing: easeInOut });
  const rmbgBgSnap = interpolate(frame, [48, 70], [0, 1], clamp);

  // 4A-2 (85..190f): TRUE 4x SUPER-RESOLUTION + UNCLIPPED 2.5x LOUPE!
  const upF = Math.max(0, frame - 85);
  const upWipe = interpolate(upF, [8, 94], [14, 86], { ...clamp, easing: easeInOut });

  // 4A-3 (190..285f): 100% CLEAN WATERMARK WIPE BEFORE DOCKING PIXEL-EXACT INTO PPT RIGHT SLOT (ZERO OVERLAP!)
  const inpF = Math.max(0, frame - 190);
  const inpWipe = interpolate(inpF, [4, 48], [8, 100], { ...clamp, easing: easeInOut });
  const flyToPpt = interpolate(inpF, [52, 70], [0, 1], { ...clamp, easing: easeInOut });

  // 4B-1 (285..435f): Vivid File Chips + F8 Lasso + Custom SVG Folders
  const oF = Math.max(0, frame - 285);
  const modeIdx = Math.min(3, Math.floor(oF / 26));
  const lasso4 = interpolate(oF, [4, 34], [0, 1], { ...clamp, easing: easeOut });
  const sortP = interpolate(oF, [42, 118], [0, 1], { ...clamp, easing: easeInOut });

  // 4B-2 (435..585f): Auto-Archive Memory Hub + Localized Deck Name + Real Mini Slide Preview
  const aF = Math.max(0, frame - 435);
  const toggleOn = aF >= 14;
  const searchPop = spring({ frame: Math.max(0, aF - 44), fps, config: SMOOTH_SPRING });
  const digestPop = spring({ frame: Math.max(0, aF - 90), fps, config: SMOOTH_SPRING });

  const VW = 1280;
  const VH = 720;
  const loupeSize = 290;
  const loupeZoom = 2.4;
  const loupeX = (upWipe / 100) * VW;
  const loupeY = VH * 0.46;

  return (
    <CinemaStage a={frame < 285 ? CYAN : frame < 435 ? EMERALD : AMBER} b={VIOLET}>
      {/* SHOT 4A-1: Studio Headphones Cutout (Bright Slate Checkerboard + Rim Glow -> Deep Sapphire Aurora) */}
      {frame < 85 && (
        <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ position: 'relative', width: VW, height: VH, borderRadius: 28, overflow: 'hidden', border: `3px solid ${CYAN}`, boxShadow: `0 36px 96px rgba(0,0,0,0.86), 0 0 54px ${CYAN}38`, background: rmbgBgSnap > 0.1 ? 'radial-gradient(circle at 50% 44%, #115E59, #1E1B4B 52%, #020617 100%)' : '#334155', backgroundImage: rmbgBgSnap > 0.1 ? undefined : 'linear-gradient(45deg, #475569 25%, transparent 25%), linear-gradient(-45deg, #475569 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #475569 75%), linear-gradient(-45deg, transparent 75%, #475569 75%)', backgroundSize: '28px 28px', backgroundPosition: '0 0, 0 14px, 14px -14px, -14px 0' }}>
            {/* Soft Rim Backlight for Matte-Black Edge Contrast */}
            <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(circle at 50% 48%, rgba(56,189,248,0.28), transparent 52%)' }} />
            <Img src={staticFile(`${t.assetDir}/ai_rmbg_after.png`)} style={{ position: 'relative', width: '100%', height: '100%', objectFit: 'cover' }} />
            <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 0 0 ${rmbgWipe}%)` }}>
              <Img src={staticFile(`${t.assetDir}/ai_rmbg_before.png`)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            </div>
            {rmbgWipe < 99.5 && (
              <>
                <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${rmbgWipe}%`, width: 72, marginLeft: -36, background: `linear-gradient(90deg, transparent, ${CYAN}66, #FFFFFFEE, ${CYAN}66, transparent)` }} />
                <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${rmbgWipe}%`, width: 4, marginLeft: -2, background: '#FFF', boxShadow: `0 0 26px ${CYAN}` }} />
              </>
            )}
            <div style={{ position: 'absolute', left: 26, top: 24, padding: '10px 22px', borderRadius: 12, background: 'rgba(4,10,22,0.88)', border: `2px solid ${EMERALD}`, fontFamily: FONT_MONO, fontSize: 21, fontWeight: 900, color: EMERALD }}>
              ✦ {t.s4RmbgBadge}
            </div>
          </div>
          <CinemaCaption text={t.s4PhotoSub} accent={CYAN} enter={4} exit={282} />
        </AbsoluteFill>
      )}

      {/* SHOT 4A-2: TRUE 4x SUPER-RESOLUTION + UNCLIPPED 2.5x OPTICAL MAGNIFYING LOUPE! */}
      {frame >= 85 && frame < 190 && (
        <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ position: 'relative', width: VW, height: VH, borderRadius: 28, overflow: 'hidden', border: `3px solid ${EMERALD}`, boxShadow: `0 36px 96px rgba(0,0,0,0.86), 0 0 54px ${EMERALD}40` }}>
            <Img src={staticFile(`${t.assetDir}/ai_upscale_after.png`)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 0 0 ${upWipe}%)` }}>
              <Img src={staticFile(`${t.assetDir}/ai_upscale_before.png`)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            </div>
            <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${upWipe}%`, width: 68, marginLeft: -34, background: `linear-gradient(90deg, transparent, ${EMERALD}55, #FFFFFFEE, ${EMERALD}55, transparent)` }} />
            <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${upWipe}%`, width: 4, marginLeft: -2, background: '#FFF', boxShadow: `0 0 28px ${EMERALD}` }} />

            {/* Unclipped 2.5x Magnifying Loupe Wrapper (GPU Smooth translate3d!) */}
            <div style={{ position: 'absolute', left: 0, top: 0, width: loupeSize, height: loupeSize, transform: `translate3d(${loupeX - loupeSize / 2}px, ${loupeY - loupeSize / 2}px, 0)`, zIndex: 30 }}>
              <div style={{ position: 'relative', width: '100%', height: '100%', borderRadius: '50%', overflow: 'hidden', border: `4px solid ${EMERALD}`, boxShadow: `0 22px 60px rgba(0,0,0,0.9), 0 0 42px ${EMERALD}88` }}>
                <div style={{ position: 'absolute', inset: 0, clipPath: 'inset(0 50% 0 0)' }}>
                  <Img src={staticFile(`${t.assetDir}/ai_upscale_after.png`)} style={{ position: 'absolute', left: 0, top: 0, width: VW * loupeZoom, height: VH * loupeZoom, transform: `translate3d(${loupeSize / 2 - loupeX * loupeZoom}px, ${loupeSize / 2 - loupeY * loupeZoom}px, 0)`, maxWidth: 'none' }} />
                </div>
                <div style={{ position: 'absolute', inset: 0, clipPath: 'inset(0 0 0 50%)' }}>
                  <Img src={staticFile(`${t.assetDir}/ai_upscale_before.png`)} style={{ position: 'absolute', left: 0, top: 0, width: VW * loupeZoom, height: VH * loupeZoom, transform: `translate3d(${loupeSize / 2 - loupeX * loupeZoom}px, ${loupeSize / 2 - loupeY * loupeZoom}px, 0)`, maxWidth: 'none' }} />
                </div>
                <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 3, marginLeft: -1.5, background: '#FFFFFF', boxShadow: `0 0 14px ${EMERALD}` }} />
              </div>
              {/* Clean Unclipped 2.5x Optical Pill Sitting on Top Rim of Loupe */}
              <div style={{ position: 'absolute', left: '50%', top: -18, transform: 'translateX(-50%)', padding: '4px 16px', borderRadius: 999, background: '#041214', border: `2px solid ${EMERALD}`, fontFamily: FONT_MONO, fontSize: 15, fontWeight: 900, color: EMERALD, whiteSpace: 'nowrap', boxShadow: `0 0 20px ${EMERALD}66` }}>
                4× HD  |  2.5×
              </div>
            </div>

            <div style={{ position: 'absolute', left: 26, top: 24, padding: '10px 22px', borderRadius: 12, background: 'rgba(4,10,22,0.9)', border: `2px solid ${EMERALD}`, fontFamily: FONT_MONO, fontSize: 21, fontWeight: 900, color: EMERALD, zIndex: 40 }}>
              ✦ {t.s4UpBadge}
            </div>
          </div>
          <CinemaCaption text={t.s4PhotoSub} accent={EMERALD} enter={4} exit={282} />
        </AbsoluteFill>
      )}

      {/* SHOT 4A-3: 100% Clean Alpine Lake De-Watermark -> Docks Squarely Into PPT Right Slot (ZERO Title Overlap!) */}
      {frame >= 190 && frame < 285 && (
        <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
          {flyToPpt > 0.05 && (
            <div style={{ position: 'absolute', width: 1400, height: 680, borderRadius: 28, background: 'linear-gradient(155deg, #0B162C, #050914)', border: `3px solid ${EMERALD}`, boxShadow: '0 36px 96px rgba(0,0,0,0.88)', padding: '36px 48px', opacity: flyToPpt, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', height: 64 }}>
                <span style={{ fontSize: 40, fontWeight: 900 }}>{t.s3PptTitle}</span>
                <span style={{ padding: '10px 22px', borderRadius: 999, background: `${EMERALD}22`, border: `2px solid ${EMERALD}`, fontFamily: FONT_MONO, fontSize: 18, fontWeight: 900, color: EMERALD }}>
                  {t.s4InsertPpt}
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '480px 768px', gap: 56, flex: 1, marginTop: 28, alignItems: 'center' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 22, paddingRight: 16 }}>
                  {t.s4PptBullets.map((ln, idx) => (
                    <div key={idx} style={{ display: 'flex', alignItems: 'flex-start', gap: 14, fontSize: 22, color: '#E2E8F0', lineHeight: 1.5, fontWeight: 700 }}>
                      <span style={{ color: EMERALD, marginTop: 2, flexShrink: 0 }}>●</span>
                      <span>{ln}</span>
                    </div>
                  ))}
                </div>
                <div style={{ width: 768, height: 432, borderRadius: 20, border: `2px dashed ${EMERALD}88`, background: `${EMERALD}08` }} />
              </div>
            </div>
          )}

          {/* Watermark 100% Gone Before Shrink & Pixel-Exact Dock Inside Right 768x432 Media Slot */}
          <div style={{ position: 'relative', width: VW, height: VH, borderRadius: 28, overflow: 'hidden', border: `3px solid ${flyToPpt > 0.5 ? EMERALD : VIOLET}`, boxShadow: `0 36px 96px rgba(0,0,0,0.88)`, transform: `translate3d(${flyToPpt * 268}px, ${flyToPpt * 46}px, 0) scale(${1 - flyToPpt * 0.4})`, zIndex: 25 }}>
            <Img src={staticFile(`${t.assetDir}/ai_inpaint_after.png`)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            {inpWipe < 99.8 && (
              <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 0 0 ${inpWipe}%)` }}>
                <Img src={staticFile(`${t.assetDir}/ai_inpaint_before.png`)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              </div>
            )}
            {inpWipe < 99.5 && (
              <>
                <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${inpWipe}%`, width: 70, marginLeft: -35, background: `linear-gradient(90deg, transparent, ${VIOLET}66, #FFFFFFEE, ${VIOLET}66, transparent)` }} />
                <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${inpWipe}%`, width: 4, marginLeft: -2, background: '#FFF', boxShadow: `0 0 26px ${VIOLET}` }} />
              </>
            )}
            {flyToPpt < 0.25 && (
              <div style={{ position: 'absolute', left: 26, top: 24, padding: '10px 22px', borderRadius: 12, background: 'rgba(4,10,22,0.88)', border: `2px solid ${VIOLET}`, fontFamily: FONT_MONO, fontSize: 21, fontWeight: 900, color: '#E9D5FF' }}>
                ✦ {t.s4InpaintBadge}
              </div>
            )}
          </div>
          <CinemaCaption text={t.s4PhotoSub} accent={VIOLET} enter={4} exit={282} />
        </AbsoluteFill>
      )}

      {/* SHOT 4B-1: Vivid Labeled File Chips + Glowing F8 Lasso + Custom SVG Folders (Zero Empty Middle Void!) */}
      {frame >= 285 && frame < 435 && (
        <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ position: 'relative', width: 1480, height: 650, borderRadius: 30, background: 'rgba(8,14,28,0.96)', border: `3px solid ${CYAN}`, boxShadow: `0 36px 96px rgba(0,0,0,0.86)`, overflow: 'hidden', padding: '32px 44px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', gap: 14 }}>
                {t.s4OrgModes.map((m, i) => (
                  <div key={i} style={{ padding: '10px 24px', borderRadius: 999, background: i === modeIdx ? CYAN : 'rgba(30,41,59,0.75)', color: i === modeIdx ? '#041214' : '#CBD5E1', fontFamily: FONT_MONO, fontSize: 21, fontWeight: 900 }}>
                    {m}
                  </div>
                ))}
              </div>
              <div style={{ padding: '10px 24px', borderRadius: 12, background: `${EMERALD}22`, border: `2px solid ${EMERALD}`, fontFamily: FONT_MONO, fontSize: 21, fontWeight: 900, color: EMERALD }}>
                {t.s4OrgUndo}
              </div>
            </div>

            {/* Cyan F8 Lasso Frame Around Top File Grid */}
            <div style={{ position: 'absolute', left: 52, top: 108, width: lasso4 * 1376, height: lasso4 * 246, borderRadius: 22, border: `2.5px dashed ${CYAN}`, background: `${CYAN}0A`, opacity: interpolate(sortP, [0.55, 0.95], [1, 0.2], clamp) }} />

            {/* 8 Crisp, Vividly Labeled Floating File Tiles Streaming Into Folders */}
            {t.s4OrgFiles.map((fname, i) => {
              const col = [EMERALD, CYAN, VIOLET, AMBER][i % 4];
              const sx = 78 + (i % 4) * 336;
              const sy = 132 + Math.floor(i / 4) * 108;
              const tx = 136 + (i % 4) * 348;
              const ty = 468;
              const p = interpolate(sortP, [i * 0.05, Math.min(1, 0.62 + i * 0.05)], [0, 1], clamp);
              const curX = interpolate(p, [0, 1], [sx, tx], clamp);
              const curY = interpolate(p, [0, 1], [sy, ty], clamp) - Math.sin(p * Math.PI) * 36;
              return (
                <div key={i} style={{ position: 'absolute', left: 0, top: 0, width: 290, height: 74, borderRadius: 16, background: 'rgba(15,23,42,0.96)', border: `2px solid ${col}`, boxShadow: `0 12px 28px rgba(0,0,0,0.55), 0 0 22px ${col}35`, padding: '0 18px', display: 'flex', alignItems: 'center', gap: 14, opacity: interpolate(p, [0, 0.8, 1], [1, 0.95, 0], clamp), transform: `translate3d(${curX}px, ${curY}px, 0) scale(${1 - p * 0.32})` }}>
                  <FileIconSVG color={col} size={28} />
                  <span style={{ fontFamily: FONT_MONO, fontSize: 19, fontWeight: 900, color: '#F8FAFC' }}>{fname}</span>
                </div>
              );
            })}

            {/* 4 Sleek Custom-SVG Target Folders + Live Count Badges */}
            <div style={{ position: 'absolute', left: 56, right: 56, bottom: 44, display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 26 }}>
              {t.s4OrgFolders.map((fn, idx) => {
                const col = [EMERALD, CYAN, VIOLET, AMBER][idx];
                const cnt = sortP > 0.65 ? 2 : sortP > 0.25 ? 1 : 0;
                return (
                  <div key={idx} style={{ position: 'relative', height: 152, borderRadius: 20, background: `${col}18`, border: `2.5px solid ${col}`, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, boxShadow: sortP > 0.6 ? `0 0 38px ${col}50` : 'none' }}>
                    <FolderSVG color={col} size={44} />
                    <span style={{ fontFamily: FONT_MONO, fontSize: 22, fontWeight: 900 }}>{fn}</span>
                    {cnt > 0 && (
                      <span style={{ position: 'absolute', right: 16, top: 14, padding: '3px 10px', borderRadius: 999, background: col, color: '#041214', fontFamily: FONT_MONO, fontSize: 15, fontWeight: 900 }}>+{cnt}</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <CinemaCaption text={t.s4OrgSub} accent={CYAN} enter={289} exit={431} />
        </AbsoluteFill>
      )}

      {/* SHOT 4B-2: Localized Memory Hub + Custom SVGs + Mini Real Weekly Slide Preview */}
      {frame >= 435 && (
        <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ width: 1460, height: 640, borderRadius: 30, background: 'rgba(9,15,30,0.96)', border: `3px solid ${AMBER}`, boxShadow: `0 36px 96px rgba(0,0,0,0.86)`, padding: '38px 48px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 22 }}>
                <span style={{ fontSize: 34, fontWeight: 900 }}>{t.s4ArchToggle}</span>
                <div style={{ width: 92, height: 46, borderRadius: 999, background: toggleOn ? EMERALD : '#334155', padding: 5, display: 'flex', alignItems: 'center' }}>
                  <div style={{ width: 36, height: 36, borderRadius: '50%', background: '#FFF', transform: `translateX(${toggleOn ? 46 : 0}px)` }} />
                </div>
              </div>
              <div style={{ padding: '10px 22px', borderRadius: 12, background: `${AMBER}22`, border: `2px solid ${AMBER}`, fontFamily: FONT_MONO, fontSize: 20, fontWeight: 900, color: '#FDE68A' }}>
                {t.s4ArchToast}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.12fr 0.88fr', gap: 36, flex: 1, marginTop: 26, alignItems: 'center' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16, opacity: searchPop }}>
                <div style={{ padding: '15px 24px', borderRadius: 14, background: '#070C17', border: `2px solid ${CYAN}`, fontFamily: FONT_MONO, fontSize: 23, fontWeight: 900, color: CYAN, display: 'flex', alignItems: 'center', gap: 14 }}>
                  <SearchSVG color={CYAN} size={24} />
                  <span>{t.s4ArchSearch}</span>
                </div>
                {t.s4ArchDocs.map((doc, i) => (
                  <div key={i} style={{ padding: '15px 22px', borderRadius: 14, background: `${EMERALD}16`, border: `2px solid ${EMERALD}`, fontFamily: FONT_MONO, fontSize: 21, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 14 }}>
                    <CheckBoxSVG color={EMERALD} size={22} />
                    <span>{doc}</span>
                  </div>
                ))}
              </div>

              {/* Readable Mini Weekly PPT Slide Preview (Not Generic Gray Skeleton!) */}
              <div style={{ height: 370, borderRadius: 24, background: 'linear-gradient(145deg, rgba(16,28,54,0.96), rgba(8,14,28,0.98))', border: `2.5px solid ${VIOLET}`, padding: 28, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', opacity: digestPop, transform: `scale(${0.86 + digestPop * 0.14})`, boxShadow: `0 0 46px ${VIOLET}35` }}>
                <div style={{ padding: '11px 18px', borderRadius: 12, background: VIOLET, color: '#080D1A', fontFamily: FONT_MONO, fontSize: 21, fontWeight: 900, textAlign: 'center' }}>
                  {t.s4ArchBtn}
                </div>
                <div style={{ padding: 20, borderRadius: 16, background: '#070C17', border: `1.5px solid ${EMERALD}66`, display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div style={{ fontSize: 20, fontWeight: 900, color: EMERALD }}>{t.s4ArchSlideTitle}</div>
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, height: 92 }}>
                    {[42, 64, 78, 92].map((h, i) => (
                      <div key={i} style={{ flex: 1, height: h, borderRadius: '6px 6px 2px 2px', background: i === 3 ? EMERALD : CYAN, opacity: 0.85 }} />
                    ))}
                  </div>
                </div>
                <div style={{ fontFamily: FONT_MONO, fontSize: 19, color: EMERALD, fontWeight: 900 }}>{t.s4ArchDeckName}</div>
              </div>
            </div>
          </div>
          <CinemaCaption text={t.s4ArchSub} accent={AMBER} enter={439} exit={581} />
        </AbsoluteFill>
      )}
    </CinemaStage>
  );
};

// ===========================================================================
// ACT 5 (1905–2250f): Airplane Mode + 3 Real Kinetic App-Window Silhouettes (Zero PPT Row!) + Finale
// ===========================================================================
const Act5OfflineFinale = ({ t }) => {
  const frame = useCurrentFrame(); // 0..345f
  const { fps } = useVideoConfig();

  const airOn = frame >= 16;
  const w1 = spring({ frame: Math.max(0, frame - 46), fps, config: SMOOTH_SPRING });
  const w2 = spring({ frame: Math.max(0, frame - 66), fps, config: SMOOTH_SPRING });
  const w3 = spring({ frame: Math.max(0, frame - 86), fps, config: SMOOTH_SPRING });
  const endIn = spring({ frame: Math.max(0, frame - 180), fps, config: SMOOTH_SPRING });

  return (
    <CinemaStage a={EMERALD} b={CYAN}>
      {frame < 180 && (
        <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', gap: 38 }}>
          {/* Airplane Mode Switch + Local Qwen3.5 4B/9B Proof */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 22, padding: '18px 36px', borderRadius: 999, background: 'rgba(10,18,36,0.95)', border: `2.5px solid ${airOn ? EMERALD : '#64748B'}`, boxShadow: airOn ? `0 0 54px ${EMERALD}44` : 'none' }}>
            <PlaneSVG color={airOn ? AMBER : '#94A3B8'} size={30} />
            <span style={{ fontSize: 28, fontWeight: 900, color: airOn ? AMBER : '#94A3B8' }}>{t.s5Airplane}</span>
            <div style={{ width: 84, height: 42, borderRadius: 999, background: airOn ? AMBER : '#334155', padding: 4, display: 'flex', alignItems: 'center' }}>
              <div style={{ width: 34, height: 34, borderRadius: '50%', background: '#FFF', transform: `translateX(${airOn ? 42 : 0}px)` }} />
            </div>
            {airOn && (
              <span style={{ fontFamily: FONT_MONO, fontSize: 23, fontWeight: 900, color: EMERALD }}>
                ● {t.s5LocalOk}
              </span>
            )}
          </div>

          {/* 3 Rock-Solid Live App Windows (Windows Desktop + Browser Playground + MCP/Hermes Terminal) */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 34 }}>
            {/* Window 1: Windows 11 Spatial Desktop */}
            <div style={{ width: 470, height: 370, borderRadius: 24, background: 'rgba(9,16,32,0.96)', border: `2.5px solid ${EMERALD}`, boxShadow: `0 28px 72px rgba(0,0,0,0.85), 0 0 36px ${EMERALD}28`, overflow: 'hidden', opacity: w1, transform: `translate3d(0, ${interpolate(w1, [0, 1], [32, 0], clamp)}px, 0)`, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div style={{ height: 42, padding: '0 18px', background: '#0E172B', borderBottom: `1px solid ${EMERALD}44`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontFamily: FONT_MONO, fontSize: 15, color: EMERALD, fontWeight: 900 }}>
                <span>● {t.s5Win1Title}</span>
                <span>F8</span>
              </div>
              <div style={{ position: 'relative', flex: 1, padding: 24 }}>
                <div style={{ width: 220, height: 120, borderRadius: 12, background: 'rgba(30,41,59,0.7)', border: `1.5px solid ${AMBER}88` }} />
                <div style={{ position: 'absolute', left: 110, top: 68, width: 280, height: 130, borderRadius: 12, background: 'rgba(10,20,38,0.96)', border: `2px solid ${EMERALD}`, padding: 14, fontFamily: FONT_MONO, fontSize: 15, color: EMERALD }}>
                  {t.s5Win1Locked}
                </div>
                <div style={{ position: 'absolute', right: 44, bottom: 26 }}>
                  <CursorSVG color={EMERALD} glow={EMERALD} size={34} />
                </div>
              </div>
              <div style={{ padding: '14px 20px', background: 'rgba(6,12,24,0.9)', fontSize: 19, fontWeight: 800, color: '#E2E8F0' }}>{t.s5Win1Sub}</div>
            </div>

            {/* Window 2: macOS / Linux Zero-GPU Browser Playground */}
            <div style={{ width: 490, height: 390, borderRadius: 24, background: 'rgba(9,16,32,0.98)', border: `2.5px solid ${CYAN}`, boxShadow: `0 32px 84px rgba(0,0,0,0.88), 0 0 42px ${CYAN}30`, overflow: 'hidden', opacity: w2, transform: `translate3d(0, ${interpolate(w2, [0, 1], [60, -10], clamp)}px, 0)`, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div style={{ height: 44, padding: '0 18px', background: '#0E172B', borderBottom: `1px solid ${CYAN}44`, display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#EF4444' }} />
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#F59E0B' }} />
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: EMERALD }} />
                <span style={{ marginLeft: 10, padding: '3px 14px', borderRadius: 99, background: '#070B14', fontFamily: FONT_MONO, fontSize: 14, color: CYAN }}>127.0.0.1:47610</span>
              </div>
              <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ fontSize: 23, fontWeight: 900, color: CYAN }}>{t.s5Win2Title}</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
                  {t.s5Win2Tabs.map((s, i) => (
                    <span key={i} style={{ padding: '6px 10px', borderRadius: 8, background: i === 0 ? CYAN : 'rgba(30,41,59,0.85)', color: i === 0 ? '#041214' : '#E2E8F0', fontFamily: FONT_MONO, fontSize: 13.5, fontWeight: 900 }}>{s}</span>
                  ))}
                </div>
                <div style={{ padding: '12px 16px', borderRadius: 10, background: '#070C17', border: `1.5px solid ${EMERALD}88`, fontFamily: FONT_MONO, fontSize: 19, color: EMERALD, fontWeight: 900 }}>
                  $ npm run demo
                </div>
              </div>
              <div style={{ padding: '14px 20px', background: 'rgba(6,12,24,0.9)', fontSize: 19, fontWeight: 800, color: '#E2E8F0' }}>{t.s5Win2Sub}</div>
            </div>

            {/* Window 3: Claude Code / Cursor MCP & Hermes Terminal */}
            <div style={{ width: 470, height: 370, borderRadius: 24, background: 'rgba(9,16,32,0.96)', border: `2.5px solid ${VIOLET}`, boxShadow: `0 28px 72px rgba(0,0,0,0.85), 0 0 36px ${VIOLET}28`, overflow: 'hidden', opacity: w3, transform: `translate3d(0, ${interpolate(w3, [0, 1], [32, 0], clamp)}px, 0)`, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div style={{ height: 42, padding: '0 18px', background: '#0E172B', borderBottom: `1px solid ${VIOLET}44`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontFamily: FONT_MONO, fontSize: 15, color: VIOLET, fontWeight: 900 }}>
                <span>● {t.s5Win3Title}</span>
                <span>MCP</span>
              </div>
              <div style={{ padding: 22, fontFamily: FONT_MONO, fontSize: 16, lineHeight: 1.75, color: '#CBD5E1' }}>
                <div style={{ color: VIOLET }}>&gt; zhidian_diff_compare</div>
                <div style={{ color: EMERALD }}>{'{ "highRisk": 2, "offline": true }'}</div>
                <div style={{ color: CYAN, marginTop: 10 }}>&gt; hermes /zhidian ready</div>
                <div style={{ color: AMBER }}>{'49/49 stdlib tests OK'}</div>
              </div>
              <div style={{ padding: '14px 20px', background: 'rgba(6,12,24,0.9)', fontSize: 19, fontWeight: 800, color: '#E2E8F0' }}>{t.s5Win3Sub}</div>
            </div>
          </div>
          <CinemaCaption text={t.s5SubEco} accent={EMERALD} enter={4} exit={176} />
        </AbsoluteFill>
      )}

      {frame >= 180 && (
        <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', gap: 30, opacity: endIn, transform: `scale(${interpolate(endIn, [0, 1], [0.9, 1], clamp)})` }}>
          <PointerEmblem size={134} />
          <div style={{ fontSize: 96, fontWeight: 900, letterSpacing: '-0.03em', background: `linear-gradient(92deg, #FFFFFF, ${EMERALD}, ${CYAN})`, WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', filter: 'drop-shadow(0 0 34px rgba(52,245,197,0.4))' }}>
            {t.s5EndTitle}
          </div>
          <div style={{ fontSize: 40, fontWeight: 900, color: '#F8FAFC', textAlign: 'center', maxWidth: 1440 }}>{t.s5EndHero}</div>
          <div style={{ marginTop: 12, padding: '22px 54px', borderRadius: 20, background: '#070C17', border: `3px solid ${EMERALD}`, boxShadow: `0 0 58px ${EMERALD}55`, fontFamily: FONT_MONO, fontSize: 38, fontWeight: 900, color: EMERALD }}>
            $ npm run demo
          </div>
          <div style={{ position: 'absolute', bottom: 44, fontFamily: FONT_MONO, fontSize: 21, color: '#94A3B8', fontWeight: 700 }}>
            {t.s5Trust}
          </div>
        </AbsoluteFill>
      )}
    </CinemaStage>
  );
};

export const V12CinemaFilm = ({ locale = 'zh' }) => {
  const t = locale === 'en' ? SCRIPT.en : SCRIPT.zh;
  return (
    <AbsoluteFill style={{ backgroundColor: '#03060E' }}>
      <Audio src={staticFile(`${t.assetDir}/audio_cinema_75s.mp3`)} volume={1.0} />
      <Sequence from={0} durationInFrames={285}><Act1TrashToCursor t={t} /></Sequence>
      <Sequence from={285} durationInFrames={390}><Act2SpatialControl t={t} /></Sequence>
      <Sequence from={675} durationInFrames={645}><Act3OfficeStudios t={t} /></Sequence>
      <Sequence from={1320} durationInFrames={585}><Act4PhotoTidyMemory t={t} /></Sequence>
      <Sequence from={1905} durationInFrames={345}><Act5OfflineFinale t={t} /></Sequence>
    </AbsoluteFill>
  );
};
