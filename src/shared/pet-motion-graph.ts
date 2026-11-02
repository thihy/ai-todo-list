/** Semantic animation graph. A node is an exact reviewed keyframe, not a vague pose. */
/** Idle/sleep/walk/turn/transition are structural; other labels are one-shot activities. */
export type MotionSemantic = string;
const isActivitySemantic = (semantic: string) =>
  !["idle", "sleep", "walk", "turn", "transition"].includes(semantic);
export interface MotionNode {
  id: string;
  keyframe: string;
  keyframeSha256: string;
  generationKeyframe?: { file: string; sha256: string };
  support: "standing" | "seated" | "lying" | "airborne";
  facing: "front" | "left" | "right";
  /** Mid-step poses may connect clips but must never become idle dwell states. */
  transient?: boolean;
}
export interface MotionEdge {
  id: string;
  from: string;
  to: string;
  video: string;
  videoSha256?: string;
  prompt?: string;
  frames: number;
  fps: number;
  semantic: MotionSemantic;
  mode: "once" | "loop";
  /** Real desktop displacement is synchronized with video playback rate. */
  velocityPxPerSecond: number;
  speedCurve?: readonly { frame: number; factor: number }[];
  interrupt: "immediate" | "boundary";
  weight: number;
  approved: boolean;
}
export interface MotionGraph {
  version: 1;
  expectedEdges?: number;
  entry: string;
  nodes: MotionNode[];
  edges: MotionEdge[];
  behaviors?: MotionBehavior[];
  states?: MotionStatePolicy[];
}
export interface MotionStatePolicy {
  action: "idle" | "walk" | "sit" | "sleep";
  goal?: string | null;
  semantic: MotionSemantic;
  minDwellMs: number;
  maxDwellMs: number;
  minQuietMs: number;
  cooldownMs: number;
  weight: number;
}

export function chooseMotionState(
  graph: MotionGraph,
  current: string,
  now: number,
  quietForMs: number,
  lastPicked: ReadonlyMap<string, number>,
  random = Math.random,
): MotionStatePolicy | undefined {
  const eligible = (graph.states ?? []).filter(
    (state) =>
      (state.action !== current || state.action === "idle") &&
      quietForMs >= state.minQuietMs &&
      now - (lastPicked.get(state.action) ?? -Infinity) >= state.cooldownMs,
  );
  if (!eligible.length)
    return graph.states?.find((state) => state.action === "idle");
  let pick =
    Math.max(0, Math.min(0.999999, random())) *
    eligible.reduce((sum, state) => sum + state.weight, 0);
  return (
    eligible.find((state) => (pick -= state.weight) < 0) ??
    eligible[eligible.length - 1]
  );
}
export interface MotionBehavior {
  id: string;
  label: string;
  goal: string;
  semantic: MotionSemantic;
  context: "idle";
  dwellMs: number;
  cooldownMs: number;
  weight: number;
}

export function chooseMotionBehavior(
  graph: MotionGraph,
  now: number,
  lastPlayed: ReadonlyMap<string, number>,
  random = Math.random,
): MotionBehavior | undefined {
  const eligible = (graph.behaviors ?? []).filter(
    (behavior) =>
      now - (lastPlayed.get(behavior.id) ?? -Infinity) >= behavior.cooldownMs,
  );
  if (!eligible.length) return undefined;
  const oldest = Math.min(
    ...eligible.map((behavior) => lastPlayed.get(behavior.id) ?? -Infinity),
  );
  const candidates = eligible.filter(
    (behavior) => (lastPlayed.get(behavior.id) ?? -Infinity) === oldest,
  );
  let weight =
    Math.max(0, Math.min(0.999999, random())) *
    candidates.reduce((sum, item) => sum + item.weight, 0);
  return (
    candidates.find((item) => (weight -= item.weight) < 0) ??
    candidates[candidates.length - 1]
  );
}

export function validateMotionGraph(graph: MotionGraph): string[] {
  const errors: string[] = [];
  const nodes = new Set(graph.nodes.map((node) => node.id));
  const edges = new Set<string>();
  if (nodes.size !== graph.nodes.length) errors.push("Duplicate node id");
  if (!nodes.has(graph.entry)) errors.push("Missing entry node");
  for (const node of graph.nodes) {
    if (!/^[a-f0-9]{64}$/.test(node.keyframeSha256))
      errors.push(`${node.id}: invalid keyframe hash`);
  }
  for (const edge of graph.edges) {
    if (edges.has(edge.id)) errors.push(`${edge.id}: duplicate edge id`);
    edges.add(edge.id);
    if (!nodes.has(edge.from) || !nodes.has(edge.to))
      errors.push(`${edge.id}: missing endpoint`);
    if (!(
      edge.frames > 1 &&
      Number.isInteger(edge.frames) &&
      edge.fps > 0 &&
      edge.weight > 0
    ))
      errors.push(`${edge.id}: invalid timing or weight`);
    if (edge.mode === "loop" && edge.from !== edge.to)
      errors.push(`${edge.id}: loop must return to its node`);
    if (
      edge.mode === "loop" &&
      graph.nodes.find((node) => node.id === edge.from)?.transient &&
      edge.semantic !== "walk"
    )
      errors.push(`${edge.id}: cannot dwell on a transient support pose`);
    if (edge.semantic !== "walk" && edge.velocityPxPerSecond !== 0)
      errors.push(`${edge.id}: non-walk displacement`);
    if (!Number.isFinite(edge.velocityPxPerSecond))
      errors.push(`${edge.id}: invalid velocity`);
    if (
      edge.speedCurve?.some(
        (point, index, curve) =>
          point.frame < 0 ||
          point.frame >= edge.frames ||
          point.factor < 0 ||
          point.factor > 1 ||
          !Number.isFinite(point.factor) ||
          (index > 0 && point.frame <= curve[index - 1].frame),
      )
    )
      errors.push(`${edge.id}: invalid root motion curve`);
  }
  const behaviors = new Set<string>();
  for (const behavior of graph.behaviors ?? []) {
    if (
      behaviors.has(behavior.id) ||
      !nodes.has(behavior.goal) ||
      behavior.dwellMs < 0 ||
      behavior.cooldownMs < 0 ||
      !(behavior.weight > 0)
    )
      errors.push(`${behavior.id}: invalid behavior policy`);
    behaviors.add(behavior.id);
  }
  const states = new Set<string>();
  for (const state of graph.states ?? []) {
    if (
      states.has(state.action) ||
      (state.action !== "walk" && (!state.goal || !nodes.has(state.goal))) ||
      state.minDwellMs < 0 ||
      state.maxDwellMs < state.minDwellMs ||
      state.minQuietMs < 0 ||
      state.cooldownMs < 0 ||
      !(state.weight > 0)
    )
      errors.push(`${state.action}: invalid state policy`);
    states.add(state.action);
  }
  return errors;
}

export function edgeSpeedAt(
  edge: Pick<
    MotionEdge,
    "frames" | "fps" | "velocityPxPerSecond" | "speedCurve"
  >,
  time: number,
): number {
  const curve = edge.speedCurve;
  if (!curve?.length) return edge.velocityPxPerSecond;
  const frame = Math.max(0, Math.min(edge.frames - 1, time * edge.fps));
  let previous = curve[0];
  if (frame <= previous.frame)
    return edge.velocityPxPerSecond * previous.factor;
  for (const next of curve.slice(1)) {
    if (frame <= next.frame) {
      const mix = (frame - previous.frame) / (next.frame - previous.frame);
      return (
        edge.velocityPxPerSecond *
        (previous.factor + mix * (next.factor - previous.factor))
      );
    }
    previous = next;
  }
  return edge.velocityPxPerSecond * previous.factor;
}

/** Find all valid first edges toward a goal, preserving alternative routes. */
export function motionChoices(
  graph: MotionGraph,
  from: string,
  destination: string,
): MotionEdge[] {
  const usable = graph.edges.filter(
    (edge) =>
      edge.approved &&
      !(isActivitySemantic(edge.semantic) && edge.mode === "once"),
  );
  if (from === destination)
    return usable.filter((edge) => edge.from === from && edge.to === from);
  const reaches = (start: string): boolean => {
    const seen = new Set([from]);
    const queue = [start];
    while (queue.length) {
      const node = queue.shift()!;
      if (node === destination) return true;
      if (seen.has(node)) continue;
      seen.add(node);
      queue.push(
        ...usable
          .filter((edge) => edge.from === node && edge.from !== edge.to)
          .map((edge) => edge.to),
      );
    }
    return false;
  };
  return usable.filter(
    (edge) => edge.from === from && edge.to !== from && reaches(edge.to),
  );
}

/** Prefer unseen edges, then the least recently used; preserve weighted variation. */
export function chooseMotionEdge(
  choices: MotionEdge[],
  history: readonly string[],
  random = Math.random,
): MotionEdge | undefined {
  if (!choices.length) return undefined;
  const recency = (edge: MotionEdge) => history.lastIndexOf(edge.id);
  const oldest = Math.min(...choices.map(recency));
  const pool = choices.filter((edge) => recency(edge) === oldest);
  const total = pool.reduce((sum, edge) => sum + edge.weight, 0);
  let pick = Math.max(0, Math.min(0.999999, random())) * total;
  return (
    pool.find((edge) => (pick -= edge.weight) < 0) ?? pool[pool.length - 1]
  );
}

/** Loops need variation without turning two variants into a mechanical ABAB rhythm. */
export function chooseLoopEdge(
  choices: MotionEdge[],
  history: readonly string[],
  random = Math.random,
): MotionEdge | undefined {
  const unseen = choices.filter((edge) => !history.includes(edge.id));
  if (unseen.length) return chooseMotionEdge(unseen, history, random);
  const previous = history[history.length - 1];
  const weighted = choices.map((edge) => ({
    edge,
    weight: edge.weight * (edge.id === previous ? 0.25 : 1),
  }));
  let pick =
    Math.max(0, Math.min(0.999999, random())) *
    weighted.reduce((sum, item) => sum + item.weight, 0);
  return (
    weighted.find((item) => (pick -= item.weight) < 0)?.edge ??
    choices[choices.length - 1]
  );
}

/** Sleep is a semantic dwell, independent of the duration of its loop asset. */
export function semanticDwellMs(
  semantic: MotionSemantic,
  random = Math.random,
): number {
  const r = Math.max(0, Math.min(1, random()));
  if (semantic === "sleep") return 90000 + r * 210000;
  if (semantic === "idle") return 12000 + r * 28000;
  if (semantic === "walk") return 4000 + r * 5000;
  return 0;
}

/** Braking distance controls both native speed and renderer playback rate. */
export function boundedWalkingSpeed(
  distanceToBoundary: number,
  desiredSpeed: number,
  currentSpeed: number,
  dt: number,
  acceleration = 65,
): number {
  const distance = Math.max(0, distanceToBoundary - 2);
  const safeSpeed = Math.min(
    Math.abs(desiredSpeed),
    Math.sqrt(2 * acceleration * distance),
  );
  const target = Math.sign(desiredSpeed) * safeSpeed;
  const delta = acceleration * Math.max(0, Math.min(0.1, dt));
  return Math.max(currentSpeed - delta, Math.min(currentSpeed + delta, target));
}

/** Plan one simple route; alternative routes stay available without accidental cycles. */
export function planMotionRoute(
  graph: MotionGraph,
  from: string,
  destination: string,
  history: readonly string[],
  random = Math.random,
  direct = false,
): MotionEdge[] {
  const path: MotionEdge[] = [];
  const visited = new Set<string>();
  let node = from;
  while (node !== destination) {
    visited.add(node);
    const remaining = {
      ...graph,
      edges: graph.edges.filter((edge) => !visited.has(edge.to)),
    };
    let options = motionChoices(remaining, node, destination);
    if (direct) {
      const costs = new Map<string, number>([[destination, 0]]);
      for (let iteration = 0; iteration < graph.nodes.length; iteration++) {
        for (const edge of remaining.edges) {
          if (
            !edge.approved ||
            edge.from === edge.to ||
            isActivitySemantic(edge.semantic) ||
            !costs.has(edge.to)
          )
            continue;
          const cost = edge.frames / edge.fps + costs.get(edge.to)!;
          if (cost < (costs.get(edge.from) ?? Infinity))
            costs.set(edge.from, cost);
        }
      }
      const cost = (edge: MotionEdge) =>
        edge.frames / edge.fps + (costs.get(edge.to) ?? Infinity);
      const shortest = Math.min(...options.map(cost));
      options = options.filter((edge) => cost(edge) <= shortest + 0.01);
    }
    const next = chooseMotionEdge(options, history, random);
    if (!next) return [];
    path.push(next);
    node = next.to;
  }
  return path;
}

/** A semantic dwell repeats a reviewed self-loop, never a one-shot gesture. */
export class MotionGraphSession {
  node: string;
  current: MotionEdge | undefined;
  readonly history: string[] = [];
  readonly playCounts = new Map<string, number>();
  private route: MotionEdge[] = [];
  private semantic: MotionSemantic = "idle";
  private destination: string;
  private dwellUntil = Infinity;
  private dwellDuration = 0;
  private oneShotPlanned = false;
  private finiteWalkPlayed = false;
  private directRoutes = false;

  constructor(
    readonly graph: MotionGraph,
    private random = Math.random,
  ) {
    const errors = validateMotionGraph(graph);
    if (errors.length) throw new Error(errors.join("; "));
    this.node = graph.entry;
    this.destination = graph.entry;
  }

  /** Pointer pickup is an external physical event, not an ordinary graph shortcut. */
  pickup(nodeId: string): void {
    const node = this.graph.nodes.find((item) => item.id === nodeId);
    if (!node || node.support !== "airborne")
      throw new Error("Pickup requires an airborne keyframe");
    this.node = nodeId;
    this.current = undefined;
    this.request(nodeId, "idle", Infinity);
  }

  /** Boundary requests do not replace a clip already in flight. */
  request(
    destination: string,
    semantic: MotionSemantic,
    dwellMs = semanticDwellMs(semantic, this.random),
    direct = false,
  ): void {
    if (!this.graph.nodes.some((node) => node.id === destination))
      throw new Error("Unknown target keyframe");
    if (
      dwellMs > 0 &&
      this.graph.nodes.find((node) => node.id === destination)?.transient &&
      semantic !== "walk"
    )
      throw new Error("Cannot dwell on a mid-step keyframe");
    this.destination = destination;
    this.semantic = semantic;
    this.dwellDuration = Math.max(0, dwellMs);
    this.dwellUntil = Infinity;
    this.route = [];
    this.oneShotPlanned = false;
    this.finiteWalkPlayed = false;
    this.directRoutes = direct;
  }

  /** Call only at a decoded clip boundary; completion of once edges happens once. */
  next(now: number): MotionEdge | undefined {
    if (this.current) {
      this.node = this.current.to;
      this.playCounts.set(
        this.current.id,
        (this.playCounts.get(this.current.id) ?? 0) + 1,
      );
      // Long sleep loops must not erase the recency of other paths.
      if (this.history[this.history.length - 1] !== this.current.id)
        this.history.push(this.current.id);
      if (this.history.length > 64) this.history.shift();
      this.current = undefined;
    }
    if (isActivitySemantic(this.semantic)) {
      if (!this.oneShotPlanned) {
        const candidates = this.graph.edges.filter(
          (edge) =>
            edge.approved &&
            edge.semantic === this.semantic &&
            edge.mode === "once" &&
            edge.to === this.destination &&
            (edge.from === this.node ||
              planMotionRoute(
                this.graph,
                this.node,
                edge.from,
                this.history,
                this.random,
                this.directRoutes,
              ).length > 0),
        );
        const action = chooseMotionEdge(candidates, this.history, this.random);
        if (!action) return undefined;
        this.route = [
          ...planMotionRoute(
            this.graph,
            this.node,
            action.from,
            this.history,
            this.random,
            this.directRoutes,
          ),
          action,
        ];
        this.oneShotPlanned = true;
      }
      this.current = this.route.shift();
      return this.current;
    }
    if (this.node !== this.destination) {
      if (!this.route.length)
        this.route = planMotionRoute(
          this.graph,
          this.node,
          this.destination,
          this.history,
          this.random,
          this.directRoutes,
        );
      this.current = this.route.shift();
      return this.current;
    }
    if (this.dwellUntil === Infinity)
      this.dwellUntil = now + this.dwellDuration;
    if (now >= this.dwellUntil) return undefined;
    const loops = this.graph.edges.filter(
      (edge) =>
        edge.approved &&
        edge.from === this.node &&
        edge.to === this.node &&
        edge.mode === "loop" &&
        edge.semantic === this.semantic,
    );
    if (!loops.length && this.semantic === "walk" && !this.finiteWalkPlayed) {
      const travel = this.graph.edges.filter(
        (edge) =>
          edge.approved &&
          edge.semantic === "walk" &&
          edge.mode === "once" &&
          edge.from === this.node &&
          edge.to === this.node,
      );
      this.current = chooseMotionEdge(travel, this.history, this.random);
      this.finiteWalkPlayed = !!this.current;
      return this.current;
    }
    this.current = chooseLoopEdge(loops, this.history, this.random);
    return this.current;
  }
}
