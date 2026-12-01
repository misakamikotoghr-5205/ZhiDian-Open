import React from 'react';
import { AbsoluteFill, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { C, FONT_MONO, FONT_SANS, clamp, easeOut } from './theme.jsx';

export const DEMO_CHAPTER_FRAMES = 216; // 7.2s per chapter @ 30fps
export const DEMO_TOTAL_FRAMES = DEMO_CHAPTER_FRAMES * 5; // 1080 frames = 36.0s

const CHAPTERS = [
  {
    idx: '01',
    badge: '单击即出蓝色小箭头 ↗',
    title: '空闲桌面单击文件 → 右上肩秒出无遮挡小箭头 → 一键生成暖调纸 PPTX',
    accent: C.mint,
    frames: [
      { file: 's1_01_idle_desktop.png', caption: '8 份随机合成虚拟样本 · Qwen3.5-4B 本地引擎就绪' },
      { file: 's1_02_little_blue_arrow.png', caption: '左键单击文件 → 目标右上肩弹出 34×34 蓝色小箭头 (#actpill)' },
      { file: 's1_03_act_card_expanded.png', caption: '点击小箭头展开 376px 办公动作卡 · 选择「暖调纸」母版' },
      { file: 's1_04_pptx_generated.png', caption: '原地生成 16:9 可编辑演示文稿并自动落盘回桌面' },
      { file: 's1_05_pptx_window_preview.png', caption: '双击/点击预览即刻查看幻灯片 · 全按钮零遮挡可点' },
    ],
  },
  {
    idx: '02',
    badge: 'PDF 精准抽页 & 公文排版',
    title: '展开更多动作 + 中文页码内联输入（1-2, 末页）+ Word 标准公文排版',
    accent: C.cyan,
    frames: [
      { file: 's2_01_pdf_arrow.png', caption: '单击随机采购协议 PDF → 唤出无遮挡蓝色小箭头' },
      { file: 's2_02_pdf_more_actions.png', caption: '点击「更多」完整展开全部确定性 PDF 办公动作' },
      { file: 's2_03_pdf_inline_param.png', caption: '内联参数框支持自然中文页码语法：1-2, 末页' },
      { file: 's2_04_pdf_extracted_preview.png', caption: 'PyMuPDF 实时渲染提取后的 PDF 页面窗口预览' },
      { file: 's2_05_word_official_restyle.png', caption: 'Word 草稿一键转换为红头标准公文版式' },
    ],
  },
  {
    idx: '03',
    badge: 'F8 框选 & HWND 窗口防遮挡',
    title: '按 F8 开启蓝色取景框与三级范围吸附 · 自动剔除被窗口挡住的后台图标',
    accent: C.amber,
    frames: [
      { file: 's3_01_window_over_col1.png', caption: '顶层结算表窗口覆盖第 2 列桌面后台图标' },
      { file: 's3_02_f8_pointing_active.png', caption: '按下 F8 → 激活 #veil 取景框、#snap 吸附框与 #ask 面板' },
      { file: 's3_03_advanced_tools_open.png', caption: '展开高级设置：文件操作/截图问答切换、OCR 与范围调节' },
      { file: 's3_04_rubberband_dragging.png', caption: '鼠标左键跨两列拖拽橡皮筋选框 (#drag)' },
      { file: 's3_05_hwnd_occlusion_filtered.png', caption: 'HWND Z-Order 防遮挡生效：自动过滤被窗口遮挡的后台文件' },
    ],
  },
  {
    idx: '04',
    badge: 'Qwen3.5-4B + 双光标查超支',
    title: '右键钉住 @1/@2 跨单据引用 · AI 副光标直飞超支异常行（不抢物理鼠标）',
    accent: C.coral,
    frames: [
      { file: 's4_01_pins_and_dock.png', caption: '右键协议与结算表建立 @1、@2 引用并停靠底部 #dock' },
      { file: 's4_02_voice_orb_listening.png', caption: '内置本机安全语音听写球与动态声波反馈 (#voicepanel)' },
      { file: 's4_03_voice_transcribed.png', caption: '语音指令自动转写填入提问框：对比 @1 与 @2 哪行超支' },
      { file: 's4_04_dual_cursor_audit.png', caption: '紫色副光标 (#aicursor) 直飞表格红字超支行 · 物理光标留在原处' },
      { file: 's4_05_qwen4b_live_summary.png', caption: '本地 Qwen3.5-4B 实时提炼文档要点总结' },
    ],
  },
  {
    idx: '05',
    badge: '窗口划词小箭头 & 随机虚拟样本',
    title: '涂黑选中任意文字即刻弹出小箭头 · 智能数字求和与一键重置随机测试样本',
    accent: C.mint,
    frames: [
      { file: 's5_01_scratchpad_open.png', caption: '打开虚拟文本选区工作窗（内置纯虚构随机采购文本）' },
      { file: 's5_02_text_selection_arrow.png', caption: '划选文字松开鼠标 → 选区旁即刻弹出指点蓝色小箭头 ↗' },
      { file: 's5_04_text_sum_result.png', caption: '智能数字求和：自动跳过日期与序号，精确给出算式与均值' },
      { file: 's5_05_text_typeset_result.png', caption: '继续操作：一键完成中英混排空格与断行规范整理' },
      { file: 's5_06_re_randomized_batch.png', caption: '点击「重新随机生成样本」→ 全套虚拟主体与金额即时重随机' },
    ],
  },
];

const ChapterSlide = ({ chapter, chapterIndex }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({ frame, fps, config: { damping: 20, stiffness: 130, mass: 0.85 } });
  const exitOpacity = interpolate(frame, [DEMO_CHAPTER_FRAMES - 14, DEMO_CHAPTER_FRAMES], [1, 0], clamp);

  const count = chapter.frames.length;
  const segLen = DEMO_CHAPTER_FRAMES / count;
  const activeIdx = Math.min(count - 1, Math.floor(frame / segLen));
  const segLocal = frame - activeIdx * segLen;
  const zoom = interpolate(segLocal, [0, segLen], [1.0, 1.016], { ...clamp, easing: easeOut });
  const fadePrev = activeIdx > 0 ? interpolate(segLocal, [0, 8], [1, 0], clamp) : 0;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: C.bg,
        backgroundImage: `
          radial-gradient(900px 520px at 14% 8%, rgba(52, 245, 197, 0.10), transparent 65%),
          radial-gradient(860px 520px at 88% 92%, rgba(56, 189, 248, 0.10), transparent 65%)
        `,
        fontFamily: FONT_SANS,
        color: C.text,
        padding: '26px 44px 24px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        opacity: exitOpacity,
      }}
    >
      {/* Top Header Strip */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 20,
          transform: `translateY(${interpolate(enter, [0, 1], [-14, 0], clamp)}px)`,
          opacity: enter,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            style={{
              padding: '6px 14px',
              borderRadius: 999,
              background: 'rgba(52, 245, 197, 0.13)',
              border: `1px solid ${chapter.accent}`,
              color: chapter.accent,
              fontFamily: FONT_MONO,
              fontSize: 15,
              fontWeight: 800,
              letterSpacing: 0.6,
            }}
          >
            SCENE {chapter.idx} / 05 · {chapter.badge}
          </div>
          <div style={{ fontSize: 21, fontWeight: 800, color: C.text, letterSpacing: -0.3 }}>
            {chapter.title}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span
            style={{
              padding: '5px 12px',
              borderRadius: 999,
              background: 'rgba(15, 23, 42, 0.85)',
              border: `1px solid ${C.lineStrong}`,
              fontSize: 13,
              fontWeight: 700,
              color: C.mint,
              fontFamily: FONT_MONO,
            }}
          >
            Qwen3.5-4B Live
          </span>
          <span
            style={{
              padding: '5px 12px',
              borderRadius: 999,
              background: 'rgba(15, 23, 42, 0.85)',
              border: `1px solid ${C.lineStrong}`,
              fontSize: 13,
              fontWeight: 700,
              color: C.soft,
            }}
          >
            全按钮零遮挡实测 · 纯虚构随机数据
          </span>
        </div>
      </div>

      {/* Main Recorded VM Screen Frame */}
      <div
        style={{
          position: 'relative',
          flex: 1,
          margin: '14px 0 12px',
          borderRadius: 20,
          overflow: 'hidden',
          border: `1.5px solid ${C.lineStrong}`,
          background: '#0b1324',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.65)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {fadePrev > 0.01 && (
          <Img
            src={staticFile(`vm-demo/${chapter.frames[activeIdx - 1].file}`)}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              opacity: fadePrev,
            }}
          />
        )}
        <Img
          src={staticFile(`vm-demo/${chapter.frames[activeIdx].file}`)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            transform: `scale(${zoom})`,
          }}
        />
      </div>

      {/* Bottom Step Progress & Caption Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 18,
          padding: '10px 20px',
          borderRadius: 14,
          background: 'rgba(12, 18, 29, 0.92)',
          border: `1px solid ${C.lineStrong}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span
            style={{
              width: 10,
              height: 10,
              borderRadius: '50%',
              background: chapter.accent,
              boxShadow: `0 0 12px ${chapter.accent}`,
            }}
          />
          <span style={{ fontSize: 17, fontWeight: 700, color: C.text }}>
            {chapter.frames[activeIdx].caption}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {CHAPTERS.map((ch, i) => (
            <div
              key={ch.idx}
              style={{
                width: i === chapterIndex ? 44 : 14,
                height: 7,
                borderRadius: 999,
                background: i === chapterIndex ? chapter.accent : 'rgba(148, 163, 184, 0.28)',
              }}
            />
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const StudioDemoVideo = () => {
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg }}>
      {CHAPTERS.map((ch, idx) => (
        <Sequence
          key={ch.idx}
          from={idx * DEMO_CHAPTER_FRAMES}
          durationInFrames={DEMO_CHAPTER_FRAMES}
        >
          <ChapterSlide chapter={ch} chapterIndex={idx} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
