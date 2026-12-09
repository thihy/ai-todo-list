declare module 'simple-mind-map' {
  export interface MindMapNode {
    data: { text: string; uid?: string; expand?: boolean; isActive?: boolean }
      & import('./mind-map-node').MindMapNodeStyle
      & import('./mind-map-topics').MindMapTopicDetails
      & import('./mind-map-elements').MindMapNodeElements
      & import('@ai-todo/contracts').MindMapFloatingPosition;
    children: MindMapNode[];
  }

  export interface MindMapCanvasNode {
    getData(): MindMapNode['data'];
    style: { getStyle(prop: keyof import('./mind-map-node').MindMapNodeStyle): unknown };
    parent: MindMapCanvasNode | null;
    isRoot?: boolean;
    left: number;
    top: number;
    width: number;
    children: MindMapCanvasNode[];
    isGeneralization?: boolean;
    nodeData: MindMapNode;
  }

  interface RainbowLinesConfig {
    open: boolean;
    colorsList?: string[];
  }

  export default class MindMap {
    constructor(options: {
      el: HTMLElement;
      data: MindMapNode;
      readonly?: boolean;
      fit?: boolean;
      layout?: string;
      themeConfig?: Record<string, unknown>;
      rainbowLinesConfig?: RainbowLinesConfig;
      defaultGeneralizationText?: string;
      defaultOuterFrameText?: string;
      defaultAssociativeLineText?: string;
      associativeLineIsAlwaysAboveNode?: boolean;
      enableFloatingTopicDrag?: boolean;
      useLeftKeySelectionRightKeyDrag?: boolean;
      notShowExpandBtn?: boolean;
      disabledClipboard: boolean;
      customInnerElsAppendTo: HTMLElement;
      customCheckEnableShortcut: () => boolean;
    });
    static usePlugin(plugin: unknown): void;
    getData(): MindMapNode;
    setData(data: MindMapNode): void;
    updateData(data: MindMapNode): void;
    getLayout(): string;
    setLayout(layout: string, notRender?: boolean): void;
    setThemeConfig(config: Record<string, unknown>, notRender?: boolean): void;
    updateConfig(config: { rainbowLinesConfig: RainbowLinesConfig }): void;
    render(callback?: () => void, source?: 'changeLayout' | 'changeTheme'): void;
    getSvgData(options: { paddingX: number; paddingY: number }): {
      svg: { node: SVGSVGElement };
      rect: { width: number; height: number };
    };
    execCommand(command: string, ...args: unknown[]): void;
    on(event: 'data_change', listener: () => void): void;
    on(event: 'node_active', listener: (node: MindMapCanvasNode | null, active: MindMapCanvasNode[]) => void): void;
    on(event: 'node_tree_render_end', listener: () => void): void;
    on(event: 'node_click', listener: (node: MindMapCanvasNode) => void): void;
    on(event: 'node_note_click', listener: (node: MindMapCanvasNode, event: MouseEvent) => void): void;
    on(event: 'draw_click', listener: () => void): void;
    on(event: 'outer_frame_active', listener: (outline: unknown, parent: MindMapCanvasNode, range: [number, number]) => void): void;
    on(event: 'associative_line_click', listener: (line: unknown, hitbox: unknown, source: MindMapCanvasNode, target: MindMapCanvasNode) => void): void;
    associativeLine: { showEditTextBox(): void; clearActiveLine(): void };
    outerFrame: { showEditTextBox(): void };
    resize(): void;
    destroy(): void;
    renderer: {
      root: MindMapCanvasNode | null;
      activeNodeList: MindMapCanvasNode[];
      findNodeByUid(uid: string): MindMapCanvasNode | null;
      expandToNodeUid(uid: string, callback: () => void): void;
      textEdit: { hideEditTextBox(): void };
    };
    keyCommand: {
      addShortcut(key: string, fn: () => void): void;
      removeShortcut(key: string, fn?: () => void): void;
    };
    view: {
      fit(): void;
      enlarge(): void;
      narrow(): void;
      getTransformData(): { state: { x: number; y: number } };
      translateXTo(x: number): void;
      translateYTo(y: number): void;
    };
  }
}

declare module 'simple-mind-map/src/plugins/RainbowLines.js' {
  const RainbowLines: unknown;
  export default RainbowLines;
}

declare module 'simple-mind-map/src/plugins/Drag.js' {
  const Drag: unknown;
  export default Drag;
}

declare module 'simple-mind-map/src/plugins/Select.js' {
  const Select: unknown;
  export default Select;
}

declare module 'simple-mind-map/src/plugins/AssociativeLine.js' {
  const AssociativeLine: unknown;
  export default AssociativeLine;
}

declare module 'simple-mind-map/src/plugins/OuterFrame.js' {
  const OuterFrame: unknown;
  export default OuterFrame;
}
