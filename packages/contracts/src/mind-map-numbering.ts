export const mindMapNumberingStyles = {
  decimal: '1、2、3',
  alphabetic: 'A、B、C',
  lowercase: 'a、b、c',
  roman: 'I、II、III',
  hierarchical: '1、1.1、1.2',
  none: '不编号',
} as const;

export type MindMapNumbering = keyof typeof mindMapNumberingStyles;

export const xmindNumberingFormats: Readonly<Record<string, MindMapNumbering>> = {
  arabic: 'decimal', uppercase: 'alphabetic', lowercase: 'lowercase', roman: 'roman', none: 'none',
};

export interface MindMapNumberingOptions {
  prefix?: string;
  suffix?: string;
  separator?: string;
  prepend?: true;
  depth?: number;
  legacy?: true;
}

export interface MindMapNumberingSettings {
  numbering?: MindMapNumbering;
  numberingOptions?: MindMapNumberingOptions;
}

export function readMindMapNumbering(value: unknown): MindMapNumbering | undefined {
  return typeof value === 'string' && Object.hasOwn(mindMapNumberingStyles, value)
    ? value as MindMapNumbering : undefined;
}

export function readMindMapNumberingSettings(input: MindMapNumberingSettings): MindMapNumberingSettings {
  const numbering = readMindMapNumbering(input.numbering);
  const options = input.numberingOptions;
  if (!options || typeof options !== 'object' || (!numbering && options.legacy !== true)) {
    return numbering ? { numbering } : {};
  }
  const numberingOptions: MindMapNumberingOptions = {};
  for (const key of ['prefix', 'suffix', 'separator'] as const) {
    const text = options[key];
    if (typeof text === 'string') numberingOptions[key] = text.replace(/[\r\n\t]+/g, ' ').slice(0, 64);
  }
  if (options.prepend === true) numberingOptions.prepend = true;
  if (options.legacy === true) numberingOptions.legacy = true;
  if (typeof options.depth === 'number' && Number.isSafeInteger(options.depth)) numberingOptions.depth = options.depth;
  return {
    ...(numbering ? { numbering } : {}),
    ...(Object.keys(numberingOptions).length ? { numberingOptions } : {}),
  };
}
