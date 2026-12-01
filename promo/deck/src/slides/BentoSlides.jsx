import React from 'react';
import { Img, interpolate, staticFile, useCurrentFrame } from 'remotion';
import {
  AnimatedCounter,
  BentoCard,
  C,
  CursorPointer,
  Eyebrow,
  FONT_MONO,
  ModelIcon,
  SlideShell,
  clamp,
  enterStyle,
  maskRevealStyle,
  tween,
  useEnter,
} from '../theme.jsx';

/* ============================================================================
 * SLIDE 01 — 纯净震撼封面 · PURE APPLE KEYNOTE TITLE STAGE
 * - 仅展示项目标题、核心一句话副标题与开源项目标识
 * - 零多余卡片堆砌、零模型名称、零页眉页脚干扰
 * ========================================================================== */
export const Slide01 = ({ noExitFade = false }) => {
  const frame = useCurrentFrame();
  const frameIn = useEnter(2, { damping: 22, stiffness: 110, mass: 0.95 });
  const eyeIn = useEnter(6);
  const titleIn = useEnter(12, { damping: 18, stiffness: 125, mass: 0.9 });
  const subIn = useEnter(22);
  const authorIn = useEnter(32);

  // Subtle breathing F8 selection reticle framing the Keynote title
  const breathe = Math.sin(frame / 38) * 6;
  const reticleW = interpolate(frameIn, [0, 1], [1160, 1420], clamp) + breathe;
  const reticleH = interpolate(frameIn, [0, 1], [540, 640], clamp) + breathe * 0.6;
  const cornerLen = 34;

  return (
    <SlideShell index={1} noExitFade={noExitFade} showFooter={false}>
      {/* Centerpiece Ambient Emerald-Cyan Halo */}
      <div style={{
        position: 'absolute',
        left: '50%',
        top: '48%',
        width: 1180,
        height: 620,
        transform: 'translate(-50%, -50%)',
        background: 'radial-gradient(ellipse at center, rgba(52, 245, 197, 0.095) 0%, rgba(56, 189, 248, 0.05) 42%, rgba(6, 8, 13, 0) 74%)',
        pointerEvents: 'none',
      }} />

      {/* Restrained Precision F8 Corner Reticle (Subtle Keynote Stage Framing) */}
      <div style={{
        position: 'absolute',
        left: '50%',
        top: '50%',
        width: reticleW,
        height: reticleH,
        transform: 'translate(-50%, -50%)',
        opacity: interpolate(frameIn, [0, 1], [0, 0.78], clamp),
        pointerEvents: 'none',
      }}>
        {/* Top-Left Bracket */}
        <div style={{
          position: 'absolute', left: 0, top: 0, width: cornerLen, height: cornerLen,
          borderLeft: `2px solid ${C.mint}`, borderTop: `2px solid ${C.mint}`, borderTopLeftRadius: 10,
        }} />
        {/* Top-Right Bracket */}
        <div style={{
          position: 'absolute', right: 0, top: 0, width: cornerLen, height: cornerLen,
          borderRight: `2px solid ${C.cyan}`, borderTop: `2px solid ${C.cyan}`, borderTopRightRadius: 10,
        }} />
        {/* Bottom-Left Bracket */}
        <div style={{
          position: 'absolute', left: 0, bottom: 0, width: cornerLen, height: cornerLen,
          borderLeft: `2px solid ${C.cyan}`, borderBottom: `2px solid ${C.cyan}`, borderBottomLeftRadius: 10,
        }} />
        {/* Bottom-Right Bracket */}
        <div style={{
          position: 'absolute', right: 0, bottom: 0, width: cornerLen, height: cornerLen,
          borderRight: `2px solid ${C.mint}`, borderBottom: `2px solid ${C.mint}`, borderBottomRightRadius: 10,
        }} />

        {/* Subtle F8 Coordinate Tag on Top-Left Reticle Corner */}
        <div style={{
          position: 'absolute', left: 16, top: -14,
          padding: '2px 12px', borderRadius: 6,
          background: C.bg,
          fontFamily: FONT_MONO, fontSize: 13, fontWeight: 700,
          color: C.mint, letterSpacing: 2,
        }}>
          F8 · SCREEN-NATIVE AGENT
        </div>
      </div>

      {/* Pure Centered Keynote Typography Stack */}
      <div style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
        padding: '0 120px',
      }}>
        {/* Track Eyebrow */}
        <div style={{
          fontFamily: FONT_MONO,
          fontSize: 16,
          fontWeight: 700,
          color: C.mint,
          letterSpacing: 3.2,
          marginBottom: 34,
          ...enterStyle(eyeIn, 16, 1),
        }}>
          ZHIDIAN OPEN SOURCE · SCREEN-NATIVE AI WORKBENCH
        </div>

        {/* Monumental Display Title */}
        <div style={{
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'center',
          gap: 24,
          ...maskRevealStyle(titleIn, 34),
        }}>
          <span style={{
            fontSize: 128,
            fontWeight: 900,
            letterSpacing: -4.2,
            lineHeight: 1.02,
            color: C.text,
          }}>
            指点 ZhiDian
          </span>
          <span style={{
            fontFamily: FONT_MONO,
            fontSize: 28,
            fontWeight: 800,
            color: C.cyan,
            background: 'rgba(56, 189, 248, 0.12)',
            border: '1px solid rgba(56, 189, 248, 0.32)',
            padding: '7px 18px',
            borderRadius: 12,
            letterSpacing: 0.8,
            transform: 'translateY(-14px)',
          }}>
            v0.5
          </span>
        </div>

        {/* Concise Core Tagline */}
        <div style={{
          fontSize: 36,
          fontWeight: 600,
          color: C.soft,
          letterSpacing: -0.4,
          lineHeight: 1.4,
          marginTop: 32,
          ...enterStyle(subIn, 22, 0.99),
        }}>
          按一下 <span style={{ fontFamily: FONT_MONO, color: C.mint, fontWeight: 800 }}>F8</span>，圈住桌面的文件就能原地办完事
        </div>

        <div style={{
          fontFamily: FONT_MONO,
          fontSize: 16,
          color: C.dim,
          letterSpacing: 2.4,
          marginTop: 14,
          ...enterStyle(subIn, 18, 1),
        }}>
          OFFLINE-FIRST · DETERMINISTIC OFFICE ENGINE · DUAL-CURSOR COLLABORATION
        </div>

        {/* Hairline Divider + Single-Time Speakers Credit */}
        <div style={{
          marginTop: 58,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 20,
          ...enterStyle(authorIn, 18, 1),
        }}>
          <div style={{
            width: 112,
            height: 2,
            borderRadius: 2,
            background: `linear-gradient(90deg, rgba(52,245,197,0), ${C.mint}, rgba(56,189,248,0))`,
          }} />
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: 16,
            fontSize: 22,
            color: C.muted,
            letterSpacing: 0.8,
          }}>
            <span style={{ fontSize: 16, fontFamily: FONT_MONO, color: C.dim, letterSpacing: 2 }}>
              OPEN SOURCE
            </span>
            <span style={{ fontSize: 26, fontWeight: 800, fontFamily: FONT_MONO, color: C.text, letterSpacing: 1.0 }}>
              misakamikotoghr-5205/ZhiDian-Open
            </span>
          </div>
        </div>
      </div>
    </SlideShell>
  );
};

/* ============================================================================
 * SLIDE 02 — 痛点破局与交互革命 · 6步搬运 vs F8两步原地闭环 + 双光标
 * ========================================================================== */
export const Slide02 = ({ noExitFade = false }) => {
  const frame = useCurrentFrame();
  const leftIn = useEnter(6);
  const rightIn = useEnter(14);
  const rowIn = useEnter(26);

  // Dual-cursor animation on Q3 Audit Spreadsheet (lands cleanly on Row #04 without covering numbers)
  const aiMove = tween(frame, 20, 62, 0, 1);
  const aiX = interpolate(aiMove, [0, 1], [88, 286], clamp);
  const aiY = interpolate(aiMove, [0, 1], [74, 248], clamp);
  const aiRipple = frame >= 60 ? interpolate((frame - 60) % 66, [0, 44], [0, 1], clamp) : 0;

  return (
    <SlideShell
      index={2}
      section="交互范式重构"
      sectionEn="WORKFLOW REVOLUTION"
      title="告别传统聊天框“六步搬运工”，F8 两步原地闭环 + 人机双光标"
      subtitle="把 AI 从浏览器标签页拉回真实桌面现场：文件在哪，指点就在哪原地交活，操作路径缩短 82%"
      noExitFade={noExitFade}
    >
      {/* TOP BENTO ROW (y: 196, height: 484) */}
      <div style={{
        position: 'absolute', left: 72, top: 196, width: 1776, height: 484,
        display: 'grid', gridTemplateColumns: '660px 1fr', gap: 20,
      }}>
        {/* Left Card: Legacy 6-Step Friction */}
        <BentoCard glow="coral" padding={30} style={{
          display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
          ...enterStyle(leftIn, 24, 0.985),
        }}>
          <div>
            <Eyebrow index="PAIN" label="传统云端 Chatbot 的办公断点" right="~3 分钟 / 次" color={C.coral} />
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 18 }}>
              <div style={{ fontSize: 30, fontWeight: 800, color: C.text, letterSpacing: -0.5 }}>
                6 步跨窗口搬运与泄密风险
              </div>
              <span style={{ fontFamily: FONT_MONO, fontSize: 14, fontWeight: 700, color: C.coral }}>
                政企内网直接不可用
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              {[
                ['01 切离现场', '中断正在审阅的合同或报表窗口'],
                ['02 翻找路径', '在深层资源管理器目录里大海捞针'],
                ['03 公网上传', '红头文件/财务底稿出域，触碰合规红线'],
                ['04 手敲长文', '反复描述背景、格式要求与表头结构'],
                ['05 格式崩坏', '流式吐出 Markdown，合并单元格全乱'],
                ['06 下载重命名', '手动另存、改名再拷回原项目目录'],
              ].map(([t, d], idx) => (
                <div key={idx} style={{
                  padding: '13px 15px', borderRadius: 14,
                  background: 'rgba(251, 113, 133, 0.05)',
                  border: '1px solid rgba(251, 113, 133, 0.16)',
                }}>
                  <div style={{ fontSize: 15.5, fontWeight: 700, color: '#FDA4AF' }}>{t}</div>
                  <div style={{ fontSize: 13, color: C.muted, marginTop: 4, lineHeight: 1.4 }}>{d}</div>
                </div>
              ))}
            </div>
          </div>

          <div style={{
            paddingTop: 14, borderTop: `1px solid ${C.line}`,
            display: 'flex', justifyContent: 'space-between', fontSize: 14, color: C.muted,
          }}>
            <span>核心症结：AI 看不见桌面真实文件句柄，也写不回原生 Office 母版</span>
            <span style={{ fontFamily: FONT_MONO, color: C.coral, fontWeight: 700 }}>HIGH FRICTION</span>
          </div>
        </BentoCard>

        {/* Right Card: ZhiDian 2-Step In-Place Loop + Live Dual-Cursor Stage */}
        <BentoCard elevated glow="mint" padding={30} style={{
          display: 'grid', gridTemplateColumns: '470px 1fr', gap: 26,
          ...enterStyle(rightIn, 24, 0.985),
        }}>
          {/* Left Half: 2-Step Loop */}
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div>
              <Eyebrow index="ZHIDIAN v0.5" label="两步原地闭环" right="-82% 操作步骤" color={C.mint} />
              <div style={{ fontSize: 30, fontWeight: 800, color: C.text, letterSpacing: -0.5 }}>
                3 秒完成，文件就在手边生成
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 20 }}>
                <div style={{
                  padding: '18px 20px', borderRadius: 16,
                  background: 'rgba(52, 245, 197, 0.08)',
                  border: '1px solid rgba(52, 245, 197, 0.28)',
                }}>
                  <div style={{ fontFamily: FONT_MONO, fontSize: 13, fontWeight: 800, color: C.mint }}>
                    STEP 01 · 按下 F8 一指 / 右键多选
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 700, color: C.text, marginTop: 6 }}>
                    左键框选单文件，或跨窗口右键暂存 @1 @2
                  </div>
                  <div style={{ fontSize: 14, color: C.muted, marginTop: 4 }}>
                    自动提取真实磁盘路径、选区文本与屏幕上下文，零手动上传
                  </div>
                </div>

                <div style={{
                  padding: '18px 20px', borderRadius: 16,
                  background: 'rgba(56, 189, 248, 0.08)',
                  border: '1px solid rgba(56, 189, 248, 0.28)',
                }}>
                  <div style={{ fontFamily: FONT_MONO, fontSize: 13, fontWeight: 800, color: C.cyan }}>
                    STEP 02 · 点击推荐动作胶囊 / 动嘴说一句
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 700, color: C.text, marginTop: 6 }}>
                    确定性引擎原地落盘可编辑 PPTX / DOCX / XLSX
                  </div>
                  <div style={{ fontSize: 14, color: C.muted, marginTop: 4 }}>
                    成品自动出现在原文件同级目录，一键打开核验或撤回
                  </div>
                </div>
              </div>
            </div>

            <div style={{
              display: 'flex', alignItems: 'center', gap: 18,
              paddingTop: 14, borderTop: `1px solid ${C.line}`,
            }}>
              <div>
                <span style={{ fontFamily: FONT_MONO, fontSize: 28, fontWeight: 900, color: C.mint }}>3.0s</span>
                <span style={{ fontSize: 14, color: C.muted, marginLeft: 8 }}>端到端极速闭环</span>
              </div>
              <span style={{ color: C.dim }}>|</span>
              <div>
                <span style={{ fontFamily: FONT_MONO, fontSize: 28, fontWeight: 900, color: C.cyan }}>0 Byte</span>
                <span style={{ fontSize: 14, color: C.muted, marginLeft: 8 }}>敏感文档公网上传</span>
              </div>
            </div>
          </div>

          {/* Right Half: Pointer LoRA Dual-Cursor Live Audit Stage */}
          <div style={{
            borderRadius: 18, background: 'rgba(7, 11, 18, 0.9)',
            border: `1px solid ${C.line}`, padding: 20,
            position: 'relative', display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
          }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 700, color: C.cyan }}>
                  POINTER LORA · 人机双光标协同定位
                </span>
                <span style={{ fontFamily: FONT_MONO, fontSize: 12, color: C.mint }}>
                  @1 合同 vs @2 结算单
                </span>
              </div>

              {/* Simulated Audit Spreadsheet */}
              <div style={{ borderRadius: 12, overflow: 'hidden', border: `1px solid ${C.line}` }}>
                <div style={{
                  display: 'grid', gridTemplateColumns: '1.3fr 1fr 1fr 0.9fr',
                  padding: '10px 14px', background: 'rgba(255,255,255,0.05)',
                  fontFamily: FONT_MONO, fontSize: 12, color: C.muted, fontWeight: 700,
                }}>
                  <span>科目名称</span>
                  <span>合同约定价</span>
                  <span>实际报销额</span>
                  <span>核验状态</span>
                </div>
                {[
                  ['#01 服务器机柜租赁', '¥ 84,000', '¥ 84,000', '一致', false],
                  ['#02 光纤专网接入费', '¥ 36,500', '¥ 36,500', '一致', false],
                  ['#03 展台搭建工程款', '¥ 120,000', '¥ 120,000', '一致', false],
                  ['#04 华东冷链物流费', '¥ 120,600', '¥ 142,800', '+18.4% 超支', true],
                ].map(([item, a, b, st, warn], i) => (
                  <div key={i} style={{
                    display: 'grid', gridTemplateColumns: '1.3fr 1fr 1fr 0.9fr',
                    padding: '13px 14px',
                    borderTop: `1px solid ${C.line}`,
                    background: warn && aiMove > 0.78 ? 'rgba(251, 113, 133, 0.14)' : 'transparent',
                    fontSize: 13.5,
                  }}>
                    <span style={{ color: C.text, fontWeight: warn ? 700 : 500 }}>{item}</span>
                    <span style={{ fontFamily: FONT_MONO, color: C.muted }}>{a}</span>
                    <span style={{ fontFamily: FONT_MONO, color: warn ? C.coral : C.soft, fontWeight: warn ? 800 : 500 }}>{b}</span>
                    <span style={{
                      fontFamily: FONT_MONO, fontSize: 12, fontWeight: 700,
                      color: warn ? C.coral : C.mint,
                    }}>
                      {st}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* User Physical Cursor (White, untouched in open space) */}
            <CursorPointer x={44} y={292} color="#F8FAFC" label="用户主鼠标 (自由操作)" scale={0.9} />

            {/* ZhiDian Pointer LoRA Secondary Cursor (Emerald, lands cleanly on Row #04 anomaly) */}
            <CursorPointer
              x={aiX}
              y={aiY}
              color={C.mint}
              label="AI 副光标 · 定位超支 +¥22,200"
              ripple={aiRipple}
              scale={0.95}
            />

            <div style={{
              fontSize: 13.5, color: C.soft,
              padding: '10px 14px', borderRadius: 10,
              background: 'rgba(255,255,255,0.04)',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            }}>
              <span>自研 <strong style={{ color: C.mint }}>Qwen3.5-VL Pointer LoRA</strong> 推理屏幕坐标</span>
              <span style={{ fontFamily: FONT_MONO, fontSize: 12, color: C.cyan }}>不抢焦点 · 直指病灶</span>
            </div>
          </div>
        </BentoCard>
      </div>

      {/* BOTTOM BENTO ROW: 4 Precision Interaction Pillars (y: 700, height: 314) */}
      <div style={{
        position: 'absolute', left: 72, top: 700, width: 1776, height: 314,
        display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 20,
        ...enterStyle(rowIn, 24, 0.99),
      }}>
        {[
          {
            idx: '01 / COMPACT UI',
            title: '340px 极简无感胶囊',
            metric: '340 px',
            color: C.mint,
            desc: '砍掉臃肿聊天历史树与多余设置项；左键点选立办、滚轮缩放选区、Esc 毫秒退出，专注不打断。',
          },
          {
            idx: '02 / MULTI-FILE STAGE',
            title: '跨窗口右键防竞态暂存',
            metric: '@1 + @2',
            color: C.cyan,
            desc: '支持连续跨文件夹右键将合同、报价表、发票攒入暂存槽；底层 Epoch 状态锁彻底消灭异步取消串台。',
          },
          {
            idx: '03 / BOUNDED VOICE',
            title: '60s 有界安全语音听写',
            metric: '≤ 60 sec',
            color: C.amber,
            desc: '按住说话直连“抽第 3-5 页转 PDF / 整理成红头公文”；严格 60 秒内存上限，绝不后台常驻偷听。',
          },
          {
            idx: '04 / ZERO-CONFIG BOOT',
            title: '免装环境开箱即跑',
            metric: '0 依赖',
            color: C.mint,
            desc: '内置 llama.cpp 推理运行时与动态链接库符号链，无需用户安装 Python、CUDA 或配置 API Key。',
          },
        ].map((item, i) => (
          <BentoCard key={i} padding={26} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 700, color: C.dim, letterSpacing: 1.2 }}>
                  {item.idx}
                </span>
                <span style={{ fontFamily: FONT_MONO, fontSize: 22, fontWeight: 900, color: item.color }}>
                  {item.metric}
                </span>
              </div>
              <div style={{ fontSize: 22, fontWeight: 800, color: C.text, marginTop: 14, letterSpacing: -0.3 }}>
                {item.title}
              </div>
              <div style={{ fontSize: 15, color: C.muted, marginTop: 10, lineHeight: 1.58 }}>
                {item.desc}
              </div>
            </div>
            <div style={{ height: 3, width: 48, borderRadius: 2, background: item.color, opacity: 0.8 }} />
          </BentoCard>
        ))}
      </div>
    </SlideShell>
  );
};

/* ============================================================================
 * SLIDE 03 — 三大硬核底层架构 · SHELL COM × 确定性引擎 × QWEN3.5 LORA
 * ========================================================================== */
export const Slide03 = ({ noExitFade = false }) => {
  const frame = useCurrentFrame();
  const c1 = useEnter(6);
  const c2 = useEnter(13);
  const c3 = useEnter(20);
  const pipeIn = useEnter(28);

  const baseBar = tween(frame, 24, 62, 0, 51.3);
  const loraBar = tween(frame, 30, 74, 0, 89.5);
  const jsonBar = tween(frame, 36, 78, 0, 100);
  const dashOffset = -(frame * 2.4);

  return (
    <SlideShell
      index={3}
      section="硬核底层架构"
      sectionEn="CORE ARCHITECTURE"
      title="不靠截图盲猜、不赌大模型排版：三层确定性端侧智能体架构"
      subtitle="Windows Shell COM 几何防遮挡 × 20+ 原生可编辑 Office 引擎 × 单卡 3060 实训 3.4MB 高精度办公 LoRA"
      noExitFade={noExitFade}
    >
      {/* TOP 3 ARCHITECTURE PILLARS (y: 196, height: 528) */}
      <div style={{
        position: 'absolute', left: 72, top: 196, width: 1776, height: 528,
        display: 'grid', gridTemplateColumns: '520px 668px 548px', gap: 20,
      }}>
        {/* Pillar 1: OS Shell COM + HWND Z-Order */}
        <BentoCard glow="cyan" padding={28} style={{
          display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
          ...enterStyle(c1, 24, 0.985),
        }}>
          <div>
            <Eyebrow index="LAYER 01" label="OS 真实句柄与防遮挡" right="100% 真路径" color={C.cyan} />
            <div style={{ fontSize: 25, fontWeight: 800, color: C.text, letterSpacing: -0.4 }}>
              Shell COM 几何命中 + Z-Order 裁剪
            </div>
            <div style={{ fontSize: 14.5, color: C.muted, marginTop: 8, lineHeight: 1.55 }}>
              纯视觉 Agent 遇到桌面截断文件名（<code style={{ color: C.soft }}>2026采购合...</code>）必猜错。指点直连系统底层接口：
            </div>

            <div style={{
              marginTop: 18, padding: 18, borderRadius: 16,
              background: 'rgba(7, 11, 18, 0.82)', border: `1px solid ${C.line}`,
              display: 'flex', flexDirection: 'column', gap: 12,
            }}>
              {[
                { tag: 'IShellWindows', title: 'COM 接口枚举桌面与资源管理器项', desc: '直接读取完整磁盘绝对路径与选中态句柄', c: C.cyan },
                { tag: 'EnumWindows', title: '顶层窗口 HWND Z-Order 遮挡求交', desc: '精确减去上层浏览器/聊天窗覆盖矩形，绝不误抓后台图标', c: C.mint },
                { tag: 'UIA / Win32', title: '高 DPI 多屏物理像素坐标归一', desc: '完美适配 125% / 150% / 200% 混合缩放双显示器', c: C.amber },
              ].map((row, idx) => (
                <div key={idx} style={{
                  padding: '11px 14px', borderRadius: 12,
                  background: 'rgba(255,255,255,0.03)',
                  borderLeft: `3px solid ${row.c}`,
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 15, fontWeight: 700, color: C.text }}>{row.title}</span>
                    <span style={{ fontFamily: FONT_MONO, fontSize: 11.5, color: row.c, fontWeight: 700 }}>{row.tag}</span>
                  </div>
                  <div style={{ fontSize: 13, color: C.muted, marginTop: 3 }}>{row.desc}</div>
                </div>
              ))}
            </div>
          </div>

          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            paddingTop: 12, borderTop: `1px solid ${C.line}`, fontSize: 13.5, color: C.soft,
          }}>
            <span>截断文件名召回率 <strong style={{ color: C.cyan }}>100%</strong></span>
            <span>被遮挡图标误抓率 <strong style={{ color: C.mint }}>0.0%</strong></span>
          </div>
        </BentoCard>

        {/* Pillar 2: 20+ Deterministic Office / PDF Engine with Real Screenshots */}
        <BentoCard elevated glow="mint" padding={28} style={{
          display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
          ...enterStyle(c2, 24, 0.985),
        }}>
          <div>
            <Eyebrow index="LAYER 02" label="20+ 确定性文档执行引擎" right="零数字幻觉" color={C.mint} />
            <div style={{ fontSize: 25, fontWeight: 800, color: C.text, letterSpacing: -0.4 }}>
              大模型只管听懂意图，排版与算术交给确定性代码
            </div>
            <div style={{ fontSize: 14.5, color: C.muted, marginTop: 8, lineHeight: 1.52 }}>
              原生生成可二次编辑的商务蓝 / 极简灰 / 暖调纸三套母版 PPTX、27×11 宽表自动分页续表头、标准红头公文 DOCX。
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.25fr 1fr', gap: 14, marginTop: 16 }}>
              <div style={{
                borderRadius: 14, overflow: 'hidden', border: `1px solid ${C.line}`,
                background: '#080C14',
              }}>
                <div style={{
                  padding: '6px 12px', fontSize: 12, fontFamily: FONT_MONO, color: C.mint,
                  borderBottom: `1px solid ${C.line}`, background: 'rgba(255,255,255,0.03)',
                }}>
                  原生母版 PPTX (商务蓝/极简灰/暖调纸)
                </div>
                <Img
                  src={staticFile('assets/deck.png')}
                  style={{ width: '100%', height: 214, objectFit: 'cover', display: 'block' }}
                />
              </div>

              <div style={{
                borderRadius: 14, overflow: 'hidden', border: `1px solid ${C.line}`,
                background: '#080C14', display: 'flex', flexDirection: 'column',
              }}>
                <div style={{
                  padding: '6px 12px', fontSize: 12, fontFamily: FONT_MONO, color: C.cyan,
                  borderBottom: `1px solid ${C.line}`, background: 'rgba(255,255,255,0.03)',
                }}>
                  Word 公文一键规范前后实拍
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, padding: 6, height: 214 }}>
                  <div style={{ position: 'relative', borderRadius: 8, overflow: 'hidden' }}>
                    <Img src={staticFile('assets/word-before.png')} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    <span style={{
                      position: 'absolute', left: 6, bottom: 6, fontSize: 11, fontWeight: 700,
                      background: 'rgba(0,0,0,0.75)', color: C.coral, padding: '2px 7px', borderRadius: 4,
                    }}>改前杂乱</span>
                  </div>
                  <div style={{ position: 'relative', borderRadius: 8, overflow: 'hidden' }}>
                    <Img src={staticFile('assets/word-after.png')} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    <span style={{
                      position: 'absolute', left: 6, bottom: 6, fontSize: 11, fontWeight: 700,
                      background: 'rgba(4,28,20,0.88)', color: C.mint, padding: '2px 7px', borderRadius: 4,
                    }}>规范公文</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div style={{
            display: 'flex', gap: 10, flexWrap: 'wrap',
            paddingTop: 12, borderTop: `1px solid ${C.line}`,
          }}>
            {['PPTX 三主题母版', 'XLSX 跨表公式核对', 'DOCX 公文规范重排', 'PDF 拆分合并/页码提取', 'OCR 扫描件还原'].map((chip, i) => (
              <span key={i} style={{
                fontSize: 12.5, fontWeight: 600, color: C.soft,
                padding: '4px 11px', borderRadius: 999,
                background: 'rgba(255,255,255,0.05)',
              }}>
                {chip}
              </span>
            ))}
          </div>
        </BentoCard>

        {/* Pillar 3: Qwen3.5 Auto-Tiering + 3.4MB Office LoRA Benchmark */}
        <BentoCard glow="amber" padding={28} style={{
          display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
          ...enterStyle(c3, 24, 0.985),
        }}>
          <div>
            <Eyebrow index="LAYER 03" label="Qwen3.5 双档 + 自研 LoRA" right="+38.2% 跃升" color={C.amber} />
            <div style={{ fontSize: 25, fontWeight: 800, color: C.text, letterSpacing: -0.4 }}>
              3.4MB 轻量权重，小模型跑出旗舰级准确率
            </div>
            <div style={{ fontSize: 14.5, color: C.muted, marginTop: 8, lineHeight: 1.52 }}>
              内存感知自动选档（<code style={{ color: C.soft }}>&lt;12GB</code> 跑 <code style={{ color: C.mint }}>0.8B</code> 仅占 600MB；<code style={{ color: C.soft }}>≥12GB</code> 跑 <code style={{ color: C.cyan }}>4B</code>）。单张 RTX 3060 实训 76 题留出集盲测：
            </div>

            <div style={{ marginTop: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, marginBottom: 6 }}>
                  <span style={{ color: C.muted }}>Qwen3.5-0.8B 原始基座 (39 / 76)</span>
                  <span style={{ fontFamily: FONT_MONO, fontWeight: 700, color: C.muted }}>{baseBar.toFixed(1)}%</span>
                </div>
                <div style={{ height: 14, borderRadius: 999, background: 'rgba(255,255,255,0.06)', overflow: 'hidden' }}>
                  <div style={{ width: `${baseBar}%`, height: '100%', borderRadius: 999, background: '#64748B' }} />
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14.5, marginBottom: 6 }}>
                  <span style={{ color: C.text, fontWeight: 700 }}>+ 指点 Office Action LoRA (68 / 76)</span>
                  <span style={{ fontFamily: FONT_MONO, fontWeight: 900, fontSize: 18, color: C.mint }}>{loraBar.toFixed(1)}%</span>
                </div>
                <div style={{ height: 18, borderRadius: 999, background: 'rgba(52, 245, 197, 0.10)', overflow: 'hidden' }}>
                  <div style={{
                    width: `${loraBar}%`, height: '100%', borderRadius: 999,
                    background: `linear-gradient(90deg, ${C.mint}, ${C.cyan})`,
                  }} />
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, marginBottom: 6 }}>
                  <span style={{ color: C.soft }}>严格动作 Schema JSON 合法率 (76 / 76)</span>
                  <span style={{ fontFamily: FONT_MONO, fontWeight: 800, color: C.amber }}>{jsonBar.toFixed(0)}%</span>
                </div>
                <div style={{ height: 12, borderRadius: 999, background: 'rgba(255,255,255,0.06)', overflow: 'hidden' }}>
                  <div style={{ width: `${jsonBar}%`, height: '100%', borderRadius: 999, background: C.amber }} />
                </div>
              </div>
            </div>
          </div>

          <div style={{
            padding: '12px 14px', borderRadius: 12,
            background: 'rgba(245, 158, 11, 0.08)',
            border: '1px solid rgba(245, 158, 11, 0.22)',
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            fontSize: 13.5,
          }}>
            <span style={{ color: C.soft }}>魔搭 ModelScope 已发布双 LoRA 权重</span>
            <span style={{ fontFamily: FONT_MONO, fontWeight: 800, color: C.amber }}>3.4 MB GGUF/PEFT</span>
          </div>
        </BentoCard>
      </div>

      {/* BOTTOM END-TO-END DATAFLOW PIPELINE + MCP SERVER (y: 744, height: 270) */}
      <BentoCard padding={26} style={{
        position: 'absolute', left: 72, top: 744, width: 1776, height: 270,
        display: 'grid', gridTemplateColumns: '1fr 340px', gap: 28, alignItems: 'center',
        ...enterStyle(pipeIn, 22, 0.99),
      }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ fontFamily: FONT_MONO, fontSize: 13, fontWeight: 800, color: C.mint, letterSpacing: 1.5 }}>
                END-TO-END DETERMINISTIC PIPELINE &amp; MCP PROTOCOL
              </span>
              <span style={{ fontSize: 14, color: C.muted }}>
                不仅自身闭环，更通过标准 <strong style={{ color: C.soft }}>zhidian-mcp</strong> 将桌面感知与文档引擎开放给外部智能体
              </span>
            </div>
          </div>

          <div style={{ position: 'relative' }}>
            <svg width="1340" height="24" style={{ position: 'absolute', left: 20, top: 54, zIndex: 1 }}>
              <line x1="0" y1="12" x2="1300" y2="12" stroke="rgba(226,232,240,0.12)" strokeWidth="2" />
              <line
                x1="0" y1="12" x2="1300" y2="12"
                stroke={C.mint} strokeWidth="3"
                strokeDasharray="18 26"
                strokeDashoffset={dashOffset}
              />
            </svg>

            <div style={{ position: 'relative', zIndex: 2, display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 18 }}>
              {[
                { step: '01 · 屏幕捕获', title: 'F8 / 右键 / 60s 语音', sub: 'Shell COM + Z-Order 真句柄', color: C.cyan },
                { step: '02 · 端侧路由', title: 'Qwen3.5 + 双 LoRA', sub: '<350ms 规划严格 JSON 动作', color: C.mint },
                { step: '03 · 确定性执行', title: '20+ 原生文档引擎', sub: 'PPTX / DOCX / XLSX / PDF 落盘', color: C.amber },
                { step: '04 · 生态互联', title: '标准 MCP Server', sub: '赋能 Claude / Cursor / Hermes', color: C.cyan },
              ].map((s, i) => (
                <div key={i} style={{
                  padding: '18px 20px', borderRadius: 16,
                  background: 'rgba(10, 15, 25, 0.96)',
                  border: `1px solid ${C.lineStrong}`,
                }}>
                  <div style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: s.color }}>{s.step}</div>
                  <div style={{ fontSize: 19, fontWeight: 800, color: C.text, marginTop: 6 }}>{s.title}</div>
                  <div style={{ fontSize: 13.5, color: C.muted, marginTop: 4 }}>{s.sub}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div style={{
          borderRadius: 16, overflow: 'hidden', border: `1px solid ${C.lineStrong}`,
          background: C.bgDeep, height: 216, display: 'flex', flexDirection: 'column',
        }}>
          <div style={{
            padding: '6px 12px', fontFamily: FONT_MONO, fontSize: 11.5, color: C.cyan,
            borderBottom: `1px solid ${C.line}`, background: 'rgba(255,255,255,0.03)',
          }}>
            硬件感知模型管理实拍 (v0.5)
          </div>
          <Img
            src={staticFile('assets/shots/v05-settings-basic.png')}
            style={{ width: '100%', height: 186, objectFit: 'cover', objectPosition: 'center top' }}
          />
        </div>
      </BentoCard>
    </SlideShell>
  );
};

/* ============================================================================
 * SLIDE 04 — 工程架构支柱与竞争护城河 · ENGINEERING PILLARS & MOAT
 * - 展示三大核心工程支柱、自动化验证体系与四维竞争差异化壁垒
 * ========================================================================== */
export const Slide04 = ({ noExitFade = false }) => {
  const topIn = useEnter(6);
  const botL = useEnter(18);
  const botR = useEnter(24);

  return (
    <SlideShell
      index={4}
      section="工程架构与竞争护城河"
      sectionEn="ENGINEERING PILLARS & MOAT"
      title="三大核心工程支柱 × 工业级全绿验证 × 四维竞争壁垒"
      subtitle="按界面交互、系统状态几何与渲染评测闭环模块化拆解，以确定性工程交付离线桌面智能体"
      noExitFade={noExitFade}
    >
      {/* TOP HERO BENTO: 3 Engineering Pillars (y: 196, height: 360) */}
      <BentoCard elevated glow="mint" padding={28} style={{
        position: 'absolute', left: 72, top: 196, width: 1776, height: 360,
        display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
        ...enterStyle(topIn, 24, 0.985),
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <span style={{
              fontFamily: FONT_MONO, fontSize: 13, fontWeight: 800,
              color: C.ink, background: C.mint, padding: '4px 12px', borderRadius: 6, letterSpacing: 1,
            }}>
              ENGINEERING PILLARS
            </span>
            <span style={{ fontSize: 19, fontWeight: 700, color: C.soft }}>
              三大工程支柱解耦协作 · 全栈构建指点桌面客户端与确定性引擎
            </span>
          </div>
          <span style={{ fontFamily: FONT_MONO, fontSize: 13, color: C.muted, letterSpacing: 1.2 }}>
            MODULAR DETERMINISTIC ENGINEERING
          </span>
        </div>

        {/* 3 Pillar Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 20 }}>
          {[
            {
              iconKey: 'ui',
              model: 'Spatial UI Engine',
              badge: 'UI & INTERACTION',
              color: '#EA8A6A',
              title: '桌面原生交互与微动效精雕',
              desc: '严格 CSP 零内联样式悬浮交互界面、F8 选区丝滑拖拽反馈与 Pointer 双光标平滑插值轨迹打磨。',
              stat: '严格 CSP · 无感悬浮交互体验',
            },
            {
              iconKey: 'systems',
              model: 'Z-Order & Safety',
              badge: 'SYSTEMS & GEOMETRY',
              color: '#22D397',
              title: '底层几何防遮挡与防竞态推理',
              desc: 'Windows HWND Z-Order 顶层矩形求交裁剪、跨窗口右键多选 Epoch 防竞态状态锁与物理鼠标急停安全边界。',
              stat: '0 遮挡误抓 · 0 异步竞态泄漏',
            },
            {
              iconKey: 'eval',
              model: 'Eval & Verification',
              badge: 'EVAL & FULL-STACK',
              color: '#60A5FA',
              title: '全栈联调、渲染审查与评测闭环',
              desc: '自动化版面渲染审查、合成留出集门禁基准、标准 MCP 协议栈与离线发行校验管线。',
              stat: '自动化单元 + 黑盒 E2E 全绿',
            },
          ].map((m, idx) => (
            <div key={idx} style={{
              padding: '20px 24px', borderRadius: 18,
              background: 'rgba(8, 13, 22, 0.82)',
              border: `1px solid ${C.line}`,
              display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
              height: 244,
            }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <ModelIcon model={m.iconKey} size={56} />
                    <div>
                      <div style={{ fontFamily: FONT_MONO, fontSize: 23, fontWeight: 900, color: m.color, letterSpacing: -0.4 }}>
                        {m.model}
                      </div>
                      <div style={{ fontFamily: FONT_MONO, fontSize: 11.5, color: C.dim, fontWeight: 700, letterSpacing: 1, marginTop: 2 }}>
                        {m.badge}
                      </div>
                    </div>
                  </div>
                </div>

                <div style={{ fontSize: 17.5, fontWeight: 700, color: C.text, marginTop: 14 }}>
                  {m.title}
                </div>
                <div style={{ fontSize: 14, color: C.muted, marginTop: 6, lineHeight: 1.52 }}>
                  {m.desc}
                </div>
              </div>

              <div style={{
                paddingTop: 10, borderTop: `1px solid ${C.line}`,
                fontFamily: FONT_MONO, fontSize: 13, fontWeight: 700, color: m.color,
              }}>
                ✓ {m.stat}
              </div>
            </div>
          ))}
        </div>
      </BentoCard>

      {/* BOTTOM ROW: Left Engineering Verification + Right Competitive Moat (y: 576, height: 438) */}
      <div style={{
        position: 'absolute', left: 72, top: 576, width: 1776, height: 438,
        display: 'grid', gridTemplateColumns: '720px 1fr', gap: 20,
      }}>
        {/* Left: Zero-Mock Verification Matrix */}
        <BentoCard glow="cyan" padding={28} style={{
          display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
          ...enterStyle(botL, 24, 0.985),
        }}>
          <div>
            <Eyebrow index="VERIFICATION" label="拒绝概念 Demo · 工业级实测全绿" right="ALL PASSING" color={C.cyan} />
            <div style={{ fontSize: 25, fontWeight: 800, color: C.text, letterSpacing: -0.4 }}>
              从底层动态库符号链到真实渲染像素全链路闭环
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginTop: 18 }}>
              {[
                { num: 380, suffix: ' / 380', label: 'Node 核心单元测试', sub: '路由、安全边界、取消状态机全绿', c: C.mint },
                { num: 124, suffix: ' / 124', label: 'Office 真实渲染不变量', sub: 'LibreOffice 转图实测零越界重叠', c: C.cyan },
                { num: 4, suffix: ' / 4', label: '打包态桌面 E2E 套件', sub: '含真实 llama-server 冷启动回归', c: C.amber },
                { num: 9, suffix: ' 制品包', label: 'GitHub Release v0.5.0', sub: 'SHA256 校验通过 · 魔搭同步上线', c: C.mint },
              ].map((v, i) => (
                <div key={i} style={{
                  padding: '16px 18px', borderRadius: 16,
                  background: 'rgba(255,255,255,0.03)',
                  border: `1px solid ${C.line}`,
                }}>
                  <div style={{ fontFamily: FONT_MONO, fontSize: 30, fontWeight: 900, color: v.c, letterSpacing: -1 }}>
                    <AnimatedCounter from={0} to={v.num} suffix={v.suffix} start={22 + i * 5} duration={36} />
                  </div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: C.text, marginTop: 6 }}>{v.label}</div>
                  <div style={{ fontSize: 13, color: C.muted, marginTop: 3 }}>{v.sub}</div>
                </div>
              ))}
            </div>
          </div>

          <div style={{ fontSize: 13.5, color: C.muted, paddingTop: 10, borderTop: `1px solid ${C.line}` }}>
            真实修复 SONAME 符号链打包与快速取消竞态，每一项指标均可一键运行脚本复现。
          </div>
        </BentoCard>

        {/* Right: Competitive Moat Matrix */}
        <BentoCard padding={28} style={{
          display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
          ...enterStyle(botR, 24, 0.985),
        }}>
          <div>
            <Eyebrow index="COMPETITIVE MOAT" label="横向竞品差异化壁垒" right="4 维全面领先" color={C.mint} />
            <div style={{ fontSize: 25, fontWeight: 800, color: C.text, letterSpacing: -0.4, marginBottom: 16 }}>
              同时打通“全普通 PC 可跑 × 真实文件句柄 × 确定性排版 × 断网安全”
            </div>

            <div style={{ borderRadius: 16, overflow: 'hidden', border: `1px solid ${C.line}` }}>
              <div style={{
                display: 'grid', gridTemplateColumns: '1.35fr 1.1fr 1.15fr 1.15fr 1.15fr',
                padding: '12px 16px', background: 'rgba(255,255,255,0.05)',
                fontSize: 13, fontWeight: 700, color: C.muted,
              }}>
                <span>方案对比</span>
                <span>硬件门槛</span>
                <span>桌面文件绑定</span>
                <span>原生母版文档</span>
                <span>离线安全 &amp; 鼠标</span>
              </div>

              {[
                {
                  name: '指点 ZhiDian v0.5',
                  hi: true,
                  cols: ['任意普通电脑', '✓ Shell COM + 防遮挡', '✓ 20+ 确定性引擎', '✓ 纯断网 + 双光标'],
                },
                {
                  name: '微软 Click to Do',
                  hi: false,
                  cols: ['锁死 Copilot+ NPU', '仅屏幕像素 OCR', '✗ 无原生排版引擎', '半本地 / 无批处理'],
                },
                {
                  name: 'GUI 屏幕接管 Agent',
                  hi: false,
                  cols: ['高显存或云算力', '纯截图易猜错路径', '✗ 模拟点击极脆弱', '✗ 强抢物理鼠标'],
                },
                {
                  name: '传统云端办公助手',
                  hi: false,
                  cols: ['强依赖公网 API', '✗ 需手动上传下载', '格式易崩/算术幻觉', '✗ 涉密内网禁用'],
                },
              ].map((r, i) => (
                <div key={i} style={{
                  display: 'grid', gridTemplateColumns: '1.35fr 1.1fr 1.15fr 1.15fr 1.15fr',
                  padding: '14px 16px',
                  borderTop: `1px solid ${C.line}`,
                  background: r.hi ? 'rgba(52, 245, 197, 0.09)' : 'transparent',
                  fontSize: 14, alignItems: 'center',
                }}>
                  <span style={{ fontWeight: 800, color: r.hi ? C.mint : C.soft }}>{r.name}</span>
                  {r.cols.map((val, j) => (
                    <span key={j} style={{
                      color: r.hi ? C.text : C.muted,
                      fontWeight: r.hi ? 700 : 400,
                      fontSize: 13.5,
                    }}>
                      {val}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div style={{
            display: 'flex', justifyContent: 'space-between', fontSize: 13.5, color: C.muted,
            paddingTop: 10, borderTop: `1px solid ${C.line}`,
          }}>
            <span>无需千元级显卡或特定 NPU，存量政企办公本零改造直接部署</span>
            <span style={{ fontFamily: FONT_MONO, color: C.mint, fontWeight: 700 }}>ZERO LOCK-IN</span>
          </div>
        </BentoCard>
      </div>
    </SlideShell>
  );
};

/* ============================================================================
 * SLIDE 05 — 未来改进与技术演进 · FUTURE ROADMAP
 * - 核心亮点：框选截图自动识别底层运行的进程（HWND -> PID -> 进程上下文）并原生操控
 * - 以及更多演进：跨进程实时数据流总线、DirectML/NPU 异构加速 + 习惯记忆、事务级回滚快照
 * ========================================================================== */
export const Slide05 = ({ noExitFade = false }) => {
  const frame = useCurrentFrame();
  const heroIn = useEnter(6);
  const rowIn = useEnter(20);

  // Animated scan line & SVG dataflow pulse from Screenshot Region -> Kernel PID -> Native Process API
  const scanY = interpolate((frame * 2.2) % 240, [0, 240], [16, 268], clamp);
  const beamOffset = -(frame * 2.6);

  return (
    <SlideShell
      index={5}
      section="未来改进与技术演进"
      sectionEn="FUTURE ROADMAP"
      accent={C.cyan}
      title="未来改进：从“桌面文件感知”跃升至“截图自动识别底层运行进程并直控”"
      subtitle="穿透屏幕截图直达操作系统进程内核（HWND → PID → 原生进程接口），并拓展跨进程数据总线与端侧 NPU 加速"
      noExitFade={noExitFade}
    >
      {/* TOP HERO BENTO: Screenshot -> Automatic Underlying Process Identification & Native Control (y: 196, height: 424) */}
      <BentoCard elevated glow="cyan" padding={30} style={{
        position: 'absolute', left: 72, top: 196, width: 1776, height: 424,
        display: 'grid', gridTemplateColumns: '640px 1fr', gap: 28,
        ...enterStyle(heroIn, 24, 0.985),
      }}>
        {/* Left Explanation Column */}
        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <Eyebrow index="NEXT-GEN 01" label="截图自动识别底层运行进程并操控" right="HWND → PID → IPC" color={C.cyan} />
            <div style={{ fontSize: 28, fontWeight: 800, color: C.text, letterSpacing: -0.5, lineHeight: 1.25 }}>
              框选任意窗口截图，毫秒级锁定背后运行的进程并直接下发原生指令
            </div>
            <div style={{ fontSize: 15, color: C.muted, marginTop: 12, lineHeight: 1.6 }}>
              当前 v0.5 已打通桌面与资源管理器真实文件句柄；下一步将能力延伸至<strong style={{ color: C.soft }}>任意正在运行的软件窗口</strong>——无需模拟鼠标盲点菜单，截图瞬间反查底层进程并接管原生接口：
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 16 }}>
              {[
                ['01 像素穿透反查进程', '由截图坐标经 WindowFromPoint 与 GetWindowThreadProcessId 精准定位 HWND 与 PID'],
                ['02 活动上下文深层读取', '自动提取目标进程打开的文档路径、工作表句柄、UIA 控件树与选中态数据'],
                ['03 原生协议无损操控', '自动匹配 Office COM / UI Automation / CDP / CLI IPC，后台零抢鼠精准执行'],
              ].map(([k, v], i) => (
                <div key={i} style={{
                  padding: '9px 14px', borderRadius: 12,
                  background: 'rgba(56, 189, 248, 0.06)',
                  border: '1px solid rgba(56, 189, 248, 0.18)',
                  display: 'flex', alignItems: 'baseline', gap: 12,
                }}>
                  <span style={{ fontFamily: FONT_MONO, fontSize: 13, fontWeight: 800, color: C.cyan, flexShrink: 0 }}>{k}</span>
                  <span style={{ fontSize: 13.5, color: C.soft }}>{v}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Live Visual Architecture Diagram: Screenshot Capture -> Process Kernel Router */}
        <div style={{
          borderRadius: 18,
          background: 'rgba(7, 11, 18, 0.92)',
          border: `1px solid ${C.lineStrong}`,
          padding: '20px 22px',
          display: 'grid',
          gridTemplateColumns: '356px 56px 1fr',
          alignItems: 'center',
          position: 'relative',
        }}>
          {/* Stage A: Screen Capture Region with Live Scanline */}
          <div style={{
            height: 318, borderRadius: 14,
            border: `2px dashed ${C.mint}`,
            background: 'rgba(52, 245, 197, 0.04)',
            padding: 16, position: 'relative', overflow: 'hidden',
            display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
          }}>
            {/* Animated Horizontal Process Probe Line */}
            <div style={{
              position: 'absolute', left: 0, right: 0, top: scanY, height: 2,
              background: `linear-gradient(90deg, rgba(52,245,197,0), ${C.mint}, rgba(56,189,248,0))`,
              boxShadow: `0 0 12px ${C.mint}`,
              pointerEvents: 'none',
            }} />

            <div>
              <div style={{
                display: 'inline-block', padding: '3px 10px', borderRadius: 6,
                background: C.mint, color: C.ink, fontFamily: FONT_MONO, fontSize: 11.5, fontWeight: 800,
              }}>
                F8 SCREENSHOT REGION
              </div>
              <div style={{ fontSize: 16, fontWeight: 800, color: C.text, marginTop: 12 }}>
                任意屏幕区域框选截图
              </div>
              <div style={{ fontSize: 12.5, color: C.muted, marginTop: 4 }}>
                融合视觉截图语义 + 窗口句柄树拓扑
              </div>
            </div>

            {/* Simulated Overlapping Running App Windows inside Screenshot */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {[
                { win: '活动窗口 #1 · Q4预算执行表 - Excel', rect: 'HWND 0x001408A2', c: C.mint },
                { win: '活动窗口 #2 · 集团采购内网 ERP 门户', rect: 'HWND 0x002911C0', c: C.cyan },
                { win: '后台窗口 #3 · 供应商补充协议 - Word', rect: 'HWND 0x000804F4', c: C.amber },
              ].map((w, idx) => (
                <div key={idx} style={{
                  padding: '9px 12px', borderRadius: 10,
                  background: 'rgba(15, 23, 38, 0.92)',
                  border: `1px solid ${C.line}`,
                }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: C.text }}>{w.win}</div>
                  <div style={{ fontFamily: FONT_MONO, fontSize: 11.5, color: w.c, marginTop: 2 }}>{w.rect}</div>
                </div>
              ))}
            </div>

            <div style={{ fontFamily: FONT_MONO, fontSize: 11.5, color: C.mint }}>
              ✓ 自动剥离壁纸噪点 · 锁定真实活动句柄
            </div>
          </div>

          {/* Animated SVG Connector Beams */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <svg width="56" height="240" viewBox="0 0 56 240">
              {[42, 100, 158, 214].map((y, idx) => (
                <g key={idx}>
                  <path
                    d={`M 2 120 C 26 120, 26 ${y}, 54 ${y}`}
                    fill="none"
                    stroke="rgba(226,232,240,0.14)"
                    strokeWidth="2"
                  />
                  <path
                    d={`M 2 120 C 26 120, 26 ${y}, 54 ${y}`}
                    fill="none"
                    stroke={idx % 2 === 0 ? C.mint : C.cyan}
                    strokeWidth="2.5"
                    strokeDasharray="8 12"
                    strokeDashoffset={beamOffset}
                  />
                </g>
              ))}
            </svg>
          </div>

          {/* Stage B: Identified Underlying Processes & Direct Native Operations */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2,
            }}>
              <span style={{ fontFamily: FONT_MONO, fontSize: 12, fontWeight: 800, color: C.cyan }}>
                IDENTIFIED RUNNING PROCESSES · 底层进程直连操控栈
              </span>
              <span style={{ fontFamily: FONT_MONO, fontSize: 11.5, color: C.mint }}>
                ZERO GUI CLICK FRAGILITY
              </span>
            </div>

            {[
              {
                proc: 'EXCEL.EXE',
                pid: 'PID 4820',
                proto: 'COM IDispatch',
                action: '直连活动 Workbook 写入公式、批量高亮异常行并刷新透视表',
                color: C.mint,
              },
              {
                proc: 'msedge.exe / ERP',
                pid: 'PID 9104',
                proto: 'UIA + CDP Bridge',
                action: '读取内网审批单 DOM 节点，自动校验发票金额并回填表单控件',
                color: C.cyan,
              },
              {
                proc: 'WINWORD.EXE / WPS',
                pid: 'PID 6312',
                proto: 'Word Object Model',
                action: '定位当前审阅段落句柄，原位插入修订批注或套用红头公文样式',
                color: C.amber,
              },
              {
                proc: 'Code.exe / AutoCAD',
                pid: 'PID 1108',
                proto: 'IPC / CLI Socket',
                action: '框选报错终端或工程图局部，直接向对应工作区进程注入修复命令',
                color: C.mint,
              },
            ].map((p, idx) => (
              <div key={idx} style={{
                padding: '10px 14px', borderRadius: 12,
                background: 'rgba(255, 255, 255, 0.035)',
                border: `1px solid ${C.line}`,
                display: 'grid',
                gridTemplateColumns: '168px 132px 1fr',
                alignItems: 'center',
                gap: 12,
              }}>
                <div>
                  <div style={{ fontFamily: FONT_MONO, fontSize: 14, fontWeight: 800, color: p.color }}>{p.proc}</div>
                  <div style={{ fontFamily: FONT_MONO, fontSize: 11, color: C.dim }}>{p.pid}</div>
                </div>
                <span style={{
                  fontFamily: FONT_MONO, fontSize: 11.5, fontWeight: 700,
                  color: C.soft, background: 'rgba(255,255,255,0.06)',
                  padding: '4px 8px', borderRadius: 6, textAlign: 'center',
                }}>
                  {p.proto}
                </span>
                <div style={{ fontSize: 13, color: C.soft, lineHeight: 1.4 }}>
                  {p.action}
                </div>
              </div>
            ))}
          </div>
        </div>
      </BentoCard>

      {/* BOTTOM BENTO ROW: 3 More Future Evolution Pillars ("以及更多") (y: 640, height: 374) */}
      <div style={{
        position: 'absolute', left: 72, top: 640, width: 1776, height: 374,
        display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 20,
        ...enterStyle(rowIn, 24, 0.99),
      }}>
        {[
          {
            idx: 'NEXT-GEN 02 · CROSS-PROCESS DATA BUS',
            title: '跨进程实时数据流管道',
            badge: '多软件零粘贴协同',
            color: C.mint,
            desc: '同时框选左侧浏览器/聊天窗口截图与右侧正在运行的 Excel/Word 进程，自动抽取结构化字段并流式写入目标进程活动光标处，彻底消灭跨软件反复复制粘贴。',
            foot: '网页/IM 报价截图 ──▶ 实时灌入活动 Excel 工作簿',
          },
          {
            idx: 'NEXT-GEN 03 · HETEROGENEOUS NPU & MEMORY',
            title: '端侧 NPU 加速与个人习惯记忆',
            badge: '< 120ms 极速响应',
            color: C.cyan,
            desc: '接入 DirectML、Vulkan 与轻薄本内置 NPU 异构推理管线；并在本地加密增量学习用户的公文措辞风格、常用汇报母版配色与高频归档目录偏好。',
            foot: '越用越懂你的本地专属 LoRA · 隐私权重绝不出本机',
          },
          {
            idx: 'NEXT-GEN 04 · TRANSACTIONAL SNAPSHOT & PACKS',
            title: '进程级事务回滚与内网动作包生态',
            badge: 'Ctrl+Z 一键无损回退',
            color: C.amber,
            desc: '每次对底层运行进程执行写操作前自动建立轻量级文档与状态快照，支持随时一键无损回滚；支持政企团队在局域网内共享自定义确定性工作流插件包。',
            foot: '可审计 · 可回滚 · 政企部门级标准化能力复用',
          },
        ].map((item, i) => (
          <BentoCard key={i} padding={28} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontFamily: FONT_MONO, fontSize: 12, fontWeight: 700, color: item.color, letterSpacing: 0.8 }}>
                  {item.idx}
                </span>
                <span style={{
                  fontFamily: FONT_MONO, fontSize: 12, fontWeight: 800,
                  color: C.text, background: 'rgba(255,255,255,0.06)',
                  padding: '4px 10px', borderRadius: 6,
                }}>
                  {item.badge}
                </span>
              </div>
              <div style={{ fontSize: 24, fontWeight: 800, color: C.text, marginTop: 16, letterSpacing: -0.4 }}>
                {item.title}
              </div>
              <div style={{ fontSize: 15, color: C.muted, marginTop: 12, lineHeight: 1.62 }}>
                {item.desc}
              </div>
            </div>

            <div style={{
              paddingTop: 14, borderTop: `1px solid ${C.line}`,
              fontFamily: FONT_MONO, fontSize: 13, color: C.soft, fontWeight: 600,
            }}>
              {item.foot}
            </div>
          </BentoCard>
        ))}
      </div>
    </SlideShell>
  );
};

/* ============================================================================
 * SLIDE 06 — 政企落地场景、魔搭在线试用与收官 · IMPACT & GRAND FINALE
 * - 干净收官：三大真实落地场景 + 真实 340px 胶囊界面 + 三大线上开源交付物
 * - 绝不重复堆砌作者署名或模型名称
 * ========================================================================== */
export const Slide06 = ({ noExitFade = false }) => {
  const sIn = useEnter(6);
  const finIn = useEnter(18);

  return (
    <SlideShell
      index={6}
      section="政企落地与开源交付"
      sectionEn="REAL-WORLD IMPACT & LIVE ECOSYSTEM"
      title="从隔离办公内网到弱网移动现场：全栈开源与离线体验即刻就绪"
      subtitle="GitHub ZhiDian-Open 开源发行 × 标准 MCP & Hermes 生态 × 端侧 GGUF LoRA 权重套件"
      noExitFade={noExitFade}
    >
      {/* TOP ROW: 3 Real-World High-Value Scenarios (y: 196, height: 356) */}
      <div style={{
        position: 'absolute', left: 72, top: 196, width: 1776, height: 356,
        display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 20,
        ...enterStyle(sIn, 24, 0.985),
      }}>
        {[
          {
            tag: 'SCENARIO 01 · 政务 / 国央企内网',
            title: '物理断网下的公文汇编与汇报',
            metric: '100% 数据不出域',
            color: C.mint,
            desc: '在严格物理隔离的政务与国企内网电脑上，按下 F8 框选多份基层调研表与通知草稿，原地规范为标准公文 DOCX 并一键输出三套主题汇报 PPTX。',
            foot: '解决痛点：公有云大模型涉密禁用、手工排版耗时数小时',
          },
          {
            tag: 'SCENARIO 02 · 财务审计 / 法务风控',
            title: '跨表零幻觉核对与副光标定位',
            metric: '0 算术幻觉',
            color: C.cyan,
            desc: '跨窗口右键暂存 @1 采购合同 与 @2 供应商结算表，确定性引擎逐行核验税率与单价差额，Pointer LoRA 屏幕副光标直接飞向异常单元格。',
            foot: '解决痛点：通用大模型算错小数点、人工肉眼比对易漏行',
          },
          {
            tag: 'SCENARIO 03 · 国际会展与弱网现场',
            title: '弱网多语种资料秒级转化',
            metric: '3.0s 极速交活',
            color: C.amber,
            desc: '在万人参展的高密弱网环境下，圈住外商英文/日文 PDF 产品册，离线提取关键规格页并生成结构化对比报价单。',
            foot: '解决痛点：现场网络拥塞超时、跨语种选品整理慢',
          },
        ].map((sc, i) => (
          <BentoCard key={i} padding={28} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 700, color: sc.color, letterSpacing: 1 }}>
                  {sc.tag}
                </span>
                <span style={{
                  fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800,
                  color: C.text, background: 'rgba(255,255,255,0.06)',
                  padding: '4px 10px', borderRadius: 6,
                }}>
                  {sc.metric}
                </span>
              </div>
              <div style={{ fontSize: 24, fontWeight: 800, color: C.text, marginTop: 14, letterSpacing: -0.4 }}>
                {sc.title}
              </div>
              <div style={{ fontSize: 15, color: C.muted, marginTop: 10, lineHeight: 1.6 }}>
                {sc.desc}
              </div>
            </div>
            <div style={{
              paddingTop: 12, borderTop: `1px solid ${C.line}`,
              fontSize: 13, color: C.soft,
            }}>
              {sc.foot}
            </div>
          </BentoCard>
        ))}
      </div>

      {/* BOTTOM GRAND FINALE KEYNOTE BENTO (y: 572, height: 442) */}
      <BentoCard elevated glow="mint" padding={34} style={{
        position: 'absolute', left: 72, top: 572, width: 1776, height: 442,
        display: 'grid', gridTemplateColumns: '690px 316px 1fr', gap: 28, alignItems: 'center',
        ...enterStyle(finIn, 26, 0.985),
      }}>
        {/* Column 1: Closing Manifesto & Clean Product Highlights */}
        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%' }}>
          <div>
            <div style={{ fontFamily: FONT_MONO, fontSize: 14, fontWeight: 800, color: C.mint, letterSpacing: 2.2 }}>
              ZHIDIAN v0.5 · THANK YOU
            </div>
            <div style={{ fontSize: 58, fontWeight: 900, color: C.text, letterSpacing: -2, lineHeight: 1.12, marginTop: 14 }}>
              指你所见，点即成事。
            </div>
            <div style={{ fontSize: 18.5, color: C.soft, marginTop: 16, lineHeight: 1.58 }}>
              让每一台普通办公电脑，拥有零配置、断网可用、安全可控的屏幕原生智能体。
            </div>
          </div>

          <div style={{
            display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12,
            padding: '18px 20px', borderRadius: 16,
            background: 'rgba(6, 10, 18, 0.78)',
            border: `1px solid ${C.lineStrong}`,
          }}>
            {[
              { k: '100% 离线', v: '隐私文件零出域', c: C.mint },
              { k: '89.5% 准确率', v: '3.4MB 办公 LoRA', c: C.cyan },
              { k: 'Apache-2.0', v: '全栈代码与权重开源', c: C.amber },
            ].map((m, i) => (
              <div key={i} style={{ borderLeft: i > 0 ? `1px solid ${C.line}` : 'none', paddingLeft: i > 0 ? 14 : 0 }}>
                <div style={{ fontFamily: FONT_MONO, fontSize: 20, fontWeight: 900, color: m.c }}>{m.k}</div>
                <div style={{ fontSize: 13, color: C.muted, marginTop: 4 }}>{m.v}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Column 2: Real 340px v0.5 Floating Capsule UI Screenshot */}
        <div style={{
          borderRadius: 18, overflow: 'hidden',
          border: `1px solid ${C.lineStrong}`,
          boxShadow: '0 24px 54px rgba(0, 0, 0, 0.65)',
          background: '#FFFFFF',
          height: 368,
          display: 'flex', flexDirection: 'column',
        }}>
          <div style={{
            padding: '8px 14px', background: 'rgba(12, 18, 29, 0.98)',
            borderBottom: `1px solid ${C.line}`,
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            fontFamily: FONT_MONO, fontSize: 11.5, color: C.mint,
          }}>
            <span>● v0.5 极简胶囊实拍 (340px)</span>
            <span style={{ color: C.muted }}>F8 LIVE</span>
          </div>
          <Img
            src={staticFile('assets/shots/v05-f8-card.png')}
            style={{ width: '100%', height: 332, objectFit: 'contain', background: '#FFFFFF', display: 'block' }}
          />
        </div>

        {/* Column 3: 3 Live Verified Deliverables */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
          {[
            {
              badge: 'BROWSER PLAYGROUND · 15秒零安装试玩',
              title: '本地 7 大严格 CSP 交互式工坊沙盒',
              url: 'npm run demo  ·  127.0.0.1:47610',
              sub: '免 GPU 免 Electron 体验 PPT / 表格 / 修图 / 红线比对 / 智能整理全流程',
              color: C.mint,
            },
            {
              badge: 'MODEL HUB · 端侧 GGUF LoRA 权重',
              title: 'Qwen3.5 4B / 9B 双档 GGUF LoRA 套件',
              url: 'huggingface.co/misakamikotoghr-5205/ZhiDian-Qwen3.5-LoRA-GGUF',
              sub: '4 颗已校验 SHA-256 的 GGUF LoRA 适配器 · Apache-2.0 开源',
              color: C.cyan,
            },
            {
              badge: 'GITHUB RELEASE · v1.0.0 公开仓',
              title: '开源代码、离线构建与跨平台 MCP Server',
              url: 'github.com/misakamikotoghr-5205/ZhiDian-Open',
              sub: '内置 llama.cpp 接入、6 大技能与确定性文档引擎，开箱即用',
              color: C.amber,
            },
          ].map((d, i) => (
            <div key={i} style={{
              padding: '14px 18px', borderRadius: 16,
              background: 'rgba(8, 13, 22, 0.86)',
              border: `1px solid ${C.line}`,
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 16, fontWeight: 800, color: C.text }}>{d.title}</span>
                <span style={{ fontFamily: FONT_MONO, fontSize: 11, fontWeight: 800, color: d.color, flexShrink: 0 }}>{d.badge}</span>
              </div>
              <div style={{ fontFamily: FONT_MONO, fontSize: 12.5, color: d.color, marginTop: 4 }}>
                {d.url}
              </div>
              <div style={{ fontSize: 12.5, color: C.muted, marginTop: 3 }}>
                {d.sub}
              </div>
            </div>
          ))}
        </div>
      </BentoCard>
    </SlideShell>
  );
};
