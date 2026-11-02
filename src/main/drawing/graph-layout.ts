import ELK from 'elkjs/lib/elk.bundled.js';
import type { ElkNode } from 'elkjs/lib/elk-api';
import type { DrawingDrawSpec, DrawingSkeleton } from '../../shared/drawing-spec';
import { DrawingSpecError, layoutDrawingSpec } from './layout';

/** Topology determines layers and orthogonal routes; the model supplies semantics. */
export async function layoutDrawingGraph(spec: DrawingDrawSpec): Promise<DrawingSkeleton[]> {
  if (spec.layout === 'grid') return layoutDrawingSpec(spec);
  // Reuse validation and supported-shape conversion from the legacy grid path.
  const validated = layoutDrawingSpec(spec);
  const nodes = validated.filter(element => element.type !== 'arrow').map(element => {
    const lines = (element.label?.text ?? '').split('\n');
    const longest = Math.max(...lines.map(line => [...line].reduce((n, ch) => n + (ch.charCodeAt(0) < 128 ? 8 : 16), 0)), 0);
    const width = Math.min(320, Math.max(200, longest + 40));
    const wrappedLines = lines.reduce((n, line) => n + Math.max(1, Math.ceil([...line].reduce((w, ch) => w + (ch.charCodeAt(0) < 128 ? 8 : 16), 0) / (width - 40))), 0);
    return { ...element, width: element.type === 'diamond' ? Math.max(240, width * 1.35) : width,
      height: Math.max(element.type === 'diamond' ? 120 : 80, wrappedLines * 24 + 32) };
  });
  const ids = new Map(spec.nodes.map((node, i) => [node.key.trim(), nodes[i]!.id]));
  const graph = await new ELK().layout<ElkNode>({
    id: 'drawing', layoutOptions: {
      'elk.algorithm': 'layered', 'elk.direction': spec.direction ?? 'DOWN',
      'elk.edgeRouting': 'ORTHOGONAL', 'elk.randomSeed': '1',
      'elk.spacing.nodeNode': '80', 'elk.spacing.edgeNode': '28',
      'elk.layered.spacing.nodeNodeBetweenLayers': '110',
      'elk.layered.spacing.edgeNodeBetweenLayers': '30',
      'elk.layered.spacing.edgeEdgeBetweenLayers': '28',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.padding': '[top=40,left=40,bottom=40,right=40]',
    },
    children: nodes.map(node => ({ id: node.id, width: node.width, height: node.height })),
    edges: spec.edges.map((edge, i) => ({ id: `ai-route-${i}`, sources: [ids.get(edge.from.trim())!], targets: [ids.get(edge.to.trim())!],
      labels: edge.label?.trim() ? [{ text: edge.label.trim(), width: Math.max(36, [...edge.label.trim()].length * 16), height: 24 }] : [] })),
  });
  const positions = new Map(graph.children!.map(node => [node.id, node]));
  const result: DrawingSkeleton[] = nodes.map(node => ({ ...node, x: positions.get(node.id)!.x!, y: positions.get(node.id)!.y!,
    label: node.label ? { ...node.label, fontSize: 16 } : undefined, roughness: 0,
    strokeColor: node.type === 'diamond' ? '#c77816' : '#315c75',
    backgroundColor: node.type === 'diamond' ? '#fff4d6' : '#edf6fa', fillStyle: 'solid' }));
  for (const edge of graph.edges ?? []) {
    const sections = edge.sections;
    if (!sections || sections.length !== 1) throw new DrawingSpecError(`无法生成连线 ${edge.id} 的完整路由`);
    const section = sections[0]!;
    const path = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint];
    const origin = path[0]!;
    result.push({ type: 'arrow', id: edge.id, x: origin.x, y: origin.y,
      width: Math.max(...path.map(p => p.x)) - Math.min(...path.map(p => p.x)),
      height: Math.max(...path.map(p => p.y)) - Math.min(...path.map(p => p.y)),
      points: path.map(p => [p.x - origin.x, p.y - origin.y]),
      start: { id: edge.sources[0]! }, end: { id: edge.targets[0]! }, roughness: 0, strokeColor: '#637787',
      groupIds: [`group-${edge.id}`] });
    for (const [i, label] of (edge.labels ?? []).entries()) {
      if (label.x === undefined || label.y === undefined) throw new DrawingSpecError(`连线 ${edge.id} 缺少标签位置`);
      result.push({ type: 'text', id: `${edge.id}-label-${i}`, x: label.x, y: label.y,
        width: label.width!, height: label.height!, text: label.text!, fontSize: 16,
        strokeColor: '#536475', groupIds: [`group-${edge.id}`] });
    }
  }
  return result;
}
