import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import {
  MotionGraphSession,
  chooseMotionBehavior,
  type MotionEdge,
  type MotionGraph,
  type MotionSemantic,
} from "./motion/pet-motion-graph.js";
import type { PetDesktopState } from "./motion/pet-desktop.js";
import { petAnimation, petDrag } from "./bridge.js";

type Intent = {
  node: string;
  semantic: MotionSemantic;
  key: string;
  dwell?: number;
};
const WIDTH = 260,
  HEIGHT = 240;

/** Graph-driven presenter; activate only with a completely reviewed media registry. */
export function GraphCompanion({
  graph,
  media,
  motion,
  desktop,
  thinking,
  greeting,
  onActivate,
  onHit,
  name = "小猫",
}: {
  graph: MotionGraph;
  media: { poster: string; clips: Record<string, string> };
  motion: boolean;
  desktop: PetDesktopState;
  thinking: boolean;
  greeting: number;
  onActivate: () => void;
  onHit: (hit: boolean) => void;
  name?: string;
}): JSX.Element {
  const poster = media.poster;
  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const image = useRef<HTMLImageElement | undefined>(undefined);
  const pixels = useRef<Uint8ClampedArray | undefined>(undefined);
  const frameCanvas = useRef<HTMLCanvasElement | undefined>(undefined);
  const pointer = useRef<{
    id: number;
    x: number;
    y: number;
    dragging: boolean;
  } | undefined>(undefined);
  const session = useRef<MotionGraphSession | undefined>(undefined);
  if (!session.current) session.current = new MotionGraphSession(graph);
  const current = useRef<MotionEdge | undefined>(undefined);
  const frame = useRef(0),
    version = useRef(0),
    reportAt = useRef(-Infinity);
  const frameKind = useRef<"video" | "animation">("animation");
  const alive = useRef(true),
    enabled = useRef(motion),
    failed = useRef(false);
  const greetingSeen = useRef(greeting),
    requested = useRef("");
  const ambient = useRef<Intent | undefined>(undefined),
    ambientNextAt = useRef(performance.now() + 25000);
  const activities = useRef(new Map<string, number>());
  const finiteWalkDone = useRef<string | undefined>(undefined);
  const start = useRef<(edge: MotionEdge, resume?: boolean) => void>(() => {});
  const [loaded, setLoaded] = useState(false),
    [posterFailed, setPosterFailed] = useState(false);
  const [animationFailed, setAnimationFailed] = useState(false),
    [dragging, setDragging] = useState(false);
  const [action, setAction] = useState(
    graph.edges.find(
      (edge) =>
        edge.mode === "loop" &&
        edge.semantic === "idle" &&
        edge.from === graph.entry,
    )?.id ?? "poster",
  );
  enabled.current = motion;
  const attention =
    graph.states?.find((state) => state.action === "idle")?.goal ?? graph.entry;
  const seated =
    graph.states?.find((state) => state.action === "sit")?.goal ?? graph.entry;

  const syncIntent = () => {
    let intent: Intent;
    if (thinking) intent = { node: seated, semantic: "idle", key: "thinking" };
    else if (greeting > greetingSeen.current)
      intent = {
        node:
          graph.edges.find(
            (edge) => edge.semantic === "greet" && edge.mode === "once",
          )?.to ?? attention,
        semantic: "greet",
        key: "greet-" + greeting,
        dwell: 0,
      };
    else if (desktop.panelOpen)
      intent = { node: attention, semantic: "idle", key: "chat" };
    else if (desktop.action === "walk") {
      const direction = desktop.direction < 0 ? "left" : "right";
      const walkKey = "walk-" + direction;
      const node =
        graph.edges.find(
          (edge) =>
            edge.approved &&
            edge.semantic === "walk" &&
            edge.mode === "loop" &&
            Math.sign(edge.velocityPxPerSecond) === desktop.direction,
        )?.from ??
        graph.edges.find(
          (edge) =>
            edge.approved &&
            edge.semantic === "walk" &&
            edge.mode === "once" &&
            edge.from === edge.to &&
            Math.sign(edge.velocityPxPerSecond) === desktop.direction,
        )?.from ??
        direction;
      intent =
        finiteWalkDone.current === walkKey
          ? { node: attention, semantic: "idle", key: "settled-" + direction }
          : { node, semantic: "walk", key: walkKey };
    } else if (desktop.action === "sleep")
      intent = {
        node:
          graph.states?.find((state) => state.action === "sleep")?.goal ??
          "sleep_front",
        semantic: "sleep",
        key: "sleep",
      };
    else if (desktop.action === "sit")
      intent = {
        node:
          graph.states?.find((state) => state.action === "sit")?.goal ?? seated,
        semantic: "idle",
        key: "sit",
      };
    else
      intent = ambient.current ?? {
        node: attention,
        semantic: "idle",
        key: "idle",
      };
    if (intent.key !== requested.current) {
      requested.current = intent.key;
      session.current!.request(
        intent.node,
        intent.semantic,
        intent.dwell ?? Infinity,
        desktop.panelOpen ||
          thinking ||
          greeting > greetingSeen.current ||
          dragging,
      );
    }
  };
  const report = useCallback((edge: MotionEdge | null, ended = false) => {
    const clip = video.current;
    void petAnimation({
      clip: edge?.id ?? null,
      ...(ended ? { ended: true } : {}),
      ...(edge && clip
        ? {
            time: clip.currentTime,
            duration: Number.isFinite(clip.duration)
              ? clip.duration
              : edge.frames / edge.fps,
            playbackRate: clip.playbackRate,
          }
        : {}),
    }).catch(() => undefined);
  }, []);
  const draw = useCallback((source: CanvasImageSource) => {
    const ctx = canvas.current?.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    const buffer = frameCanvas.current ??= document.createElement('canvas');
    if (buffer.width !== WIDTH || buffer.height !== HEIGHT) { buffer.width = WIDTH; buffer.height = HEIGHT; }
    const bufferContext = buffer.getContext('2d', { willReadFrequently: true });
    if (!bufferContext) return;
    bufferContext.clearRect(0, 0, WIDTH, HEIGHT);
    bufferContext.drawImage(source, 10, 0, 240, 240);
    const data = bufferContext.getImageData(0, 0, WIDTH, HEIGHT).data;
    // A decoder can briefly expose an empty alpha plane while changing WebM clips.
    // Keep the last visible frame rather than replacing the whole pet with transparency.
    let opaque = 0;
    for (let index = 3; index < data.length && opaque < 64; index += 4) if (data[index] > 35) opaque++;
    if (opaque < 64) return;
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    ctx.drawImage(buffer, 0, 0);
    pixels.current = data;
  }, []);
  const cancelFrame = useCallback(() => {
    if (frameKind.current === "video")
      video.current?.cancelVideoFrameCallback(frame.current);
    else cancelAnimationFrame(frame.current);
    frame.current = 0;
  }, []);
  const pause = useCallback(() => {
    version.current++;
    cancelFrame();
    video.current?.pause();
    report(null);
  }, [cancelFrame, report]);
  const fallback = useCallback(() => {
    failed.current = true;
    setAnimationFailed(true);
    pause();
    if (image.current) draw(image.current);
  }, [draw, pause]);
  useEffect(() => {
    if (video.current)
      video.current.playbackRate =
        current.current?.semantic === "walk" && current.current.mode === "loop"
          ? Math.max(0.0625, Math.min(1, desktop.walkingRate ?? 1))
          : 1;
  }, [desktop.walkingRate, action]);

  start.current = (edge, resume = false) => {
    const clip = video.current;
    if (
      !clip ||
      !alive.current ||
      !enabled.current ||
      failed.current ||
      document.hidden
    )
      return;
    if (!edge.approved || !media.clips[edge.id]) {
      fallback();
      return;
    }
    cancelFrame();
    const token = ++version.current;
    report(null);
    current.current = edge;
    setAction(edge.id);
    reportAt.current = -Infinity;
    if (!resume) {
      clip.pause();
      clip.src = media.clips[edge.id];
      clip.playbackRate =
        edge.semantic === "walk" && edge.mode === "loop"
          ? Math.max(0.0625, desktop.walkingRate ?? 1)
          : 1;
      clip.load();
    }
    void clip
      .play()
      .then(() => {
        if (token !== version.current || !alive.current) return;
        let lastTime = -1;
        const render = () => {
          if (
            token !== version.current ||
            !enabled.current ||
            !alive.current ||
            clip.paused ||
            clip.ended
          )
            return;
          if (clip.readyState >= 2 && clip.currentTime !== lastTime) {
            lastTime = clip.currentTime;
            draw(clip);
            if (canvas.current && canvas.current.dataset.clip !== edge.id)
              canvas.current.dataset.clip = edge.id;
            if (
              performance.now() - reportAt.current >=
              (edge.semantic === "walk" ? 200 : 900)
            ) {
              report(edge);
              reportAt.current = performance.now();
            }
          }
          if (typeof clip.requestVideoFrameCallback === "function") {
            frameKind.current = "video";
            frame.current = clip.requestVideoFrameCallback(render);
          } else {
            frameKind.current = "animation";
            frame.current = requestAnimationFrame(render);
          }
        };
        render();
      })
      .catch(() => {
        if (token === version.current && alive.current) fallback();
      });
  };
  useEffect(() => {
    alive.current = true;
    const img = new Image();
    img.onload = () => {
      image.current = img;
      draw(img);
      setLoaded(true);
    };
    img.onerror = () => setPosterFailed(true);
    img.src = poster;
    return () => {
      alive.current = false;
      img.onload = img.onerror = null;
      pause();
      void petDrag(false).catch(() => undefined);
    };
  }, [draw, pause, poster]);
  useEffect(() => {
    if (!loaded) return;
    if (!motion) {
      pause();
      session.current = new MotionGraphSession(graph);
      requested.current = "";
      if (image.current) draw(image.current);
      return;
    }
    syncIntent();
    const next = session.current!.next(performance.now());
    if (next) start.current(next);
    else fallback();
    const visibility = () => {
      if (document.hidden) pause();
      else if (current.current) start.current(current.current, true);
    };
    document.addEventListener("visibilitychange", visibility);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      pause();
    };
  }, [loaded, motion, draw, pause, graph]);
  useEffect(() => {
    if (desktop.dragging === false && pointer.current?.dragging) {
      pointer.current = undefined;
      setDragging(false);
    }
  }, [desktop.dragging]);
  useEffect(() => {
    if (desktop.panelOpen || desktop.action !== "idle" || thinking || dragging)
      ambient.current = undefined;
    if (desktop.action !== "walk") finiteWalkDone.current = undefined;
    syncIntent();
  }, [
    desktop.panelOpen,
    desktop.action,
    desktop.direction,
    thinking,
    greeting,
    dragging,
  ]);

  const finish = () => {
    const completed = current.current;
    if (!completed) return;
    if (video.current?.readyState && video.current.readyState >= 2)
      draw(video.current);
    if (completed.semantic === "greet") greetingSeen.current = greeting;
    if (
      completed.semantic === "walk" &&
      completed.mode === "once" &&
      completed.from === completed.to
    ) {
      finiteWalkDone.current =
        "walk-" + (completed.velocityPxPerSecond < 0 ? "left" : "right");
      report(completed, true);
    }
    if (
      !ambient.current &&
      completed.semantic === "idle" &&
      completed.from === attention &&
      completed.to === attention &&
      !desktop.panelOpen &&
      desktop.action === "idle" &&
      !thinking &&
      !dragging &&
      performance.now() >= ambientNextAt.current
    ) {
      const behavior = chooseMotionBehavior(
        graph,
        performance.now(),
        activities.current,
      );
      if (behavior) {
        ambient.current = {
          node: behavior.goal,
          semantic: behavior.semantic,
          key: behavior.id,
          dwell: behavior.dwellMs,
        };
        activities.current.set(behavior.id, performance.now());
      }
      ambientNextAt.current = performance.now() + 60000 + Math.random() * 60000;
    }
    syncIntent();
    let next = session.current!.next(performance.now());
    if (!next && ambient.current) {
      ambient.current = undefined;
      requested.current = "";
      syncIntent();
      next = session.current!.next(performance.now());
    }
    if (next) start.current(next);
    else fallback();
  };
  const hit = (e: React.PointerEvent) => {
    const el = canvas.current;
    if (!el || !loaded) return false;
    const b = el.getBoundingClientRect();
    const x = Math.floor(((e.clientX - b.left) * WIDTH) / b.width),
      y = Math.floor(((e.clientY - b.top) * HEIGHT) / b.height);
    return (
      x >= 0 &&
      x < WIDTH &&
      y >= 0 &&
      y < HEIGHT &&
      (pixels.current?.[(y * WIDTH + x) * 4 + 3] ?? 0) > 35
    );
  };
  const release = (e: React.PointerEvent, cancelled = false) => {
    const p = pointer.current;
    if (!p || p.id !== e.pointerId) return;
    pointer.current = undefined;
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    setDragging(false);
    void petDrag(false).catch(() => undefined);
    if (!p.dragging && !cancelled) onActivate();
    onHit(hit(e));
  };
  return (
    <div
      className="kitten-stage companion-stage"
      data-action={action}
      data-media="semantic-keyframe-graph-v1"
    >
      <canvas
        ref={canvas}
        width={WIDTH}
        height={HEIGHT}
        aria-hidden="true"
        onPointerMove={(e) => {
          const p = pointer.current;
          if (
            p &&
            !p.dragging &&
            Math.hypot(e.clientX - p.x, e.clientY - p.y) > 5
          ) {
            p.dragging = true;
            setDragging(true);
            void petDrag(true).catch(() => {
              pointer.current = undefined;
              setDragging(false);
            });
          }
          onHit(!!p || hit(e));
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || !hit(e)) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          pointer.current = {
            id: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            dragging: false,
          };
          onHit(true);
        }}
        onPointerUp={(e) => release(e)}
        onPointerCancel={(e) => release(e, true)}
        onLostPointerCapture={(e) => release(e, true)}
        onPointerLeave={() => {
          if (!pointer.current) onHit(false);
        }}
      />
      <video
        ref={video}
        muted
        playsInline
        preload="auto"
        hidden
        onEnded={finish}
        onError={fallback}
      />
      {!loaded && !posterFailed && (
        <span className="kitten-loading">{name}正在醒来…</span>
      )}
      {posterFailed && (
        <button
          className="companion-fallback"
          onPointerEnter={() => onHit(true)}
          onClick={onActivate}
        >
          {name === "小狗" ? "🐶" : "🐱"} 打开 AI Pet
        </button>
      )}
      {animationFailed && (
        <span className="sr-only" role="status">
          动画暂时不可用，{name}以静态画面陪伴。
        </span>
      )}
      <button
        className="kitten-keyboard"
        onClick={onActivate}
        onFocus={() => onHit(true)}
        aria-label="打开或收起 AI Pet 对话"
        title={`点击聊天 · 按住${name}拖动`}
      >
        与{name}聊天
      </button>
    </div>
  );
}
