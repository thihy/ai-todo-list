import { useEffect, useState } from 'react';
import type MindMap from 'simple-mind-map';

const width = 160;
const height = 100;

function measure(host: HTMLElement) {
  const canvas = host.getBoundingClientRect();
  const nodes = Array.from(host.querySelectorAll<SVGGElement>('.smm-node'))
    .map(node => node.getBoundingClientRect())
    .filter(rect => rect.width > 0 && rect.height > 0);
  if (!nodes.length || !canvas.width || !canvas.height) return;
  const bounds = nodes.reduce((box, node) => ({
    left: Math.min(box.left, node.left), right: Math.max(box.right, node.right),
    top: Math.min(box.top, node.top), bottom: Math.max(box.bottom, node.bottom),
  }), { left: canvas.left, right: canvas.right, top: canvas.top, bottom: canvas.bottom });
  const scale = Math.min((width - 8) / (bounds.right - bounds.left), (height - 8) / (bounds.bottom - bounds.top));
  const offsetX = (width - (bounds.right - bounds.left) * scale) / 2 - bounds.left * scale;
  const offsetY = (height - (bounds.bottom - bounds.top) * scale) / 2 - bounds.top * scale;
  const project = (rect: DOMRect) => ({
    x: rect.left * scale + offsetX, y: rect.top * scale + offsetY,
    width: rect.width * scale, height: rect.height * scale,
  });
  return { nodes: nodes.map(project), viewport: project(canvas), scale };
}

export function MindMapNavigator({ host, map }: { host: HTMLElement; map: MindMap }) {
  const [overview, setOverview] = useState(() => measure(host));
  useEffect(() => {
    let frame = 0;
    const refresh = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setOverview(measure(host));
      });
    };
    const changes = new MutationObserver(refresh);
    changes.observe(host, { attributes: true, childList: true, subtree: true, characterData: true });
    const resize = new ResizeObserver(refresh);
    resize.observe(host);
    refresh();
    return () => {
      changes.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [host]);

  function pan(x: number, y: number) {
    const { state } = map.view.getTransformData();
    map.view.translateXTo(state.x - x);
    map.view.translateYTo(state.y - y);
  }

  if (!overview) return null;
  const { viewport, nodes, scale } = overview;
  return <svg className="mind-map-navigator" role="group" tabIndex={0} aria-label="导图导航，方向键平移画布"
    viewBox={`0 0 ${width} ${height}`} width={width} height={height}
    onClick={event => {
      const box = event.currentTarget.getBoundingClientRect();
      const x = (event.clientX - box.left) * width / box.width;
      const y = (event.clientY - box.top) * height / box.height;
      pan((x - viewport.x - viewport.width / 2) / scale, (y - viewport.y - viewport.height / 2) / scale);
    }}
    onKeyDown={event => {
      const directions: Record<string, [number, number]> = {
        ArrowLeft: [-80, 0], ArrowRight: [80, 0], ArrowUp: [0, -80], ArrowDown: [0, 80],
      };
      const direction = directions[event.key];
      if (!direction) return;
      event.preventDefault();
      event.stopPropagation();
      pan(...direction);
    }}>
    {nodes.map((node, index) => <rect key={index} {...node} rx={1} className="mind-map-navigator__node" />)}
    <rect {...viewport} className="mind-map-navigator__viewport" />
  </svg>;
}
