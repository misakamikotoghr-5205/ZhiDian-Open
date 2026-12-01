// Pure browser-safe deterministic PPT Blueprint visual self-critique & audit engine.
// Scores 0..100 across density, layout variety, visual data representation, and deck structure,
// emits executable BlueprintPatch suggestions with simulation-verified monotonic score gain,
// and optionally polishes phrasing with local 9B LLM without ever corrupting patches.
import {
  applyBlueprintPatch,
  cloneBlueprint,
  codePointLen,
  extractChartFromTable,
  extractFirstJsonValue,
  extractKpisFromSources,
  extractKpisFromTexts,
  LAYOUT_LABELS,
  normalizeBlueprint,
  sliceCodePoints,
} from './ppt-blueprint.js';

const STRUCTURAL_LAYOUTS = new Set(['cover', 'agenda', 'closing']);
const SEVERITY_RANK = Object.freeze({ high: 0, medium: 1, low: 2 });

function collectDeckKpis(bp) {
  const pseudoSources = [];
  const proseTexts = [];
  for (const s of bp.slides) {
    if (s.enabled === false) continue;
    if (s.title) proseTexts.push(s.title);
    if (Array.isArray(s.points)) proseTexts.push(...s.points);
    if (Array.isArray(s.leftPoints)) proseTexts.push(...s.leftPoints);
    if (Array.isArray(s.rightPoints)) proseTexts.push(...s.rightPoints);
    if (Array.isArray(s.milestones)) {
      for (const m of s.milestones) proseTexts.push(`${m.title} ${m.detail}`);
    }
    if (s.table?.headers?.length && s.table?.rows?.length) {
      pseudoSources.push({
        kind: 'sheet',
        name: s.sourceRefs?.[0] || s.title,
        sheets: [{ name: s.title, headers: s.table.headers, rows: s.table.rows }],
      });
    }
  }
  const fromTables = extractKpisFromSources(pseudoSources);
  const fromProse = extractKpisFromTexts(proseTexts);
  const merged = [];
  const seen = new Set();
  for (const k of [...fromTables, ...fromProse]) {
    const key = String(k.label || '').toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(k);
    if (merged.length >= 4) break;
  }
  return merged;
}

function pickAlternateLayout(slide, prevLayout, nextLayout) {
  const avoid = new Set([slide.layout, prevLayout, nextLayout].filter(Boolean));
  if (slide.table?.headers?.length && slide.table?.rows?.length) {
    const chart = extractChartFromTable(slide.table.headers, slide.table.rows);
    if (chart && !avoid.has('chart')) return 'chart';
  }
  const pts = slide.points || [];
  const order = pts.length >= 4
    ? ['bento', 'compare', 'timeline', 'pillars']
    : ['bento', 'pillars', 'compare', 'timeline'];
  for (const candidate of order) {
    if (!avoid.has(candidate)) return candidate;
  }
  return slide.layout === 'bento' ? 'pillars' : 'bento';
}

function buildSlideSpeakerNotes(slide, defaultSource) {
  const parts = [];
  if (defaultSource) parts.push(`来源文件：${defaultSource}`);
  if (slide.title) parts.push(`本页主题：${slide.title}`);
  if (Array.isArray(slide.points) && slide.points.length) {
    parts.push(`讲解要点：${slide.points.slice(0, 4).join('；')}`);
  }
  return parts.join('\n');
}

// Diminishing marginal weights + floor-bounded proportional ratio component so fixing flaws
// improves scores immediately even on saturated or 25-60+ slide single-category decks, while
// all category caps sum strictly to 100 (preventing score-0 clamping paralysis).
const TEXT_LEN_WEIGHTS = [4, 3, 2];       // sum 9  + frac 12 = 21 max
const LONG_TITLE_WEIGHTS = [1];           // sum 1  + frac 6  = 7 max (combined w/ longText capped at 21)
const BULLET_COUNT_WEIGHTS = [5, 4, 3];   // sum 12 + frac 12 = 24 max
const VARIETY_WEIGHTS = [5, 4, 3];        // sum 12 + frac 10 = 22 -> capped at MAX_VARIETY_DED (21)
const PROVENANCE_WEIGHTS = [1];           // sum 1  + frac 5  = 6 max
const MAX_DENSITY_DED = 45;               // 21 + 24
const MAX_VARIETY_DED = 21;
const MAX_VISUAL_DED = 18;
const MAX_STRUCTURE_DED = 16;             // 6 (kpi) + 4 (closing) + 6 (provenance)

function diminishingWithRatio(count, total, weights, fracCap) {
  if (count <= 0) return 0;
  let step = 0;
  const limit = Math.min(count, weights.length);
  for (let i = 0; i < limit; i++) step += weights[i];
  const denom = Math.max(1, total, count);
  const frac = fracCap <= 0
    ? 0
    : (count >= denom ? fracCap : Math.min(fracCap - 1, Math.floor((fracCap * count) / denom)));
  const maxStep = weights.reduce((a, b) => a + b, 0);
  return Math.min(maxStep + fracCap, step + frac);
}

function analyzeBlueprint(blueprint) {
  const bp = normalizeBlueprint(blueprint);
  const enabledSlides = bp.slides.filter((s) => s.enabled !== false);
  const contentSlides = enabledSlides.filter((s) => !STRUCTURAL_LAYOUTS.has(s.layout));

  let longTextCount = 0;
  let longTitleCount = 0;
  let overBulletCount = 0;
  let repeatCount = 0;
  let chartableTableCount = 0;
  let missingKpi = false;
  let missingClosing = false;
  let missingProvCount = 0;

  const candidates = [];
  let sugCounter = 1;
  const pushCandidate = (ruleId, slideId, severity, title, reason, patch, priority = 50) => {
    candidates.push({
      id: `aud-${sugCounter++}-${ruleId}`,
      ruleId,
      slideId,
      severity,
      title,
      reason,
      patch,
      priority,
    });
  };

  // 1. Density: text length & bullet count
  const slideIndexById = new Map(bp.slides.map((s, i) => [s.id, i + 1]));
  for (const s of contentSlides) {
    const pageNo = slideIndexById.get(s.id) || 1;
    const pts = Array.isArray(s.points) ? s.points : [];
    const totalChars = pts.reduce((acc, p) => acc + codePointLen(p), 0);
    const hasLongBullet = pts.some((p) => codePointLen(p) > 48);
    const hasLongTitle = codePointLen(s.title) > 28;
    const hasDenseText = s.layout !== 'table' && (hasLongBullet || totalChars > 210);

    // Text length check (non-table slides)
    if (s.layout !== 'table') {
      if (hasDenseText) {
        longTextCount++;
        pushCandidate(
          'density-text-length',
          s.id,
          'high',
          `精简第 ${pageNo} 页长文案（保留原文至备注）`,
          `本页存在超过 48 字的长要点或总字数达 ${totalChars} 字，精简后投屏更易扫读`,
          { op: 'condenseSlide', slideId: s.id, maxChars: 42 },
          10, // Run condense BEFORE split so both halves stay concise
        );
      } else if (hasLongTitle) {
        longTitleCount++;
        pushCandidate(
          'density-text-length',
          s.id,
          'high',
          `压缩第 ${pageNo} 页过长标题`,
          `标题超过 28 字易发生折行挤压，建议提炼为核心结论`,
          { op: 'condenseSlide', slideId: s.id, maxChars: 42 },
          11,
        );
      }
    }

    // Bullet count check (include condenseChars when slide also has dense text so applying
    // splitSlide individually never doubles long-bullet deductions or regresses scoreBefore)
    if (pts.length > 5) {
      overBulletCount++;
      pushCandidate(
        'density-bullet-count',
        s.id,
        'high',
        `拆分第 ${pageNo} 页（${pts.length} 条要点过密）`,
        `单页超过 5 条要点会造成信息拥挤，拆分为两页并切换错落版式`,
        {
          op: 'splitSlide',
          slideId: s.id,
          maxPoints: 4,
          ...(hasDenseText || hasLongTitle ? { condenseChars: 42 } : {}),
        },
        15,
      );
    }
  }

  // 2. Consecutive layout repetition among enabled content slides
  for (let i = 1; i < contentSlides.length; i++) {
    const prev = contentSlides[i - 1];
    const curr = contentSlides[i];
    if (prev.layout === curr.layout) {
      repeatCount++;
      const pageNo = slideIndexById.get(curr.id) || i + 1;
      const nextLayout = contentSlides[i + 1]?.layout || '';
      const altLayout = pickAlternateLayout(curr, prev.layout, nextLayout);
      pushCandidate(
        'layout-repetition',
        curr.id,
        'medium',
        `第 ${pageNo} 页切换为「${LAYOUT_LABELS[altLayout] || altLayout}」打破重复`,
        `连续两页均为「${LAYOUT_LABELS[curr.layout] || curr.layout}」版式，切换布局提升节奏感`,
        { op: 'setSlideLayout', slideId: curr.id, layout: altLayout },
        25,
      );
    }
  }

  // 3. Chartable numeric tables when chart count < 2
  const chartCount = enabledSlides.filter((s) => s.layout === 'chart').length;
  const needCharts = Math.max(0, 2 - chartCount);
  if (needCharts > 0) {
    for (const s of contentSlides) {
      if (s.layout !== 'table') continue;
      if (!s.table?.headers?.length || !s.table?.rows?.length) continue;
      if (s.table.rows.length < 2 || s.table.rows.length > 12) continue;
      const chart = extractChartFromTable(s.table.headers, s.table.rows);
      if (!chart) continue;
      chartableTableCount++;
      const pageNo = slideIndexById.get(s.id) || 1;
      pushCandidate(
        'table-chartable',
        s.id,
        'medium',
        `将第 ${pageNo} 页数值表格升级为原生图表`,
        `检测到可可视化数值序列，转为原生 ${chart.type} 图表并保留表格至备注`,
        { op: 'convertTableToChart', slideId: s.id, chartType: chart.type },
        20,
      );
    }
  }

  // 4. Missing KPI callout on decks >= 4 enabled slides when metrics exist
  const hasKpiWall = enabledSlides.some((s) => s.layout === 'kpi-wall');
  if (enabledSlides.length >= 4 && !hasKpiWall) {
    const kpis = collectDeckKpis(bp);
    if (kpis.length >= 2) {
      missingKpi = true;
      const agendaSlide = enabledSlides.find((s) => s.layout === 'agenda');
      const coverSlide = enabledSlides.find((s) => s.layout === 'cover');
      const anchorId = agendaSlide?.id || coverSlide?.id || enabledSlides[0]?.id;
      const defaultRefs = bp.sourceFiles.map((f) => f.name).filter(Boolean).slice(0, 4);
      pushCandidate(
        'missing-kpi-callout',
        anchorId || 'deck',
        'medium',
        '新增「关键数据总览」KPI 指标墙',
        `文稿包含 ${kpis.length} 项量化指标但缺少前置数据总览页，补充 KPI 墙提升高管扫读效率`,
        {
          op: 'addSlide',
          ...(anchorId ? { afterSlideId: anchorId } : {}),
          slide: {
            layout: 'kpi-wall',
            eyebrow: '核心指标 · KPI',
            title: '关键数据总览',
            kpis,
            ...(defaultRefs.length ? { sourceRefs: defaultRefs } : {}),
            notes: `从文稿数据自动汇总 ${kpis.length} 项核心 KPI 指标`,
          },
        },
        30,
      );
    }
  }

  // 5. Missing closing slide on decks >= 4 enabled slides
  const hasClosing = enabledSlides.some((s) => s.layout === 'closing');
  if (enabledSlides.length >= 4 && !hasClosing) {
    missingClosing = true;
    const defaultRefs = bp.sourceFiles.map((f) => f.name).filter(Boolean).slice(0, 4);
    pushCandidate(
      'missing-closing',
      'deck',
      'low',
      '补充结尾致谢页完整收束文稿',
      '当前文稿缺少结尾页，补充致谢与主题呼应页让结构更完整',
      {
        op: 'addSlide',
        slide: {
          layout: 'closing',
          eyebrow: '致谢 · CLOSING',
          title: '感谢聆听',
          subtitle: 'THANK YOU FOR WATCHING',
          ...(defaultRefs.length ? { sourceRefs: defaultRefs } : {}),
          notes: `${bp.title} · 结尾页`,
        },
      },
      40,
    );
  }

  // 6. Missing source provenance / speaker notes when sourceFiles exist
  if (bp.sourceFiles.length > 0) {
    const defaultSource = bp.sourceFiles[0].name;
    for (const s of contentSlides) {
      const hasRefs = Array.isArray(s.sourceRefs) && s.sourceRefs.length > 0;
      const hasNotes = Boolean(s.notes && s.notes.trim());
      if (!hasRefs && !hasNotes) {
        missingProvCount++;
        const pageNo = slideIndexById.get(s.id) || 1;
        pushCandidate(
          'missing-provenance-notes',
          s.id,
          'low',
          `为第 ${pageNo} 页补充来源依据与演讲备注`,
          '绑定本地源文件出处并补充演讲提纲，方便汇报溯源',
          {
            op: 'updateSlide',
            slideId: s.id,
            patch: {
              sourceRefs: [defaultSource],
              notes: buildSlideSpeakerNotes(s, defaultSource),
            },
          },
          45,
        );
      }
    }
  }

  // Compute bounded smooth deductions (sum of max caps === 100)
  const contentCount = Math.max(1, contentSlides.length);
  const nonTableCount = Math.max(1, contentSlides.filter((s) => s.layout !== 'table').length);
  const pairSlots = Math.max(1, contentSlides.length - 1);

  const longTextDed = diminishingWithRatio(longTextCount, nonTableCount, TEXT_LEN_WEIGHTS, 12);
  const longTitleDed = diminishingWithRatio(longTitleCount, nonTableCount, LONG_TITLE_WEIGHTS, 6);
  const textLenDed = Math.min(21, longTextDed + longTitleDed);
  const bulletCountDed = diminishingWithRatio(overBulletCount, contentCount, BULLET_COUNT_WEIGHTS, 12);
  const densityDed = textLenDed + bulletCountDed;
  const varietyDed = Math.min(MAX_VARIETY_DED, diminishingWithRatio(repeatCount, pairSlots, VARIETY_WEIGHTS, 10));

  const missingCharts = Math.min(needCharts, chartableTableCount);
  const visualDataDed = Math.min(MAX_VISUAL_DED, missingCharts * 9);

  const provenanceDed = diminishingWithRatio(missingProvCount, contentCount, PROVENANCE_WEIGHTS, 5);
  const structureDed = (missingKpi ? 6 : 0) + (missingClosing ? 4 : 0) + provenanceDed;

  const totalDeduction = densityDed + varietyDed + visualDataDed + structureDed;
  const score = Math.max(0, Math.min(100, 100 - totalDeduction));

  // Uncapped raw penalty for plateau-breaking when a deck has many flaws in one category
  const rawPenalty =
    longTextCount * 7 +
    longTitleCount * 4 +
    overBulletCount * 11 +
    repeatCount * 7 +
    missingCharts * 9 +
    (missingKpi ? 6 : 0) +
    (missingClosing ? 4 : 0) +
    missingProvCount * 3;

  const breakdown = {
    density: Math.max(0, 100 - Math.round((densityDed / MAX_DENSITY_DED) * 100)),
    variety: Math.max(0, 100 - Math.round((varietyDed / MAX_VARIETY_DED) * 100)),
    visualData: Math.max(0, 100 - Math.round((visualDataDed / MAX_VISUAL_DED) * 100)),
    structure: Math.max(0, 100 - Math.round((structureDed / MAX_STRUCTURE_DED) * 100)),
  };

  return { score, rawPenalty, breakdown, candidates };
}

/**
 * Pure deterministic 0..100 visual & structural blueprint score.
 */
export function scoreBlueprint(blueprint) {
  const { score, breakdown } = analyzeBlueprint(blueprint);
  return { score, breakdown };
}

/**
 * Run deterministic self-critique audit with simulation-verified monotonic improvement guarantee.
 * Every returned suggestion carries a verified executable `patch` that individually never regresses
 * `scoreBefore`, and applying all suggestions yields
 * `scoreBlueprint(updated).score === scoreAfterProjected > scoreBefore`.
 */
export function auditBlueprint(blueprint) {
  const bp = normalizeBlueprint(blueprint);
  const initial = analyzeBlueprint(bp);
  const scoreBefore = initial.score;

  // Sort candidates: severity high -> medium -> low, then priority
  const ordered = [...initial.candidates].sort((a, b) => {
    const sDiff = (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9);
    if (sDiff !== 0) return sDiff;
    return a.priority - b.priority;
  });

  // Pre-filter: enforce individual non-regression invariant against original bp
  const safeCandidates = [];
  for (const cand of ordered) {
    const singleRes = applyBlueprintPatch(bp, cand.patch);
    if (singleRes.appliedCount <= 0) continue;
    const singleScore = analyzeBlueprint(singleRes.blueprint).score;
    if (singleScore < scoreBefore) continue;
    safeCandidates.push(cand);
  }

  let simBp = cloneBlueprint(bp);
  let currentSimScore = scoreBefore;
  let currentRawPenalty = initial.rawPenalty;
  const accepted = [];
  const acceptedIds = new Set();
  const ruleCounts = new Map();

  const tryAccept = (cand) => {
    const res = applyBlueprintPatch(simBp, cand.patch);
    if (res.appliedCount <= 0) return false;
    const nextAnalysis = analyzeBlueprint(res.blueprint);
    const improves =
      nextAnalysis.score > currentSimScore ||
      (nextAnalysis.score === currentSimScore && nextAnalysis.rawPenalty < currentRawPenalty);
    if (!improves) return false;

    simBp = res.blueprint;
    currentSimScore = nextAnalysis.score;
    currentRawPenalty = nextAnalysis.rawPenalty;
    acceptedIds.add(cand.id);
    ruleCounts.set(cand.ruleId, (ruleCounts.get(cand.ruleId) || 0) + 1);
    accepted.push({
      id: cand.id,
      slideId: cand.slideId,
      severity: cand.severity,
      title: cand.title,
      reason: cand.reason,
      patch: cloneBlueprint(cand.patch),
    });
    return true;
  };

  // Pass 1: diverse high-impact pass (max 2 suggestions per ruleId so multi-flaw decks
  // receive balanced fixes across density, charts, layout variety, and structure)
  for (const cand of safeCandidates) {
    if (accepted.length >= 6) break;
    if ((ruleCounts.get(cand.ruleId) || 0) >= 2) continue;
    tryAccept(cand);
  }

  // Pass 2: fill remaining slots up to 6 without per-rule cap (handles single-flaw decks with 3-6+ issues)
  for (const cand of safeCandidates) {
    if (accepted.length >= 6) break;
    if (acceptedIds.has(cand.id)) continue;
    tryAccept(cand);
  }

  // Verify exact batch application identity & strict overall improvement
  let finalSuggestions = accepted;
  let scoreAfterProjected = scoreBefore;
  if (finalSuggestions.length > 0) {
    const batch = applyBlueprintPatch(bp, finalSuggestions.map((s) => s.patch));
    scoreAfterProjected = scoreBlueprint(batch.blueprint).score;
    if (scoreAfterProjected <= scoreBefore) {
      finalSuggestions = [];
      scoreAfterProjected = scoreBefore;
    }
  }

  return {
    scoreBefore,
    scoreAfterProjected,
    breakdown: initial.breakdown,
    suggestions: finalSuggestions,
  };
}

export const auditDeckBlueprint = auditBlueprint;

/**
 * Optional 9B LLM phrasing refinement hook.
 * Only polishes Chinese title/reason phrasing; NEVER modifies patch objects, slideIds, or scores.
 * Degrades cleanly offline or on malformed/aborted model output.
 */
export async function refineAuditWithLlm(auditResult, blueprint, { complete, signal } = {}) {
  if (!auditResult || typeof complete !== 'function' || !Array.isArray(auditResult.suggestions) || !auditResult.suggestions.length) {
    return { ...auditResult, refinedByModel: false };
  }
  if (signal?.aborted) {
    return { ...auditResult, refinedByModel: false };
  }

  const bp = normalizeBlueprint(blueprint);
  const slideTitles = new Map(bp.slides.map((s) => [s.id, s.title]));
  const compactItems = auditResult.suggestions.map((s) => ({
    id: s.id,
    slideId: s.slideId,
    slideTitle: slideTitles.get(s.slideId) || bp.title,
    severity: s.severity,
    title: s.title,
    reason: s.reason,
  }));

  const system = '你是资深演示设计审校专家。请润色每条修改建议的中文标题与理由，使其更专业简洁。严格输出 JSON：{"refinements":[{"id":"...","title":"<=30字","reason":"<=56字"}]}，不得更改 id。';
  const prompt = JSON.stringify({ deckTitle: bp.title, scoreBefore: auditResult.scoreBefore, suggestions: compactItems });

  try {
    const raw = await complete({ system, prompt, signal });
    if (!raw || signal?.aborted) return { ...auditResult, refinedByModel: false };
    const parsed = extractFirstJsonValue(raw);
    const list = Array.isArray(parsed?.refinements) ? parsed.refinements : (Array.isArray(parsed) ? parsed : []);
    if (!list.length) return { ...auditResult, refinedByModel: false };

    const byId = new Map();
    for (const item of list) {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string') continue;
      const title = typeof item.title === 'string' ? sliceCodePoints(item.title.trim(), 36) : '';
      const reason = typeof item.reason === 'string' ? sliceCodePoints(item.reason.trim(), 64) : '';
      if (title || reason) byId.set(item.id, { title, reason });
    }
    if (!byId.size) return { ...auditResult, refinedByModel: false };

    const refinedSuggestions = auditResult.suggestions.map((sug) => {
      const patchText = byId.get(sug.id);
      if (!patchText) return sug;
      return {
        ...sug,
        title: patchText.title || sug.title,
        reason: patchText.reason || sug.reason,
        patch: cloneBlueprint(sug.patch), // untouched executable patch
      };
    });

    return {
      ...auditResult,
      suggestions: refinedSuggestions,
      refinedByModel: true,
    };
  } catch {
    return { ...auditResult, refinedByModel: false };
  }
}
