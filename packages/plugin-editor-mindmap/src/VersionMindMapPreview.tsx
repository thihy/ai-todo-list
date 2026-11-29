import { useEffect, useRef, useState } from 'react';
import type MindMap from 'simple-mind-map';
import { decodeMindMap, mindMapRainbowLines, mindMapThemeConfig } from './mind-map-node.js';
import { disableEngineAnnotationTextEditors, loadMindMapEngine } from './engine.js';
import { installMindMapLinkInteraction } from './mind-map-link-interaction.js';
import './version-preview.css';

export function VersionMindMapPreview({ content, label }: { content: string | null; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const el = host.current;
    if (!el || content === null) return;
    let active = true;
    let map: MindMap | undefined;
    let observer: ResizeObserver | undefined;
    let cleanupLinks: (() => void) | undefined;
    setError('');
    void loadMindMapEngine(false)
      .then(Engine => {
        if (!active) return;
        const { root, appearance } = decodeMindMap(content);
        let width = 0;
        let height = 0;
        observer = new ResizeObserver(() => {
          const next = el.getBoundingClientRect();
          if (!next.width || !next.height || (next.width === width && next.height === height)) return;
          width = next.width;
          height = next.height;
          try {
            if (map) map.resize();
            else {
              map = new Engine({
                el, data: root, readonly: true, fit: true, disabledClipboard: true,
                associativeLineIsAlwaysAboveNode: false,
                layout: appearance.layout, themeConfig: mindMapThemeConfig(appearance),
                rainbowLinesConfig: mindMapRainbowLines(appearance),
                customInnerElsAppendTo: el, customCheckEnableShortcut: () => false,
              });
              disableEngineAnnotationTextEditors(map);
              cleanupLinks = installMindMapLinkInteraction(map, el);
            }
          } catch {
            observer?.disconnect();
            setError('无法加载此版本的思维导图。');
          }
        });
        observer.observe(el);
      }).catch(() => { if (active) setError('无法加载此版本的思维导图。'); });
    return () => {
      active = false;
      observer?.disconnect();
      cleanupLinks?.();
      map?.destroy();
    };
  }, [content]);

  return <div className="document-version-mind-map" role="region" aria-label={label}>
    {content === null || error ? <p role={error ? 'alert' : undefined}>{error || '无法读取此版本的正文。'}</p>
      : <div ref={host} className="document-version-mind-map__canvas" />}
  </div>;
}
