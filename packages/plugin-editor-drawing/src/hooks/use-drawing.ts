import { useEffect, useState } from 'react';
import { assertDrawingScene, type DrawingScene } from '@ai-todo/contracts';
import { useDataVersion } from '@ai-todo/app-ui';

export function useDrawing(id: string | null): {
  scene: DrawingScene | null;
  error: string | null;
} {
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{ id: string; scene: DrawingScene | null } | null>(null);

  const dataVersion = useDataVersion(['drawings']);
  useEffect(() => {
    if (!id) return;
    let alive = true;
    window.todoList.drawing.read(id).then((result) => {
      if (!alive) return;
      const scene = result.ok ? result.data : null;
      try {
        if (!result.ok) throw new Error(result.message ?? '读取绘图失败');
        if (scene) assertDrawingScene(scene);
        setError(null);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        setLoaded({ id, scene: null });
        return;
      }
      setLoaded({ id, scene: scene ?? null });
    });
    return () => { alive = false; };
  }, [id, dataVersion]);
  return { scene: loaded?.id === id ? loaded.scene : null, error };
}
