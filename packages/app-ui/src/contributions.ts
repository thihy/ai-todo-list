import type {
  ComposedRendererContributions,
  RendererContributionError,
  RendererContributionKind,
  RendererContributionManifest,
  RendererAssistantCapabilityContribution,
  RendererEditorEntryContribution,
  RendererNavigationContribution,
  RendererPaneContribution,
  RendererPushEventContribution,
  RendererSettingsSectionContribution,
  RendererToolPresentationContribution,
} from '@ai-todo/contracts';

const PLUGIN_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const CONTRIBUTION_ID = /^[a-z][a-z0-9]*(?:[-._][a-z0-9]+)*$/;
const LAZY_LOAD_KEY = /^[a-z][a-z0-9]*(?:[-./][a-z0-9]+)*$/;

interface ContributionSet<T> {
  readonly kind: RendererContributionKind;
  tryAdd(pluginId: string, items: readonly T[]): boolean;
  remove(ids: readonly string[]): void;
  values(): readonly T[];
}

class RendererContributionSet<T extends { readonly id: string }>
implements ContributionSet<T> {
  private readonly active = new Map<string, T>();

  constructor(
    readonly kind: RendererContributionKind,
    private readonly owners: Map<string, RendererContributionKind>,
    private readonly failed: RendererContributionError[],
    private readonly validate: (item: T) => string | null,
  ) {}

  tryAdd(pluginId: string, items: readonly T[]): boolean {
    const batchIds = new Set<string>();
    for (const item of items) {
      if (typeof item.id !== 'string' || !CONTRIBUTION_ID.test(item.id)) {
        this.failed.push({
          pluginId,
          kind: this.kind,
          code: 'invalid_contribution',
          contributionId: String(item.id),
          message: `Contribution id "${String(item.id)}" is not stable.`,
        });
        return false;
      }
      const owner = this.owners.get(item.id);
      if (owner || batchIds.has(item.id)) {
        this.failed.push({
          pluginId,
          kind: this.kind,
          code: 'duplicate_id',
          contributionId: item.id,
          message: owner && owner !== this.kind
            ? `Contribution id "${item.id}" is already active in ${owner}.`
            : `Contribution id "${item.id}" is already active.`,
        });
        return false;
      }
      const validationError = this.validate(item);
      if (validationError) {
        this.failed.push({
          pluginId,
          kind: this.kind,
          code: 'invalid_contribution',
          contributionId: item.id,
          message: validationError,
        });
        return false;
      }
      batchIds.add(item.id);
    }

    for (const item of items) {
      this.active.set(item.id, item);
      this.owners.set(item.id, this.kind);
    }
    return true;
  }

  remove(ids: readonly string[]): void {
    for (const id of ids) {
      this.active.delete(id);
      if (this.owners.get(id) === this.kind) this.owners.delete(id);
    }
  }

  values(): readonly T[] {
    return [...this.active.values()];
  }
}

function sorted<T extends { order: number; id: string }>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => (
    left.order - right.order || left.id.localeCompare(right.id)
  ));
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isFiniteOrder(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isRoute(value: unknown): value is string {
  return isText(value) && value.startsWith('/');
}

function isLazyLoadKey(value: unknown): value is string {
  return typeof value === 'string' && LAZY_LOAD_KEY.test(value);
}

function isFileExtension(value: unknown): value is string {
  return typeof value === 'string' &&
    /^\.[a-z0-9][a-z0-9._-]*$/.test(value);
}

function hasValidImportMetadata(
  item: RendererEditorEntryContribution,
): boolean {
  const formats = item.importFormats ?? [];
  const options = item.importOptions ?? [];
  const formatIds = new Set<string>();
  const extensionOwners = new Map<string, string>();
  for (const format of formats) {
    if (
      !CONTRIBUTION_ID.test(format.id) ||
      formatIds.has(format.id) ||
      !isText(format.label) ||
      !Array.isArray(format.extensions) ||
      !format.extensions.length ||
      !format.extensions.every(isFileExtension) ||
      (format.icon && !CONTRIBUTION_ID.test(format.icon)) ||
      (format.mode && !['copy', 'convert'].includes(format.mode))
    ) {
      return false;
    }
    formatIds.add(format.id);
    for (const extension of format.extensions) {
      const owner = extensionOwners.get(extension);
      if (owner) return false;
      extensionOwners.set(extension, format.id);
    }
  }
  const optionIds = new Set<string>();
  for (const option of options) {
    if (
      !CONTRIBUTION_ID.test(option.id) ||
      optionIds.has(option.id) ||
      !isText(option.label)
    ) {
      return false;
    }
    optionIds.add(option.id);
  }
  return true;
}

function reportInvalid(
  failed: RendererContributionError[],
  pluginId: string,
  kind: RendererContributionKind,
  message: string,
  contributionId?: string,
): void {
  failed.push({
    pluginId,
    kind,
    code: 'invalid_contribution',
    ...(contributionId === undefined ? {} : { contributionId }),
    message,
  });
}

export function composeRendererContributions(
  manifests: readonly RendererContributionManifest[],
): ComposedRendererContributions {
  const failed: RendererContributionError[] = [];
  const owners = new Map<string, RendererContributionKind>();
  const editorKindOwners = new Map<string, string>();
  const editorExtensionOwners = new Map<string, string>();
  const pushEvents = new Map<string, RendererPushEventContribution>();
  const navigation = new RendererContributionSet<RendererNavigationContribution>(
    'navigation',
    owners,
    failed,
    item => (
      isText(item.label) && isRoute(item.route) && isFiniteOrder(item.order)
        ? null
        : `Navigation "${item.id}" requires a label, root-relative route, and finite order.`
    ),
  );
  const panes = new RendererContributionSet<RendererPaneContribution>(
    'pane',
    owners,
    failed,
    item => (
      isRoute(item.route) &&
      isText(item.title) &&
      ['primary', 'detail', 'auxiliary'].includes(item.slot) &&
      isLazyLoadKey(item.lazyLoadKey) &&
      isFiniteOrder(item.order)
        ? null
        : `Pane "${item.id}" has invalid route, title, slot, order, or lazy key.`
    ),
  );
  const settings = new RendererContributionSet<RendererSettingsSectionContribution>(
    'settings',
    owners,
    failed,
    item => (
      isText(item.title) &&
      isText(item.group) &&
      isLazyLoadKey(item.lazyLoadKey) &&
      isFiniteOrder(item.order)
        ? null
        : `Settings section "${item.id}" has invalid title, group, order, or lazy key.`
    ),
  );
  const editors = new RendererContributionSet<RendererEditorEntryContribution>(
    'editor',
    owners,
    failed,
    item => (
      isText(item.label) &&
      Array.isArray(item.documentKinds) &&
      item.documentKinds.length > 0 &&
      item.documentKinds.every(kind => CONTRIBUTION_ID.test(kind)) &&
      Array.isArray(item.fileExtensions) &&
      item.fileExtensions.length > 0 &&
      item.fileExtensions.every(isFileExtension) &&
      isText(item.defaultTitle) &&
      (!item.icon || isText(item.icon)) &&
      (!item.referenceKind || ['file', 'drawing'].includes(item.referenceKind)) &&
      (!item.payloadId || CONTRIBUTION_ID.test(item.payloadId)) &&
      isLazyLoadKey(item.editorLazyLoadKey) &&
      (!item.previewLazyLoadKey || isLazyLoadKey(item.previewLazyLoadKey)) &&
      (!item.createLazyLoadKey || isLazyLoadKey(item.createLazyLoadKey)) &&
      hasValidImportMetadata(item) &&
      isFiniteOrder(item.order)
        ? null
        : `Editor "${item.id}" has invalid document kinds, extensions, title, order, icon, or lazy keys.`
    ),
  );
  const assistantCapabilities =
    new RendererContributionSet<RendererAssistantCapabilityContribution>(
      'assistant-capability',
      owners,
      failed,
      item => (
        isText(item.label) &&
        isText(item.description) &&
        (!item.icon || isText(item.icon)) &&
        isLazyLoadKey(item.lazyLoadKey) &&
        (!item.placement || ['toolbar', 'composer', 'both'].includes(item.placement)) &&
        (!item.presentation || ['popover', 'dialog'].includes(item.presentation)) &&
        (!item.command || /^[a-z][a-z0-9-]*$/.test(item.command)) &&
        isFiniteOrder(item.order)
          ? null
          : `Assistant capability "${item.id}" has invalid label, description, placement, command, order, or lazy key.`
      ),
    );
  const toolPresentations = new RendererContributionSet<RendererToolPresentationContribution>(
    'tool-presentation',
    owners,
    failed,
    item => (
      Array.isArray(item.toolNames) &&
      item.toolNames.length > 0 &&
      item.toolNames.every(toolName => isText(toolName)) &&
      isLazyLoadKey(item.lazyLoadKey) &&
      (!item.payloadId || CONTRIBUTION_ID.test(item.payloadId)) &&
      isFiniteOrder(item.order)
        ? null
        : `Tool presentation "${item.id}" has invalid tool names, order, or lazy key.`
    ),
  );

  const pluginIds = new Set<string>();

  for (const manifest of manifests) {
    if (manifest.enabled === false) continue;
    if (!PLUGIN_ID.test(manifest.pluginId)) {
      reportInvalid(
        failed,
        manifest.pluginId,
        'manifest',
        `Plugin id "${manifest.pluginId}" is not stable.`,
      );
      continue;
    }
    if (pluginIds.has(manifest.pluginId)) {
      failed.push({
        pluginId: manifest.pluginId,
        kind: 'manifest',
        code: 'duplicate_id',
        contributionId: manifest.pluginId,
        message: `Plugin manifest "${manifest.pluginId}" is duplicated.`,
      });
      continue;
    }
    pluginIds.add(manifest.pluginId);

    // A plugin manifest is accepted or rejected as one unit. Recoverable
    // validation errors never partially add a feature to the shell.
    const rollback: Array<() => void> = [];
    const commit = <T extends { readonly id: string }>(
      set: ContributionSet<T>,
      items: readonly T[],
    ): boolean => {
      if (!set.tryAdd(manifest.pluginId, items)) return false;
      const ids = items.map(item => item.id);
      rollback.push(() => set.remove(ids));
      return true;
    };

    const manifestEvents = manifest.pushEvents ?? [];
    const eventNames = new Set<string>();
    const invalidEvent = manifestEvents.find(event => {
      if (!/^[a-z][a-z0-9]*(?:[:_-][a-z0-9]+)+$/.test(event.name)) {
        return true;
      }
      if (eventNames.has(event.name)) return true;
      eventNames.add(event.name);
      return false;
    });
    if (invalidEvent) {
      const duplicate = eventNames.has(invalidEvent.name);
      failed.push({
        pluginId: manifest.pluginId,
        kind: 'manifest',
        code: duplicate ? 'duplicate_id' : 'invalid_contribution',
        contributionId: String(invalidEvent.name),
        message: duplicate
          ? `Push event "${String(invalidEvent.name)}" is declared more than once by this manifest.`
          : `Push event "${String(invalidEvent.name)}" is not a stable event name.`,
      });
      continue;
    }

    const editorEntries = (manifest.editorEntries ?? []).map(editor => ({
      ...editor,
      pluginId: manifest.pluginId,
    }));
    const claimedEditorKinds: Array<[string, string]> = [];
    const claimedEditorExtensions: Array<[string, string]> = [];
    let invalidEditorClaim:
      | { kind: string; value: string; editorId: string }
      | undefined;
    for (const editor of editorEntries) {
      for (const kind of editor.documentKinds) {
        const value = kind.toLowerCase();
        if (
          editorKindOwners.has(value) ||
          claimedEditorKinds.some(([claimed]) => claimed === value)
        ) {
          invalidEditorClaim = {
            kind: 'document kind',
            value,
            editorId: editor.id,
          };
          break;
        }
        claimedEditorKinds.push([value, editor.id]);
      }
      if (invalidEditorClaim) break;
      for (const extension of editor.fileExtensions) {
        const value = extension.toLowerCase();
        if (
          editorExtensionOwners.has(value) ||
          claimedEditorExtensions.some(([claimed]) => claimed === value)
        ) {
          invalidEditorClaim = {
            kind: 'file extension',
            value,
            editorId: editor.id,
          };
          break;
        }
        claimedEditorExtensions.push([value, editor.id]);
      }
      if (invalidEditorClaim) break;
    }
    if (invalidEditorClaim) {
      failed.push({
        pluginId: manifest.pluginId,
        kind: 'editor',
        code: 'duplicate_id',
        contributionId: invalidEditorClaim.editorId,
        message: `${invalidEditorClaim.kind} "${invalidEditorClaim.value}" is already owned by an active editor.`,
      });
      continue;
    }

    if (
      !commit(navigation, manifest.navigation ?? []) ||
      !commit(panes, manifest.panes ?? []) ||
      !commit(settings, manifest.settingsSections ?? []) ||
      !commit(editors, editorEntries) ||
      !commit(
        assistantCapabilities,
        (manifest.assistantCapabilities ?? []).map(item => ({
          ...item,
          pluginId: manifest.pluginId,
        })),
      ) ||
      !commit(
        toolPresentations,
        (manifest.toolPresentations ?? []).map(item => ({
          ...item,
          pluginId: manifest.pluginId,
        })),
      )
    ) {
      for (const undo of rollback.reverse()) undo();
      continue;
    }
    for (const editor of editorEntries) {
      for (const kind of editor.documentKinds) {
        editorKindOwners.set(kind.toLowerCase(), editor.id);
      }
      for (const extension of editor.fileExtensions) {
        editorExtensionOwners.set(extension.toLowerCase(), editor.id);
      }
    }
    // Multiple plugins may consume the same host push event. The composed
    // allowlist is a set, so the first declaration wins without rejecting the
    // later plugin or hiding its panes/editor contributions.
    for (const event of manifestEvents) {
      if (!pushEvents.has(event.name)) pushEvents.set(event.name, event);
    }
  }

  return {
    navigation: sorted(navigation.values()),
    panes: sorted(panes.values()),
    settingsSections: sorted(settings.values()),
    editorEntries: sorted(editors.values()),
    assistantCapabilities: sorted(assistantCapabilities.values()),
    toolPresentations: sorted(toolPresentations.values()),
    pushEvents: [...pushEvents.values()].sort((left, right) => left.name.localeCompare(right.name)),
    errors: failed,
  };
}
