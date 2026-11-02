import type { ComponentProps } from "react";
import { GraphCompanion } from "./GraphCompanion";
import { DogCompanion } from "./DogCompanion";
import graph from "../../shared/companion-motion-graph";
import poster from "../assets/companion-graph/poster.png";

const sources = import.meta.glob<string>("../assets/companion-graph/*.webm", {
  eager: true,
  query: "?url",
  import: "default",
});
const images = import.meta.glob<string>(
  "../assets/companion-graph/keyframes-rgba/*.png",
  { eager: true, query: "?url", import: "default" },
);
export const companionMedia = {
  poster,
  clips: Object.fromEntries(
    graph.edges.map((edge) => [
      edge.id,
      sources[`../assets/companion-graph/${edge.id}.webm`],
    ]),
  ),
  keyframes: Object.fromEntries(
    graph.nodes.map((node) => [
      node.id,
      images[`../assets/companion-graph/${node.keyframe}`],
    ]),
  ),
};
const rendererGraph = {
  ...graph,
  nodes: graph.nodes.map((node) => ({
    ...node,
    keyframe: companionMedia.keyframes[node.id],
  })),
};
export function Companion(
  props: Omit<ComponentProps<typeof GraphCompanion>, "graph" | "media">,
): JSX.Element {
  if (new URLSearchParams(location.search).get("character") === "dog")
    return <DogCompanion {...props} />;
  return (
    <GraphCompanion {...props} graph={rendererGraph} media={companionMedia} />
  );
}
