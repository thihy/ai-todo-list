import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { runPresentationProgram } from '@bitclub.ai/opendesk-office/presentation-automation';
import {
  compilePowerPointDeck,
  powerpointDeckSchema,
} from '../../packages/plugin-editor-office/src/powerpoint-deck';

const completeDeck = {
  mode: 'replace',
  theme: {
    preset: 'fresh',
    majorFont: 'Aptos Display',
    minorFont: 'Microsoft YaHei UI',
  },
  slides: [
    {
      layout: 'cover',
      eyebrow: '2026 产品路线',
      title: '让每一次演示都从清晰结论开始',
      subtitle: '从材料整理到原生 PPT，在一个工作流里完成。',
      notes: '用一句话说明目标。',
    },
    {
      layout: 'section',
      eyebrow: '第一部分',
      title: '问题不在工具数量，而在工作流断裂',
      subtitle: '内容、设计与交付需要共享同一份结构。',
    },
    {
      layout: 'statement',
      eyebrow: '核心判断',
      title: '先确定听众要做什么，再决定每页展示什么。',
      subtitle: '版式服务于叙事，而不是反过来。',
    },
    {
      layout: 'bullets',
      eyebrow: '现状',
      title: '传统生成方式把成本推给了使用者',
      body: '材料越多，返工越频繁。',
      bullets: [
        { title: '结构缺失', text: '内容被直接塞进页面，读者找不到决策路径。' },
        { title: '设计不可控', text: '大量坐标和装饰让修正成本持续上升。' },
        { title: '交付不可编辑', text: '图片式结果很难继续维护。' },
      ],
    },
    {
      layout: 'cards',
      eyebrow: '工作流',
      title: '四个动作构成一次完整生成',
      cards: [
        { label: 'Plan', title: '规划', text: '明确受众、结论和逐页任务。', metric: '01' },
        { label: 'Do', title: '创作', text: '选择语义版式并写入精简内容。', metric: '02' },
        { label: 'Check', title: '检查', text: '读取结构和排版校验，定位风险。', metric: '03' },
      ],
    },
    {
      layout: 'comparison',
      eyebrow: '方式对比',
      title: '语义 brief 比手写程序更稳定',
      columns: [
        { title: '手写坐标', text: '需要记忆大量 API 与几何细节，返工成本高。' },
        { title: '结构化版式', text: '由编译器维护网格、层级和可读性，AI 专注内容。' },
      ],
    },
    {
      layout: 'timeline',
      eyebrow: '交付路径',
      title: '从想法到原生演示文稿',
      timeline: [
        { label: '01', title: '理解材料', text: '提取事实、结论和证据。' },
        { label: '02', title: '组织叙事', text: '确定页面顺序和角色。' },
        { label: '03', title: '生成 PPT', text: '用 GenOffice 一次事务写入。' },
      ],
    },
    {
      layout: 'metrics',
      eyebrow: '预期收益',
      title: '更少步骤，更高交付质量',
      metrics: [
        { value: '1×', label: '一次结构化生成', detail: '从内容到可编辑页面。' },
        { value: '12', label: '语义版式', detail: '覆盖常见表达任务。' },
        { value: '0', label: '外部导出脚本', detail: '直接调用 GenOffice。' },
      ],
    },
    {
      layout: 'chart',
      eyebrow: '效果',
      title: '把重复劳动压缩到一次事务',
      body: '关键指标从人工拼接转向可复用生成流程。',
      bullets: ['保持内容可编辑', '统一设计语言', '直接返回校验结果'],
      chart: {
        kind: 'column',
        categories: ['材料整理', '页面设计', '格式修正'],
        series: [{ name: '处理时间', values: [36, 44, 20] }],
        title: '处理时间分布（示意）',
        showLegend: false,
        showValues: true,
      },
    },
    {
      layout: 'table',
      eyebrow: '能力边界',
      title: '生成与精修各自承担明确职责',
      table: {
        columns: ['场景', '推荐工具'],
        rows: [
          ['整稿生成', 'slides_compose_presentation'],
          ['局部精修', 'slides_edit_presentation'],
        ],
        caption: '两者都通过 GenOffice presentation/v1 事务写回。',
      },
    },
    {
      layout: 'quote',
      eyebrow: '原则',
      title: '一页只承担一个清晰的沟通任务',
      quote: {
        text: '好的页面不是信息最多，而是让下一步行动最明确。',
        attribution: '演示设计原则',
      },
    },
    {
      layout: 'closing',
      title: '现在，用结论驱动每一页',
      subtitle: '结构化生成，原生编辑，一次交付。',
    },
  ],
} as const;

describe('PPT Master deck composer', () => {
  it('compiles every supported semantic layout into a valid GenOffice transaction', async () => {
    const parsed = powerpointDeckSchema.parse(completeDeck);
    const compiled = compilePowerPointDeck(parsed);

    expect(compiled.slideCount).toBe(12);
    expect(compiled.layouts).toEqual([
      'cover',
      'section',
      'statement',
      'bullets',
      'cards',
      'comparison',
      'timeline',
      'metrics',
      'chart',
      'table',
      'quote',
      'closing',
    ]);
    expect(compiled.program).toContain('presentation/v1');
    expect(compiled.program).toContain("kind\":\"chart");
    expect(compiled.program).toContain("kind\":\"table");
    expect(compiled.program).not.toMatch(/\bpython\b/i);
    expect(compiled.program).not.toContain('svg_to_pptx');

    const result = await runPresentationProgram({
      startFrom: 'blank',
      program: compiled.program,
    });
    if (!result.ok) {
      throw new Error(`${result.error.code}: ${result.error.message}`);
    }
    expect(result.validation.valid).toBe(true);
    expect(
      result.validation.summary.qualityPassed,
      JSON.stringify(result.validation.warnings, null, 2),
    ).toBe(true);
    expect(result.diff.slidesAdded).toHaveLength(11);
    expect(result.value).toMatchObject({ slideCount: 12 });
  }, 30_000);

  it('appends a new deck without deleting or clearing existing slides', async () => {
    const first = await runPresentationProgram({
      startFrom: 'blank',
      program: compilePowerPointDeck({
        mode: 'replace',
        slides: [
          {
            layout: 'cover',
            title: '原演示文稿',
          },
        ],
      }).program,
    });
    if (!first.ok) throw new Error(first.error.message);

    const appended = await runPresentationProgram({
      startFrom: 'current',
      currentBytes: first.bytes,
      currentRevision: first.revision.after,
      expectedRevision: first.revision.after,
      program: compilePowerPointDeck({
        mode: 'append',
        slides: [
          {
            layout: 'metrics',
            title: '追加页',
            metrics: [
              { value: '2', label: '总页数' },
              { value: '100%', label: '原生可编辑' },
            ],
          },
        ],
      }).program,
    });
    if (!appended.ok) throw new Error(appended.error.message);

    expect(appended.value).toMatchObject({ slideCount: 2 });
    expect(appended.diff.slidesAdded).toHaveLength(1);
    expect(appended.diff.slidesRemoved).toEqual([]);
  }, 30_000);

  async function styledTitleDeck() {
    const template = await runPresentationProgram({
      startFrom: 'blank',
      program: "return deck.slide(0).inspect().layout;",
    });
    if (!template.ok) throw new Error(template.error.message);
    const layoutPath = String(template.value);
    const zip = await JSZip.loadAsync(template.bytes);
    const layoutXml = await zip.file(layoutPath)!.async('string');
    zip.file(layoutPath, layoutXml.replace('</p:spTree>',
      '<p:sp><p:nvSpPr><p:cNvPr id="10" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="500000" y="300000"/><a:ext cx="8000000" cy="900000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle><a:lvl1pPr><a:defRPr sz="3200"/></a:lvl1pPr></a:lstStyle><a:p/></p:txBody></p:sp></p:spTree>'));
    const styledTemplate = await runPresentationProgram({
      startFrom: 'current',
      currentBytes: await zip.generateAsync({ type: 'uint8array' }),
      program: `deck.slide(0).setLayout(${JSON.stringify(layoutPath)});`,
    });
    if (!styledTemplate.ok) throw new Error(styledTemplate.error.message);
    return styledTemplate;
  }

  it('writes generated titles into template placeholders on existing and new slides', async () => {
    const styledTemplate = await styledTitleDeck();
    const compiled = compilePowerPointDeck({
      mode: 'replace',
      slides: [{ layout: 'cover', title: 'Template cover' }, { layout: 'cover', title: 'Template next' }],
    });
    const result = await runPresentationProgram({
      startFrom: 'current',
      currentBytes: styledTemplate.bytes,
      currentRevision: styledTemplate.revision.after,
      expectedRevision: styledTemplate.revision.after,
      program: compiled.program.replace("return deck.inspect({ level: 'outline' });",
        "return [deck.slide(0).findOne({ role: 'ctrTitle' }).inspect(), deck.slide(1).findOne({ role: 'ctrTitle' }).inspect()];"),
    });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value).toMatchObject([{ text: 'Template cover' }, { text: 'Template next' }]);
  });

  it('creates layout title placeholders on manually added slides', async () => {
    const styledTemplate = await styledTitleDeck();
    const result = await runPresentationProgram({
      startFrom: 'current',
      currentBytes: styledTemplate.bytes,
      currentRevision: styledTemplate.revision.after,
      expectedRevision: styledTemplate.revision.after,
      program: `const layout = deck.slide(0).inspect().layout;
        deck.addSlide({ layout });
        const title = deck.slide(1).findOne({ role: 'ctrTitle' });
        if (!title) return { missingTitle: true };
        title.update({ text: '手工标题' });
        return null;`,
    });
    if (!result.ok) throw new Error(result.error.message);
    const reopened = await runPresentationProgram({
      startFrom: 'current',
      currentBytes: result.bytes,
      currentRevision: result.revision.after,
      expectedRevision: result.revision.after,
      program: "return deck.slide(1).findOne({ role: 'ctrTitle' }).inspect();",
    });
    if (!reopened.ok) throw new Error(reopened.error.message);
    expect(reopened.value).toMatchObject({
      role: 'ctrTitle',
      text: '手工标题',
      style: { fontSize: 32 },
    });
  });

  it('rejects layouts that do not include their required content', () => {
    expect(() => compilePowerPointDeck({
      slides: [
        {
          layout: 'comparison',
          title: '缺少对比列',
        },
      ],
    })).toThrow('comparison 版式需要恰好两列 columns');
  });
});
