import type { ComponentProps } from "react";
import { GraphCompanion } from "./GraphCompanion";
import graph from "../../shared/puppy-motion-graph";
import poster from "../assets/puppy-graph/keyframes/front.png";

const sources = import.meta.glob<string>("../assets/puppy-graph/runtime/*.webm", {
  eager: true, query: "?url", import: "default",
});
const images = import.meta.glob<string>("../assets/puppy-graph/keyframes/*.png", {
  eager: true, query: "?url", import: "default",
});
const media = { poster, clips: Object.fromEntries(graph.edges.map(edge =>
  [edge.id, sources[`../assets/puppy-graph/${edge.video}`]])) };
const rendererGraph = { ...graph, nodes: graph.nodes.map(node => ({
  ...node, keyframe: images[`../assets/puppy-graph/${node.keyframe}`],
})) };

export function DogCompanion(props: Omit<ComponentProps<typeof GraphCompanion>, "graph" | "media">): JSX.Element {
  return <GraphCompanion {...props} name="小狗" graph={rendererGraph} media={media} />;
}
