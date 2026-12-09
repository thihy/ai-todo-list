import type MindMap from 'simple-mind-map';
import { MindMapNumberingPlugin } from './numbering.js';

export async function loadMindMapEngine(editable: boolean) {
  const [{ default: Engine }, { default: RainbowLines }, { default: AssociativeLine }, { default: OuterFrame }] =
    await Promise.all([
      import('simple-mind-map'),
      import('simple-mind-map/src/plugins/RainbowLines.js'),
      import('simple-mind-map/src/plugins/AssociativeLine.js'),
      import('simple-mind-map/src/plugins/OuterFrame.js'),
    ]);
  if (editable) {
    const [{ default: Drag }, { default: Select }] = await Promise.all([
      import('simple-mind-map/src/plugins/Drag.js'),
      import('simple-mind-map/src/plugins/Select.js'),
    ]);
    Engine.usePlugin(Drag);
    Engine.usePlugin(Select);
  }
  Engine.usePlugin(RainbowLines);
  Engine.usePlugin(AssociativeLine);
  Engine.usePlugin(OuterFrame);
  Engine.usePlugin(MindMapNumberingPlugin);
  return Engine;
}

export function disableEngineAnnotationTextEditors(map: MindMap) {
  // The plugin editors treat existing labels as markup. The app uses a
  // plain-text input for both annotation types.
  map.associativeLine.showEditTextBox = () => {};
  map.outerFrame.showEditTextBox = () => {};
}
