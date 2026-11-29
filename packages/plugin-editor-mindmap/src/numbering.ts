import type { MindMapCanvasNode, MindMapNode } from 'simple-mind-map';
import type { MindMapNumbering, MindMapNumberingOptions } from '@ai-todo/contracts';

function alphabetic(ordinal: number) {
  let label = '';
  for (let n = ordinal; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + (n - 1) % 26) + label;
  }
  return label;
}

interface NumberingRule {
  style: Exclude<MindMapNumbering, 'none'>;
  depth: number;
  options?: MindMapNumberingOptions;
}

interface NumberingState {
  label: string;
  sequence: string;
  rule: NumberingRule;
}

function childNumberingRule(parent: MindMapNode, inherited?: NumberingRule): NumberingRule | undefined {
  const { numbering, numberingOptions: local } = parent.data;
  if (numbering === 'none') return;
  const inheritedDepth = inherited ? inherited.depth - 1 : 0;
  const inheritedStyle = inheritedDepth > 0 ? inherited?.style : undefined;
  const style = numbering ?? (local?.legacy && local.depth !== undefined ? inherited?.style : inheritedStyle);
  if (!style) return;
  const legacy = local?.legacy === true || (!numbering && inherited?.options?.legacy === true);
  const depth = local?.depth ??
    (legacy ? inheritedDepth || (numbering ? 3 : 0) : numbering ? (style === 'hierarchical' ? Infinity : 1) : inheritedDepth);
  if (depth <= 0) return;
  if (!legacy) return { style, depth, options: local };
  return {
    style, depth,
    options: {
      legacy: true,
      prepend: local ? local.prepend : true,
      prefix: local?.prefix ?? '',
      suffix: local?.suffix ?? '',
      separator: local?.separator ?? inherited?.options?.separator,
    },
  };
}

const romanDigits = [
  [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
  [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
] as const;

function roman(ordinal: number) {
  let label = '';
  for (const [value, digit] of romanDigits) {
    label += digit.repeat(Math.floor(ordinal / value));
    ordinal %= value;
  }
  return label;
}

const numberFormatters = {
  alphabetic,
  lowercase: (ordinal: number) => alphabetic(ordinal).toLowerCase(),
  roman,
  decimal: String,
  hierarchical: String,
};

function prependsParentNumber(rule: NumberingRule, inherited?: NumberingState) {
  return rule.options?.prepend === true || (rule.style === 'hierarchical' && inherited?.rule.style === 'hierarchical');
}

function numberTopic(rule: NumberingRule, ordinal: number, inherited?: NumberingState): NumberingState {
  const { style, options } = rule;
  const prepend = prependsParentNumber(rule, inherited);
  const value = numberFormatters[style](ordinal);
  const sequence = prepend && inherited ? inherited.sequence + (options?.separator ?? '.') + value : value;
  const label = (options?.prefix ?? '') + sequence + (options?.suffix ?? '.');
  return { label, sequence, rule };
}

function walkNumbering(root: MindMapNode, visitor: (node: MindMapNode, rule: NumberingRule | undefined, number?: NumberingState) => void) {
  function visit(parent: MindMapNode, inherited?: NumberingState) {
    const rule = childNumberingRule(parent, inherited?.rule);
    visitor(parent, rule, inherited);
    let ordinal = 0;
    for (const child of parent.children) {
      const number = rule && !child.data.floating ? numberTopic(rule, ++ordinal, inherited) : undefined;
      visit(child, number);
    }
  }
  visit(root);
}

export function mindMapNumberLabels(root: MindMapNode): ReadonlyMap<MindMapNode, string> {
  const labels = new Map<MindMapNode, string>();
  walkNumbering(root, (node, _rule, number) => {
    if (number) labels.set(node, number.label);
  });
  return labels;
}

export function mindMapNumberingForExport(root: MindMapNode) {
  const rules = new Map<MindMapNode, { style: MindMapNumbering; prefix: string; suffix: string; separator?: string; prepend: boolean }>();
  walkNumbering(root, (node, rule, number) => {
    if (rule && (node.children.length || node.data.numbering)) rules.set(node, {
      style: rule.style === 'hierarchical' ? 'decimal' : rule.style,
      prefix: rule.options?.prefix ?? '',
      suffix: rule.options?.suffix ?? '.',
      separator: rule.options?.separator,
      prepend: prependsParentNumber(rule, number),
    });
    else if (node.data.numbering === 'none') rules.set(node, { style: 'none', prefix: '', suffix: '', prepend: false });
  });
  return rules;
}

type NumberedNode = MindMapNode & { _node?: MindMapCanvasNode };

export interface NumberingCanvasNode extends MindMapCanvasNode {
  opt: { topicNumber?: NumberingState };
  createTextNode(text: string): { node: { addClass(name: string): void }; width: number; height: number };
}

export interface NumberingPrefix {
  name: string;
  createNodeData(input: { data: MindMapNode; parent: NumberedNode | null; index: number }): ['topicNumber', NumberingState | undefined];
  updateNodeData(node: NumberingCanvasNode, data: { topicNumber?: NumberingState }): boolean;
  createContent(node: NumberingCanvasNode): ReturnType<NumberingCanvasNode['createTextNode']> | undefined;
}

export class MindMapNumberingPlugin {
  static readonly instanceName = 'topicNumbering';
  static readonly preload = true;

  constructor({ mindMap }: { mindMap: { nodeInnerPrefixList: NumberingPrefix[] } }) {
    const indexes = new WeakMap<MindMapNode, Map<MindMapNode, number>>();
    mindMap.nodeInnerPrefixList.push({
      name: 'topicNumber',
      createNodeData({ data, parent, index }) {
        if (parent && index === 0) indexes.delete(parent);
        if (!parent || data.data.floating) return ['topicNumber', undefined];
        const inherited = (parent._node as NumberingCanvasNode | undefined)?.opt.topicNumber;
        const rule = childNumberingRule(parent, inherited?.rule);
        if (!rule) return ['topicNumber', undefined];
        if (!indexes.has(parent)) {
          const positions = new Map<MindMapNode, number>();
          for (const child of parent.children) {
            if (!child.data.floating) positions.set(child, positions.size + 1);
          }
          indexes.set(parent, positions);
        }
        const ordinal = indexes.get(parent)?.get(data);
        if (!ordinal) return ['topicNumber', undefined];
        return ['topicNumber', numberTopic(rule, ordinal, inherited)];
      },
      updateNodeData(node, { topicNumber }) {
        const previous = node.opt.topicNumber;
        node.opt.topicNumber = topicNumber;
        return previous?.label !== topicNumber?.label;
      },
      createContent(node) {
        const label = node.opt.topicNumber?.label;
        if (!label) return;
        const content = node.createTextNode(label);
        content.node.addClass('smm-topic-number');
        return content;
      },
    });
  }
}
