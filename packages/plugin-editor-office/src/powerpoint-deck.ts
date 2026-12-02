import { z } from 'zod';

export const POWERPOINT_DECK_LAYOUTS = [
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
] as const;

export const POWERPOINT_DECK_THEME_PRESETS = [
  'executive',
  'editorial',
  'fresh',
  'dark',
] as const;

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, '颜色必须是 #RRGGBB');
const requiredText = (maximum: number) => z.string().trim().min(1).max(maximum);
const optionalText = (maximum: number) => requiredText(maximum).optional();

const bulletSchema = z.union([
  requiredText(240),
  z.object({
    title: optionalText(80),
    text: requiredText(240),
  }),
]);

const cardSchema = z.object({
  label: optionalText(40),
  title: requiredText(80),
  text: optionalText(280),
  metric: optionalText(24),
});

const timelineStepSchema = z.object({
  label: requiredText(40),
  title: requiredText(80),
  text: optionalText(180),
});

const metricSchema = z.object({
  value: requiredText(24),
  label: requiredText(80),
  detail: optionalText(120),
});

const chartSchema = z.object({
  kind: z.enum([
    'column',
    'bar',
    'barStacked',
    'barPercentStacked',
    'line',
    'area',
    'pie',
    'doughnut',
    'scatter',
    'radar',
  ]),
  categories: z.array(requiredText(50)).min(2).max(8),
  series: z.array(z.object({
    name: requiredText(60),
    values: z.array(z.number().finite()).min(2).max(8),
  })).min(1).max(3),
  title: optionalText(100),
  showLegend: z.boolean().optional(),
  showValues: z.boolean().optional(),
});

const tableSchema = z.object({
  columns: z.array(requiredText(40)).min(2).max(6),
  rows: z.array(z.array(requiredText(160)).min(2).max(6)).min(1).max(8),
  caption: optionalText(160),
});

export const powerpointDeckSchema = z.object({
  mode: z.enum(['replace', 'append']).default('replace').describe(
    'replace 清空当前演示文稿后重建；append 在末尾追加',
  ),
  theme: z.object({
    preset: z.enum(POWERPOINT_DECK_THEME_PRESETS).default('executive'),
    name: optionalText(60),
    colors: z.object({
      background: color.optional(),
      surface: color.optional(),
      text: color.optional(),
      muted: color.optional(),
      accent: color.optional(),
      accentAlt: color.optional(),
      onAccent: color.optional(),
      line: color.optional(),
    }).optional(),
    majorFont: optionalText(80),
    minorFont: optionalText(80),
  }).optional(),
  slides: z.array(z.object({
    layout: z.enum(POWERPOINT_DECK_LAYOUTS),
    eyebrow: optionalText(60),
    title: requiredText(160),
    subtitle: optionalText(220),
    body: optionalText(500),
    bullets: z.array(bulletSchema).max(6).optional(),
    cards: z.array(cardSchema).min(2).max(4).optional(),
    columns: z.array(cardSchema).min(2).max(3).optional(),
    timeline: z.array(timelineStepSchema).min(2).max(4).optional(),
    metrics: z.array(metricSchema).min(2).max(4).optional(),
    chart: chartSchema.optional(),
    table: tableSchema.optional(),
    quote: z.object({
      text: requiredText(500),
      attribution: optionalText(100),
    }).optional(),
    notes: optionalText(3_000),
    background: color.optional(),
    transition: z.enum([
      'none',
      'morph',
      'fade',
      'push',
      'wipe',
      'split',
      'circle',
      'cover',
      'pull',
      'dissolve',
      'zoom',
      'random',
    ]).optional(),
  })).min(1).max(40),
});

export type PowerPointDeck = z.infer<typeof powerpointDeckSchema>;
export type PowerPointSlide = PowerPointDeck['slides'][number];
export type PowerPointDeckLayout = typeof POWERPOINT_DECK_LAYOUTS[number];

export interface CompiledPowerPointDeck {
  readonly program: string;
  readonly mode: 'replace' | 'append';
  readonly slideCount: number;
  readonly layouts: PowerPointDeckLayout[];
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Palette {
  background: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  accentAlt: string;
  onAccent: string;
  line: string;
}

interface Theme {
  name: string;
  majorFont: string;
  minorFont: string;
  palette: Palette;
}

interface AddElement {
  kind: string;
  box: Box;
  name?: string;
  role?: string;
  text?: string;
  shape?: string;
  fill?: string;
  stroke?: {
    color?: string;
    width?: number;
  };
  style?: {
    fontFamily?: string;
    fontSize: number;
    color?: string;
    bold?: boolean;
    italic?: boolean;
    align?: 'left' | 'center' | 'right' | 'justify';
    verticalAlign?: 'top' | 'middle' | 'bottom';
    padding?: number;
    wrap?: boolean;
    autofit?: 'none' | 'shrink' | 'resize';
  };
  paragraph?: {
    bullet?: 'char' | 'number' | 'none';
    lineSpacingPct?: number;
    spaceBefore?: number;
    spaceAfter?: number;
    align?: 'left' | 'center' | 'right' | 'justify';
  };
  cornerRadiusPt?: number;
  [key: string]: unknown;
}

const CANVAS = {
  width: 960,
  height: 540,
  left: 64,
  right: 896,
  top: 48,
  contentTop: 194,
  footerTop: 510,
} as const;

const PALETTES: Record<typeof POWERPOINT_DECK_THEME_PRESETS[number], Palette> = {
  executive: {
    background: '#F4F7FB',
    surface: '#FFFFFF',
    text: '#0F172A',
    muted: '#64748B',
    accent: '#1D4ED8',
    accentAlt: '#0F766E',
    onAccent: '#FFFFFF',
    line: '#D6E0EC',
  },
  editorial: {
    background: '#F7F4EE',
    surface: '#FFFDF8',
    text: '#1C1917',
    muted: '#78716C',
    accent: '#C2410C',
    accentAlt: '#0F766E',
    onAccent: '#FFFFFF',
    line: '#DDD6CE',
  },
  fresh: {
    background: '#F1FAF7',
    surface: '#FFFFFF',
    text: '#102A2A',
    muted: '#597170',
    accent: '#0F766E',
    accentAlt: '#2563EB',
    onAccent: '#FFFFFF',
    line: '#CDE4DE',
  },
  dark: {
    background: '#111827',
    surface: '#1F2937',
    text: '#F8FAFC',
    muted: '#CBD5E1',
    accent: '#38BDF8',
    accentAlt: '#A78BFA',
    onAccent: '#08111F',
    line: '#334155',
  },
};

function resolvedTheme(deck: PowerPointDeck): Theme {
  const preset = deck.theme?.preset ?? 'executive';
  const configured = deck.theme?.colors;
  return {
    name: deck.theme?.name ?? `PPT Master ${preset}`,
    majorFont: deck.theme?.majorFont ?? 'Aptos Display',
    minorFont: deck.theme?.minorFont ?? 'Microsoft YaHei UI',
    palette: {
      background: configured?.background ?? PALETTES[preset].background,
      surface: configured?.surface ?? PALETTES[preset].surface,
      text: configured?.text ?? PALETTES[preset].text,
      muted: configured?.muted ?? PALETTES[preset].muted,
      accent: configured?.accent ?? PALETTES[preset].accent,
      accentAlt: configured?.accentAlt ?? PALETTES[preset].accentAlt,
      onAccent: configured?.onAccent ?? PALETTES[preset].onAccent,
      line: configured?.line ?? PALETTES[preset].line,
    },
  };
}

const add = (slide: string, value: AddElement): string =>
  `${slide}.add(${JSON.stringify(value)});`;

const text = (
  slide: string,
  value: string,
  box: Box,
  style: AddElement['style'],
  options: {
    name?: string;
    role?: string;
    paragraph?: AddElement['paragraph'];
  } = {},
): string => {
  const fallback = add(slide, {
  kind: 'text',
  text: value,
  box,
  ...(options.name ? { name: options.name } : {}),
  ...(options.role ? { role: options.role } : {}),
  style,
  ...(options.paragraph ? { paragraph: options.paragraph } : {}),
  });
  if (options.role !== 'slide-title') return fallback;
  return `if (${slide}Title) { ${slide}Title.update({ text: ${JSON.stringify(value)} }); } else { ${fallback} }`;
};

const shape = (
  slide: string,
  box: Box,
  fill: string | undefined,
  theme: Theme,
  options: {
    shape?: string;
    stroke?: AddElement['stroke'];
    from?: { x: number; y: number };
    to?: { x: number; y: number };
    text?: string;
    name?: string;
    role?: string;
    style?: AddElement['style'];
    paragraph?: AddElement['paragraph'];
  } = {},
): string => add(slide, {
  kind: 'shape',
  shape: options.shape ?? 'rect',
  box,
  ...(fill ? { fill } : {}),
  ...(options.stroke ? { stroke: options.stroke } : {}),
  ...(options.from ? { from: options.from } : {}),
  ...(options.to ? { to: options.to } : {}),
  ...(options.text ? { text: options.text } : {}),
  ...(options.name ? { name: options.name } : {}),
  ...(options.role ? { role: options.role } : {}),
  ...(options.style
    ? { style: options.style }
    : options.text
      ? {
          style: {
            fontFamily: theme.minorFont,
            fontSize: 14,
            color: theme.palette.text,
            verticalAlign: 'middle' as const,
          },
        }
      : {}),
  ...(options.paragraph ? { paragraph: options.paragraph } : {}),
});

function slideTitle(
  slide: string,
  value: PowerPointSlide,
  theme: Theme,
  colors = { title: theme.palette.text, muted: theme.palette.muted },
): string[] {
  const lines: string[] = [];
  if (value.eyebrow) {
    lines.push(text(
      slide,
      value.eyebrow.toUpperCase(),
      { x: CANVAS.left, y: 48, w: 760, h: 20 },
      {
        fontFamily: theme.minorFont,
        fontSize: 10,
        bold: true,
        color: theme.palette.accent,
        align: 'left',
        verticalAlign: 'middle',
      },
      { name: 'kicker', role: 'slide-eyebrow' },
    ));
  }
  lines.push(text(
    slide,
    value.title,
    { x: CANVAS.left, y: value.eyebrow ? 74 : 62, w: 832, h: 78 },
    {
      fontFamily: theme.majorFont,
      fontSize: value.title.length > 42 ? 27 : 31,
      bold: true,
      color: colors.title,
      align: 'left',
      verticalAlign: 'top',
      wrap: true,
      autofit: 'shrink',
    },
    {
      name: 'title',
      role: 'slide-title',
      paragraph: {
        lineSpacingPct: 105,
        align: 'left',
      },
    },
  ));
  if (value.subtitle) {
    lines.push(text(
      slide,
      value.subtitle,
      { x: CANVAS.left, y: 143, w: 780, h: 42 },
      {
        fontFamily: theme.minorFont,
        fontSize: 14,
        color: colors.muted,
        align: 'left',
        verticalAlign: 'top',
        wrap: true,
        autofit: 'shrink',
      },
      { name: 'subtitle', role: 'slide-subtitle' },
    ));
  }
  lines.push(shape(
    slide,
    { x: CANVAS.left, y: value.subtitle ? 181 : 158, w: 52, h: 4 },
    theme.palette.accent,
    theme,
    { name: 'title-rule', role: 'decoration' },
  ));
  return lines;
}

function slideFrame(
  slide: string,
  value: PowerPointSlide,
  index: number,
  theme: Theme,
): string[] {
  const background = value.background ?? theme.palette.background;
  const lines = [
    `${slide}.setBackground(${JSON.stringify(background)});`,
    `${slide}.setNotes(${JSON.stringify(value.notes ?? '')});`,
    `${slide}.setTransition(${JSON.stringify(value.transition ?? 'fade')});`,
  ];
  if (!['cover', 'section', 'closing'].includes(value.layout)) {
    lines.push(text(
      slide,
      String(index + 1).padStart(2, '0'),
      { x: CANVAS.right - 52, y: CANVAS.footerTop, w: 52, h: 16 },
      {
        fontFamily: theme.minorFont,
        fontSize: 9,
        color: theme.palette.muted,
        align: 'right',
        verticalAlign: 'middle',
        padding: 0,
      },
      { name: 'page-number', role: 'page-number' },
    ));
  }
  return lines;
}

function renderBullets(
  slide: string,
  value: PowerPointSlide,
  theme: Theme,
): string[] {
  const lines: string[] = [];
  let top = CANVAS.contentTop;
  if (value.body) {
    lines.push(text(
      slide,
      value.body,
      { x: CANVAS.left, y: top, w: 790, h: 56 },
      {
        fontFamily: theme.minorFont,
        fontSize: 16,
        color: theme.palette.muted,
        align: 'left',
        verticalAlign: 'top',
        wrap: true,
        autofit: 'shrink',
      },
      {
        name: 'lead',
        role: 'slide-lead',
        paragraph: { lineSpacingPct: 145 },
      },
    ));
    top += 76;
  }
  const bullets = value.bullets ?? [];
  if (bullets.length === 0) {
    throw new Error('bullets 版式需要至少一个 bullets 项目');
  }
  const rowHeight = Math.min(68, 270 / bullets.length);
  bullets.forEach((bullet, index) => {
    const y = top + index * rowHeight;
    lines.push(shape(
      slide,
      { x: CANVAS.left + 4, y: y + 9, w: 9, h: 9 },
      index === 0 ? theme.palette.accent : theme.palette.accentAlt,
      theme,
      {
        shape: 'ellipse',
        name: `bullet-mark-${index + 1}`,
        role: 'decoration',
      },
    ));
    if (typeof bullet === 'string') {
      lines.push(text(
        slide,
        bullet,
        { x: CANVAS.left + 32, y, w: 760, h: rowHeight - 8 },
        {
          fontFamily: theme.minorFont,
          fontSize: 17,
          color: theme.palette.text,
          align: 'left',
          verticalAlign: 'top',
          wrap: true,
          autofit: 'shrink',
        },
        {
          name: `bullet-${index + 1}`,
          role: 'bullet',
          paragraph: { lineSpacingPct: 135 },
        },
      ));
      return;
    }
    if (bullet.title) {
      lines.push(text(
        slide,
        bullet.title,
        { x: CANVAS.left + 32, y, w: 760, h: 24 },
        {
          fontFamily: theme.minorFont,
          fontSize: 16,
          bold: true,
          color: theme.palette.text,
          align: 'left',
          verticalAlign: 'top',
        },
        { name: `bullet-title-${index + 1}`, role: 'bullet-title' },
      ));
    }
    lines.push(text(
      slide,
      bullet.text,
      {
        x: CANVAS.left + 32,
        y: y + (bullet.title ? 24 : 0),
        w: 760,
        h: rowHeight - (bullet.title ? 31 : 8),
      },
      {
        fontFamily: theme.minorFont,
        fontSize: bullet.title ? 13 : 17,
        color: bullet.title ? theme.palette.muted : theme.palette.text,
        align: 'left',
        verticalAlign: 'top',
        wrap: true,
        autofit: 'shrink',
      },
      {
        name: `bullet-text-${index + 1}`,
        role: 'bullet-text',
        paragraph: { lineSpacingPct: 130 },
      },
    ));
  });
  return lines;
}

function renderCard(
  slide: string,
  card: z.infer<typeof cardSchema>,
  box: Box,
  index: number,
  theme: Theme,
): string[] {
  const radius = theme.name.toLowerCase().includes('fresh') ? 12 : 0;
  const lines = [shape(
    slide,
    box,
    theme.palette.surface,
    theme,
    {
      shape: radius ? 'roundRect' : 'rect',
      ...(radius ? { cornerRadiusPt: radius } : {}),
      stroke: { color: theme.palette.line, width: 1 },
      name: `card-${index + 1}`,
      role: 'card',
    },
  )];
  let y = box.y + 18;
  if (card.label) {
    lines.push(text(
      slide,
      card.label.toUpperCase(),
      { x: box.x + 18, y, w: box.w - 36, h: 16 },
      {
        fontFamily: theme.minorFont,
        fontSize: 9,
        bold: true,
        color: theme.palette.accent,
        align: 'left',
        verticalAlign: 'middle',
      },
      { name: `card-label-${index + 1}`, role: 'card-label' },
    ));
    y += 25;
  }
  if (card.metric) {
    lines.push(text(
      slide,
      card.metric,
      { x: box.x + 18, y, w: box.w - 36, h: 42 },
      {
        fontFamily: theme.majorFont,
        fontSize: 30,
        bold: true,
        color: theme.palette.accent,
        align: 'left',
        verticalAlign: 'top',
      },
      { name: `card-metric-${index + 1}`, role: 'card-metric' },
    ));
    y += 49;
  }
  lines.push(text(
    slide,
    card.title,
    { x: box.x + 18, y, w: box.w - 36, h: 42 },
    {
      fontFamily: theme.minorFont,
      fontSize: 17,
      bold: true,
      color: theme.palette.text,
      align: 'left',
      verticalAlign: 'top',
      wrap: true,
      autofit: 'shrink',
    },
    { name: `card-title-${index + 1}`, role: 'card-title' },
  ));
  if (card.text) {
    lines.push(text(
      slide,
      card.text,
      { x: box.x + 18, y: y + 45, w: box.w - 36, h: box.h - (y - box.y) - 62 },
      {
        fontFamily: theme.minorFont,
        fontSize: 12,
        color: theme.palette.muted,
        align: 'left',
        verticalAlign: 'top',
        wrap: true,
        autofit: 'shrink',
      },
      {
        name: `card-text-${index + 1}`,
        role: 'card-text',
        paragraph: { lineSpacingPct: 135 },
      },
    ));
  }
  return lines;
}

function renderCards(
  slide: string,
  value: PowerPointSlide,
  theme: Theme,
): string[] {
  const cards = value.cards ?? value.columns;
  if (!cards) throw new Error('cards 版式需要 cards 或 columns');
  const lines = slideTitle(slide, value, theme);
  const gap = 20;
  if (cards.length === 4) {
    const width = (CANVAS.right - CANVAS.left - gap) / 2;
    cards.forEach((card, index) => {
      const column = index % 2;
      const row = Math.floor(index / 2);
      lines.push(...renderCard(
        slide,
        card,
        {
          x: CANVAS.left + column * (width + gap),
          y: 204 + row * 137,
          w: width,
          h: 121,
        },
        index,
        theme,
      ));
    });
    return lines;
  }
  const width = (CANVAS.right - CANVAS.left - gap * (cards.length - 1)) / cards.length;
  cards.forEach((card, index) => {
    lines.push(...renderCard(
      slide,
      card,
      {
        x: CANVAS.left + index * (width + gap),
        y: 204,
        w: width,
        h: 260,
      },
      index,
      theme,
    ));
  });
  return lines;
}

function renderComparison(
  slide: string,
  value: PowerPointSlide,
  theme: Theme,
): string[] {
  const columns = value.columns;
  if (!columns || columns.length !== 2) {
    throw new Error('comparison 版式需要恰好两列 columns');
  }
  const lines = slideTitle(slide, value, theme);
  const width = 400;
  columns.forEach((column, index) => {
    const x = CANVAS.left + index * (width + 32);
    lines.push(shape(
      slide,
      { x, y: 202, w: width, h: 272 },
      theme.palette.surface,
      theme,
      {
        stroke: { color: theme.palette.line, width: 1 },
        name: `comparison-${index + 1}`,
        role: 'comparison-panel',
      },
    ));
    lines.push(shape(
      slide,
      { x, y: 202, w: width, h: 7 },
      index === 0 ? theme.palette.accent : theme.palette.accentAlt,
      theme,
      { name: `comparison-accent-${index + 1}`, role: 'decoration' },
    ));
    lines.push(text(
      slide,
      column.title,
      { x: x + 24, y: 228, w: width - 48, h: 46 },
      {
        fontFamily: theme.majorFont,
        fontSize: 21,
        bold: true,
        color: theme.palette.text,
        align: 'left',
        verticalAlign: 'top',
        wrap: true,
        autofit: 'shrink',
      },
      { name: `comparison-title-${index + 1}`, role: 'comparison-title' },
    ));
    if (column.text) {
      lines.push(text(
        slide,
        column.text,
        { x: x + 24, y: 286, w: width - 48, h: 154 },
        {
          fontFamily: theme.minorFont,
          fontSize: 14,
          color: theme.palette.muted,
          align: 'left',
          verticalAlign: 'top',
          wrap: true,
          autofit: 'shrink',
        },
        {
          name: `comparison-text-${index + 1}`,
          role: 'comparison-text',
          paragraph: { lineSpacingPct: 142 },
        },
      ));
    }
  });
  return lines;
}

function renderTimeline(
  slide: string,
  value: PowerPointSlide,
  theme: Theme,
): string[] {
  const steps = value.timeline;
  if (!steps) throw new Error('timeline 版式需要 timeline');
  const lines = slideTitle(slide, value, theme);
  const width = (CANVAS.right - CANVAS.left) / steps.length;
  lines.push(shape(
    slide,
    { x: CANVAS.left + width / 2, y: 270, w: CANVAS.right - CANVAS.left - width, h: 2 },
    theme.palette.line,
    theme,
    {
      shape: 'line',
      from: { x: CANVAS.left + width / 2, y: 271 },
      to: { x: CANVAS.right - width / 2, y: 271 },
      name: 'timeline-rail',
      role: 'decoration',
    },
  ));
  steps.forEach((step, index) => {
    const x = CANVAS.left + index * width;
    const center = x + width / 2;
    lines.push(shape(
      slide,
      { x: center - 7, y: 264, w: 14, h: 14 },
      index === 0 ? theme.palette.accent : theme.palette.surface,
      theme,
      {
        shape: 'ellipse',
        stroke: { color: theme.palette.accent, width: 2 },
        name: `timeline-dot-${index + 1}`,
        role: 'timeline-marker',
      },
    ));
    lines.push(text(
      slide,
      step.label.toUpperCase(),
      { x: x + 8, y: 214, w: width - 16, h: 20 },
      {
        fontFamily: theme.minorFont,
        fontSize: 9,
        bold: true,
        color: theme.palette.accent,
        align: 'center',
        verticalAlign: 'middle',
      },
      { name: `timeline-label-${index + 1}`, role: 'timeline-label' },
    ));
    lines.push(text(
      slide,
      step.title,
      { x: x + 8, y: 300, w: width - 16, h: 52 },
      {
        fontFamily: theme.minorFont,
        fontSize: 16,
        bold: true,
        color: theme.palette.text,
        align: 'center',
        verticalAlign: 'top',
        wrap: true,
        autofit: 'shrink',
      },
      { name: `timeline-title-${index + 1}`, role: 'timeline-title' },
    ));
    if (step.text) {
      lines.push(text(
        slide,
        step.text,
        { x: x + 8, y: 358, w: width - 16, h: 82 },
        {
          fontFamily: theme.minorFont,
          fontSize: 11,
          color: theme.palette.muted,
          align: 'center',
          verticalAlign: 'top',
          wrap: true,
          autofit: 'shrink',
        },
        {
          name: `timeline-text-${index + 1}`,
          role: 'timeline-text',
          paragraph: { align: 'center', lineSpacingPct: 135 },
        },
      ));
    }
  });
  return lines;
}

function renderMetrics(
  slide: string,
  value: PowerPointSlide,
  theme: Theme,
): string[] {
  const metrics = value.metrics;
  if (!metrics) throw new Error('metrics 版式需要 metrics');
  const lines = slideTitle(slide, value, theme);
  const gap = metricGap(metrics.length);
  const width = (CANVAS.right - CANVAS.left - gap * (metrics.length - 1)) / metrics.length;
  metrics.forEach((metric, index) => {
    const x = CANVAS.left + index * (width + gap);
    lines.push(shape(
      slide,
      { x, y: 218, w: width, h: 188 },
      theme.palette.surface,
      theme,
      {
        stroke: { color: theme.palette.line, width: 1 },
        name: `metric-${index + 1}`,
        role: 'metric-card',
      },
    ));
    lines.push(shape(
      slide,
      { x, y: 218, w: width, h: 5 },
      index === 0 ? theme.palette.accent : theme.palette.accentAlt,
      theme,
      { name: `metric-accent-${index + 1}`, role: 'decoration' },
    ));
    lines.push(text(
      slide,
      metric.value,
      { x: x + 18, y: 242, w: width - 36, h: 54 },
      {
        fontFamily: theme.majorFont,
        fontSize: metric.value.length > 7 ? 28 : 38,
        bold: true,
        color: theme.palette.accent,
        align: 'left',
        verticalAlign: 'middle',
        autofit: 'shrink',
      },
      { name: `metric-value-${index + 1}`, role: 'metric-value' },
    ));
    lines.push(text(
      slide,
      metric.label,
      { x: x + 18, y: 306, w: width - 36, h: 34 },
      {
        fontFamily: theme.minorFont,
        fontSize: 13,
        bold: true,
        color: theme.palette.text,
        align: 'left',
        verticalAlign: 'top',
        wrap: true,
        autofit: 'shrink',
      },
      { name: `metric-label-${index + 1}`, role: 'metric-label' },
    ));
    if (metric.detail) {
      lines.push(text(
        slide,
        metric.detail,
        { x: x + 18, y: 346, w: width - 36, h: 38 },
        {
          fontFamily: theme.minorFont,
          fontSize: 10,
          color: theme.palette.muted,
          align: 'left',
          verticalAlign: 'top',
          wrap: true,
          autofit: 'shrink',
        },
        { name: `metric-detail-${index + 1}`, role: 'metric-detail' },
      ));
    }
  });
  return lines;
}

function metricGap(count: number): number {
  if (count <= 2) return 24;
  if (count === 3) return 18;
  return 12;
}

function renderChart(
  slide: string,
  value: PowerPointSlide,
  theme: Theme,
): string[] {
  const chart = value.chart;
  if (!chart) throw new Error('chart 版式需要 chart');
  const lines = slideTitle(slide, value, theme);
  let textTop = 205;
  if (value.body) {
    lines.push(text(
      slide,
      value.body,
      { x: CANVAS.left, y: textTop, w: 270, h: 82 },
      {
        fontFamily: theme.minorFont,
        fontSize: 15,
        color: theme.palette.text,
        align: 'left',
        verticalAlign: 'top',
        wrap: true,
        autofit: 'shrink',
      },
      {
        name: 'chart-lead',
        role: 'slide-lead',
        paragraph: { lineSpacingPct: 145 },
      },
    ));
    textTop += 100;
  }
  const bullets = value.bullets ?? [];
  bullets.slice(0, 3).forEach((bullet, index) => {
    const label = typeof bullet === 'string' ? bullet : bullet.title ?? bullet.text;
    lines.push(text(
      slide,
      `• ${label}`,
      { x: CANVAS.left, y: textTop + index * 46, w: 270, h: 42 },
      {
        fontFamily: theme.minorFont,
        fontSize: 12,
        color: theme.palette.muted,
        align: 'left',
        verticalAlign: 'top',
        wrap: true,
        autofit: 'shrink',
      },
      { name: `chart-takeaway-${index + 1}`, role: 'chart-takeaway' },
    ));
  });
  const palette = [
    theme.palette.accent,
    theme.palette.accentAlt,
    theme.palette.muted,
  ];
  lines.push(add(slide, {
    kind: 'chart',
    box: { x: 364, y: 198, w: 532, h: 278 },
    name: 'native-chart',
    role: 'chart',
    chart: {
      kind: chart.kind,
      categories: chart.categories,
      series: chart.series,
      ...(chart.title ? { title: chart.title } : {}),
      colorScheme: palette,
      legendPos: chart.showLegend === false ? 'none' : 'b',
      dataLabels: chart.showValues
        ? { showValue: true }
        : false,
      gridlines: ['line', 'area', 'scatter', 'radar', 'column', 'bar'].includes(chart.kind),
    },
  }));
  return lines;
}

function renderTable(
  slide: string,
  value: PowerPointSlide,
  theme: Theme,
): string[] {
  const table = value.table;
  if (!table) throw new Error('table 版式需要 table');
  if (table.rows.some(row => row.length !== table.columns.length)) {
    throw new Error('table.rows 中每一行的列数必须与 table.columns 一致');
  }
  const lines = slideTitle(slide, value, theme);
  const rowHeight = table.rows.length > 5 ? 32 : 38;
  const rowHeights = [40, ...table.rows.map(() => rowHeight)];
  const height = rowHeights.reduce((sum, row) => sum + row, 0);
  const columnWidth = (CANVAS.right - CANVAS.left) / table.columns.length;
  const cells: Array<Record<string, unknown>> = table.columns.map((column, col) => ({
    row: 0,
    col,
    text: column,
    fill: theme.palette.text,
    verticalAlign: 'middle',
    style: {
      fontFamily: theme.minorFont,
      fontSize: 11,
      bold: true,
      color: theme.palette.onAccent,
      align: 'left',
    },
  }));
  table.rows.forEach((row, rowIndex) => {
    row.forEach((cell, col) => {
      cells.push({
        row: rowIndex + 1,
        col,
        text: cell,
        fill: rowIndex % 2 === 0 ? theme.palette.surface : theme.palette.background,
        verticalAlign: 'middle',
        style: {
          fontFamily: theme.minorFont,
          fontSize: 11,
          color: theme.palette.text,
          align: 'left',
        },
      });
    });
  });
  lines.push(add(slide, {
    kind: 'table',
    box: {
      x: CANVAS.left,
      y: 198,
      w: CANVAS.right - CANVAS.left,
      h: height,
    },
    rows: rowHeights.length,
    cols: table.columns.length,
    columnWidths: table.columns.map(() => columnWidth),
    rowHeights,
    cells,
    border: {
      color: theme.palette.line,
      width: 1,
      scope: 'all',
    },
    name: 'native-table',
    role: 'table',
  }));
  if (table.caption) {
    lines.push(text(
      slide,
      table.caption,
      { x: CANVAS.left, y: Math.min(198 + height + 12, 468), w: 760, h: 24 },
      {
        fontFamily: theme.minorFont,
        fontSize: 9,
        color: theme.palette.muted,
        align: 'left',
        verticalAlign: 'top',
        wrap: true,
        autofit: 'shrink',
      },
      { name: 'table-caption', role: 'caption' },
    ));
  }
  return lines;
}

function renderQuote(
  slide: string,
  value: PowerPointSlide,
  theme: Theme,
): string[] {
  const quote = value.quote;
  if (!quote) throw new Error('quote 版式需要 quote');
  const lines = slideTitle(slide, value, theme);
  lines.push(shape(
    slide,
    { x: CANVAS.left, y: 205, w: 8, h: 236 },
    theme.palette.accent,
    theme,
    { name: 'quote-rule', role: 'decoration' },
  ));
  lines.push(text(
    slide,
    `“${quote.text}”`,
    { x: CANVAS.left + 40, y: 210, w: 744, h: 174 },
    {
      fontFamily: theme.majorFont,
      fontSize: quote.text.length > 110 ? 25 : 31,
      bold: true,
      color: theme.palette.text,
      align: 'left',
      verticalAlign: 'middle',
      wrap: true,
      autofit: 'shrink',
    },
    {
      name: 'quote',
      role: 'quote',
      paragraph: { lineSpacingPct: 118 },
    },
  ));
  if (quote.attribution) {
    lines.push(text(
      slide,
      `— ${quote.attribution}`,
      { x: CANVAS.left + 40, y: 405, w: 700, h: 28 },
      {
        fontFamily: theme.minorFont,
        fontSize: 13,
        color: theme.palette.muted,
        align: 'left',
        verticalAlign: 'middle',
      },
      { name: 'quote-attribution', role: 'quote-attribution' },
    ));
  }
  return lines;
}

function renderStatement(
  slide: string,
  value: PowerPointSlide,
  theme: Theme,
): string[] {
  const lines: string[] = [];
  if (value.eyebrow) {
    lines.push(text(
      slide,
      value.eyebrow.toUpperCase(),
      { x: 96, y: 104, w: 768, h: 24 },
      {
        fontFamily: theme.minorFont,
        fontSize: 11,
        bold: true,
        color: theme.palette.accent,
        align: 'center',
        verticalAlign: 'middle',
      },
      { name: 'statement-eyebrow', role: 'slide-eyebrow' },
    ));
  }
  lines.push(text(
    slide,
    value.title,
    { x: 96, y: 152, w: 768, h: 174 },
    {
      fontFamily: theme.majorFont,
      fontSize: value.title.length > 52 ? 32 : 40,
      bold: true,
      color: theme.palette.text,
      align: 'center',
      verticalAlign: 'middle',
      wrap: true,
      autofit: 'shrink',
    },
    {
      name: 'statement',
      role: 'slide-title',
      paragraph: { align: 'center', lineSpacingPct: 105 },
    },
  ));
  if (value.subtitle ?? value.body) {
    lines.push(text(
      slide,
      value.subtitle ?? value.body ?? '',
      { x: 150, y: 342, w: 660, h: 70 },
      {
        fontFamily: theme.minorFont,
        fontSize: 15,
        color: theme.palette.muted,
        align: 'center',
        verticalAlign: 'top',
        wrap: true,
        autofit: 'shrink',
      },
      {
        name: 'statement-support',
        role: 'slide-subtitle',
        paragraph: { align: 'center', lineSpacingPct: 145 },
      },
    ));
  }
  lines.push(shape(
    slide,
    { x: 440, y: 136, w: 80, h: 4 },
    theme.palette.accent,
    theme,
    { name: 'statement-rule', role: 'decoration' },
  ));
  return lines;
}

function renderCover(
  slide: string,
  value: PowerPointSlide,
  theme: Theme,
): string[] {
  const cover = theme.palette.text;
  const lines = [
    shape(
      slide,
      { x: 0, y: 0, w: 18, h: CANVAS.height },
      theme.palette.accent,
      theme,
      { name: 'cover-spine', role: 'decoration' },
    ),
    shape(
      slide,
      { x: 760, y: 64, w: 124, h: 124 },
      theme.palette.accent,
      theme,
      {
        shape: 'ellipse',
        name: 'cover-motif',
        role: 'decoration',
      },
    ),
  ];
  if (value.eyebrow) {
    lines.push(text(
      slide,
      value.eyebrow.toUpperCase(),
      { x: 72, y: 76, w: 640, h: 24 },
      {
        fontFamily: theme.minorFont,
        fontSize: 11,
        bold: true,
        color: theme.palette.accent,
        align: 'left',
        verticalAlign: 'middle',
      },
      { name: 'cover-eyebrow', role: 'slide-eyebrow' },
    ));
  }
  lines.push(text(
    slide,
    value.title,
    { x: 72, y: 142, w: 740, h: 174 },
    {
      fontFamily: theme.majorFont,
      fontSize: value.title.length > 34 ? 40 : 49,
      bold: true,
      color: theme.palette.onAccent,
      align: 'left',
      verticalAlign: 'middle',
      wrap: true,
      autofit: 'shrink',
    },
    {
      name: 'cover-title',
      role: 'slide-title',
      paragraph: { lineSpacingPct: 98, align: 'left' },
    },
  ));
  if (value.subtitle ?? value.body) {
    lines.push(text(
      slide,
      value.subtitle ?? value.body ?? '',
      { x: 72, y: 334, w: 650, h: 74 },
      {
        fontFamily: theme.minorFont,
        fontSize: 17,
        color: theme.palette.onAccent,
        align: 'left',
        verticalAlign: 'top',
        wrap: true,
        autofit: 'shrink',
      },
      {
        name: 'cover-subtitle',
        role: 'slide-subtitle',
        paragraph: { lineSpacingPct: 145 },
      },
    ));
  }
  lines.push(shape(
    slide,
    { x: 72, y: 322, w: 84, h: 4 },
    theme.palette.accent,
    theme,
    { name: 'cover-rule', role: 'decoration' },
  ));
  if (value.background === undefined) {
    lines.unshift(`${slide}.setBackground(${JSON.stringify(cover)});`);
  }
  return lines;
}

function renderSection(
  slide: string,
  value: PowerPointSlide,
  index: number,
  theme: Theme,
): string[] {
  const lines = [
    shape(
      slide,
      { x: 0, y: 0, w: 244, h: CANVAS.height },
      theme.palette.text,
      theme,
      { name: 'section-field', role: 'decoration' },
    ),
    text(
      slide,
      String(index + 1).padStart(2, '0'),
      { x: 54, y: 62, w: 110, h: 92 },
      {
        fontFamily: theme.majorFont,
        fontSize: 60,
        bold: true,
        color: theme.palette.accent,
        align: 'left',
        verticalAlign: 'middle',
      },
      { name: 'section-number', role: 'page-number' },
    ),
  ];
  if (value.eyebrow) {
    lines.push(text(
      slide,
      value.eyebrow.toUpperCase(),
      { x: 302, y: 142, w: 548, h: 24 },
      {
        fontFamily: theme.minorFont,
        fontSize: 10,
        bold: true,
        color: theme.palette.accent,
        align: 'left',
        verticalAlign: 'middle',
      },
      { name: 'section-eyebrow', role: 'slide-eyebrow' },
    ));
  }
  lines.push(text(
    slide,
    value.title,
    { x: 302, y: 180, w: 548, h: 126 },
    {
      fontFamily: theme.majorFont,
      fontSize: value.title.length > 30 ? 34 : 42,
      bold: true,
      color: theme.palette.text,
      align: 'left',
      verticalAlign: 'top',
      wrap: true,
      autofit: 'shrink',
    },
    {
      name: 'section-title',
      role: 'slide-title',
      paragraph: { lineSpacingPct: 105, align: 'left' },
    },
  ));
  if (value.subtitle ?? value.body) {
    lines.push(text(
      slide,
      value.subtitle ?? value.body ?? '',
      { x: 302, y: 318, w: 510, h: 70 },
      {
        fontFamily: theme.minorFont,
        fontSize: 14,
        color: theme.palette.muted,
        align: 'left',
        verticalAlign: 'top',
        wrap: true,
        autofit: 'shrink',
      },
      {
        name: 'section-support',
        role: 'slide-subtitle',
        paragraph: { lineSpacingPct: 145 },
      },
    ));
  }
  return lines;
}

function renderClosing(
  slide: string,
  value: PowerPointSlide,
  theme: Theme,
): string[] {
  const lines = [
    shape(
      slide,
      { x: 64, y: 64, w: 832, h: 412 },
      theme.palette.text,
      theme,
      { name: 'closing-field', role: 'decoration' },
    ),
    text(
      slide,
      value.title,
      { x: 112, y: 154, w: 736, h: 144 },
      {
        fontFamily: theme.majorFont,
        fontSize: value.title.length > 34 ? 34 : 46,
        bold: true,
        color: theme.palette.onAccent,
        align: 'left',
        verticalAlign: 'middle',
        wrap: true,
        autofit: 'shrink',
      },
      {
        name: 'closing-title',
        role: 'slide-title',
        paragraph: { lineSpacingPct: 100, align: 'left' },
      },
    ),
    shape(
      slide,
      { x: 112, y: 309, w: 94, h: 5 },
      theme.palette.accent,
      theme,
      { name: 'closing-rule', role: 'decoration' },
    ),
  ];
  if (value.subtitle ?? value.body) {
    lines.push(text(
      slide,
      value.subtitle ?? value.body ?? '',
      { x: 112, y: 338, w: 660, h: 48 },
      {
        fontFamily: theme.minorFont,
        fontSize: 15,
        color: theme.palette.onAccent,
        align: 'left',
        verticalAlign: 'top',
        wrap: true,
        autofit: 'shrink',
      },
      {
        name: 'closing-subtitle',
        role: 'slide-subtitle',
        paragraph: { lineSpacingPct: 140 },
      },
    ));
  }
  return lines;
}

function renderSlide(
  slide: string,
  value: PowerPointSlide,
  index: number,
  theme: Theme,
): string[] {
  const lines = slideFrame(slide, value, index, theme);
  switch (value.layout) {
    case 'cover':
      return lines.concat(renderCover(slide, value, theme));
    case 'section':
      return lines.concat(renderSection(slide, value, index, theme));
    case 'statement':
      return lines.concat(renderStatement(slide, value, theme));
    case 'bullets':
      return lines.concat(slideTitle(slide, value, theme), renderBullets(slide, value, theme));
    case 'cards':
      return lines.concat(renderCards(slide, value, theme));
    case 'comparison':
      return lines.concat(renderComparison(slide, value, theme));
    case 'timeline':
      return lines.concat(renderTimeline(slide, value, theme));
    case 'metrics':
      return lines.concat(renderMetrics(slide, value, theme));
    case 'chart':
      return lines.concat(renderChart(slide, value, theme));
    case 'table':
      return lines.concat(renderTable(slide, value, theme));
    case 'quote':
      return lines.concat(renderQuote(slide, value, theme));
    case 'closing':
      return lines.concat(renderClosing(slide, value, theme));
  }
}

export function compilePowerPointDeck(input: unknown): CompiledPowerPointDeck {
  const deck = powerpointDeckSchema.parse(input);
  const theme = resolvedTheme(deck);
  const mode = deck.mode;
  const lines = [
    '// PPT Master planning and quality rules adapted to GenOffice presentation/v1.',
    `deck.setSize(${JSON.stringify({ width: CANVAS.width, height: CANVAS.height })});`,
    "const sourceLayout = deck.slide(0).inspect().layout;",
    "const titleLayout = deck.layouts().find(layout => layout.path === sourceLayout && layout.placeholders.some(slot => slot.type === 'title' || slot.type === 'ctrTitle'));",
  ];

  if (mode === 'replace') {
    lines.push(
      "let existingSlideCount = deck.inspect({ level: 'outline' }).slideCount;",
      'while (existingSlideCount > 1) {',
      '  deck.deleteSlide(existingSlideCount - 1);',
      '  existingSlideCount -= 1;',
      '}',
      "const first = deck.slide(0);",
      "const existingTitle = first.findOne({ role: 'title' }) || first.findOne({ role: 'ctrTitle' });",
      "for (const element of first.find({})) {",
      "  if (!existingTitle || element.id !== existingTitle.id) element.remove();",
      "}",
    );
  }

  deck.slides.forEach((slide, index) => {
    const variable = `slide${index}`;
    if (mode === 'replace' && index === 0) {
      lines.push(`const ${variable} = deck.slide(0);`);
    } else {
      lines.push(`const ${variable} = deck.addSlide(titleLayout ? { layout: titleLayout.path } : undefined);`);
    }
    lines.push(`const ${variable}Title = ${variable}.findOne({ role: 'title' }) || ${variable}.findOne({ role: 'ctrTitle' });`);
    lines.push(...renderSlide(variable, slide, index, theme));
  });
  lines.push("return deck.inspect({ level: 'outline' });");

  return {
    program: lines.join('\n'),
    mode,
    slideCount: deck.slides.length,
    layouts: deck.slides.map(slide => slide.layout),
  };
}
