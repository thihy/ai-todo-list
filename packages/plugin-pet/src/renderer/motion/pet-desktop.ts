/** Presenter state supplied by the pet host renderer. */
export type KittenAction = "idle" | "walk" | "sit" | "sleep" | "greet";
export interface PetDesktopState {
  panelOpen: boolean;
  expanded?: boolean;
  placement?: "above" | "below";
  viewport?: { width: number; height: number };
  wandering: boolean;
  action: KittenAction;
  direction: number;
  dragging?: boolean;
  /** Native displacement and walking video use the same speed multiplier. */
  walkingRate?: number;
}

export interface WorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Clamp the whole window, including on monitors with negative desktop coordinates. */
export function clampPetBounds(bounds: WorkArea, area: WorkArea): WorkArea {
  const width = Math.min(bounds.width, area.width);
  const height = Math.min(bounds.height, area.height);
  return {
    x: Math.round(
      Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
    ),
    y: Math.round(
      Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)),
    ),
    width,
    height,
  };
}
