// Office action: box-select intelligent file organization (`files.organize`).
// Returns a structured preview plan when invoked interactively, or applies directly if called via action.
import path from 'node:path';
import { planOrganize, applyOrganize } from './organize.js';

export const actions = [
  {
    id: 'files.organize',
    label: '智能分类整理',
    labelFor: (ctx) => (ctx.all.length > 1 ? `智能整理这 ${ctx.all.length} 个文件` : '智能分类整理该文件'),
    hint: '按内容与类型归入分类子文件夹，支持一键撤销',
    rank: 55,
    rankFor: (ctx) => (ctx.all.length >= 2 ? 15 : 55),
    applies: (ctx) => ctx.kind === 'files' && ctx.all.length >= 1,
    async run(ctx, env) {
      const paths = ctx.all.map((f) => f.path);
      const baseDir = path.dirname(paths[0]);
      const plan = await planOrganize(paths, { baseDir, complete: env.complete, signal: env.signal });
      if (env.param === 'preview') {
        return {
          kind: 'organize-plan',
          plan,
          message: `已为 ${plan.items.length} 个文件生成分类预览方案。`,
        };
      }
      const res = applyOrganize(plan, { historyDir: env.organizeHistoryDir });
      if (!res.ok) throw new Error(res.error || '文件整理失败');
      return {
        kind: 'organize-done',
        txId: res.txId,
        moved: res.moved,
        path: res.baseDir,
        message: res.message,
      };
    },
  },
];
