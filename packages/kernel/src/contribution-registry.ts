import type { Context } from '@deepseek-ai/cordis';

export type ContributionMap = Record<string, unknown>;
export type ContributionId<Map extends ContributionMap> = keyof Map & string;
export type ContributionEntry<Map extends ContributionMap> = {
  [Id in ContributionId<Map>]: {
    readonly id: Id;
    readonly value: Map[Id];
  };
}[ContributionId<Map>];

export interface ActiveContribution<Map extends ContributionMap> {
  readonly id: ContributionId<Map>;
  readonly value: Map[ContributionId<Map>];
}

export type ContributionDisposer = () => Promise<void>;

export interface ContributionRegistry<Map extends ContributionMap> {
  register<Id extends ContributionId<Map>>(
    id: Id,
    value: Map[Id],
  ): ContributionDisposer;
  registerMany(entries: readonly ContributionEntry<Map>[]): ContributionDisposer;
  get<Id extends ContributionId<Map>>(id: Id): Map[Id] | undefined;
  has(id: ContributionId<Map>): boolean;
  activeIds(): readonly ContributionId<Map>[];
  activeEntries(): readonly ActiveContribution<Map>[];
}

export class DuplicateContributionError extends Error {
  readonly code = 'DUPLICATE_CONTRIBUTION';

  constructor(readonly ids: readonly string[]) {
    super(`Contribution ids are already active: ${ids.join(', ')}`);
    this.name = 'DuplicateContributionError';
  }
}

export class InvalidContributionError extends Error {
  readonly code = 'INVALID_CONTRIBUTION';

  constructor(readonly id: string) {
    super(`Contribution id must be a non-empty string: "${id}"`);
    this.name = 'InvalidContributionError';
  }
}

class ExclusiveContributionRegistry<Map extends ContributionMap>
implements ContributionRegistry<Map> {
  private readonly contributions = new Map<string, unknown>();

  register<Id extends ContributionId<Map>>(
    id: Id,
    value: Map[Id],
  ): ContributionDisposer {
    return this.registerMany([{ id, value } as ContributionEntry<Map>]);
  }

  registerMany(entries: readonly ContributionEntry<Map>[]): ContributionDisposer {
    this.assertCanCommit(entries);

    const committed = entries.map(entry => ({
      id: entry.id,
      value: entry.value as unknown,
    }));
    for (const entry of committed) {
      this.contributions.set(entry.id, entry.value);
    }

    let active = true;
    return async () => {
      if (!active) return;
      active = false;
      for (const entry of committed) {
        if (this.contributions.get(entry.id) === entry.value) {
          this.contributions.delete(entry.id);
        }
      }
    };
  }

  get<Id extends ContributionId<Map>>(id: Id): Map[Id] | undefined {
    return this.contributions.get(id) as Map[Id] | undefined;
  }

  has(id: ContributionId<Map>): boolean {
    return this.contributions.has(id);
  }

  activeIds(): readonly ContributionId<Map>[] {
    return [...this.contributions.keys()] as ContributionId<Map>[];
  }

  activeEntries(): readonly ActiveContribution<Map>[] {
    return [...this.contributions].map(([id, value]) => ({
      id: id as ContributionId<Map>,
      value: value as Map[ContributionId<Map>],
    }));
  }

  private assertCanCommit(entries: readonly ContributionEntry<Map>[]): void {
    const pending = new Set<string>();
    const duplicates = new Set<string>();

    for (const entry of entries) {
      if (typeof entry.id !== 'string' || !entry.id.trim()) {
        throw new InvalidContributionError(String(entry.id));
      }
      if (this.contributions.has(entry.id) || pending.has(entry.id)) {
        duplicates.add(entry.id);
      }
      pending.add(entry.id);
    }

    if (duplicates.size) {
      throw new DuplicateContributionError([...duplicates]);
    }
  }
}

export function createRequestHandlerRegistry<
  Handlers extends ContributionMap,
>(): ContributionRegistry<Handlers> {
  return new ExclusiveContributionRegistry<Handlers>();
}

export function createPushEventRegistry<
  Events extends ContributionMap,
>(): ContributionRegistry<Events> {
  return new ExclusiveContributionRegistry<Events>();
}

/**
 * Register a contribution batch in the current plugin fiber. The returned
 * disposer is safe to call more than once and is also invoked when the fiber
 * unloads.
 */
export function registerContributions<Map extends ContributionMap>(
  ctx: Context,
  registry: ContributionRegistry<Map>,
  entries: readonly ContributionEntry<Map>[],
  label = 'contribution registry',
): ContributionDisposer {
  const disposeEffect = ctx.effect(
    () => registry.registerMany(entries),
    label,
  );
  let active = true;

  return async () => {
    if (!active) return;
    active = false;
    await disposeEffect();
  };
}
