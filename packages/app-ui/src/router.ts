import { drawingWorkspaceHash } from '@ai-todo/contracts';

export type SortKey = 'manual' | 'alpha' | 'created' | 'due' | 'priority';
export const SORT_KEYS: readonly SortKey[] = ['manual', 'alpha', 'created', 'due', 'priority'];
export const DEFAULT_SORT: SortKey = 'manual';

export type Route =
  | { name: 'home' }
  | { name: 'list'; filter: ListFilter; sort: SortKey }
  | { name: 'todo'; id: string; drawingId?: string; documentName?: string }
  | { name: 'settings' }
  | { name: 'stats' }
  | { name: 'calendar' }
  | { name: 'ai' };

export type ListFilter =
  | { kind: 'all' }
  | { kind: 'today' }
  | { kind: 'non-today' }
  | { kind: 'archived' }
  | { kind: 'deleted' }
  | { kind: 'status'; status: string }
  | { kind: 'priority'; priority: string };

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '');
  if (!raw) return { name: 'home' };

  const queryIndex = raw.indexOf('?');
  const pathPart = queryIndex < 0 ? raw : raw.slice(0, queryIndex);
  const queryPart = queryIndex < 0 ? '' : raw.slice(queryIndex + 1);
  const [head, ...rest] = pathPart.split('/');

  switch (head) {
    case 'list':
      return {
        name: 'list',
        filter: parseFilter(rest.join('/')),
        sort: parseSort(queryPart),
      };
    case 'todo': {
      const [id, sub, subId] = rest;
      if (sub === 'drawing') {
        return subId ? { name: 'todo', id, drawingId: subId } : { name: 'todo', id };
      }
      const params = new URLSearchParams(queryPart);
      const drawingId = params.get('drawing');
      const documentName = params.get('doc');
      return {
        name: 'todo',
        id,
        ...(drawingId ? { drawingId } : {}),
        ...(documentName ? { documentName } : {}),
      };
    }
    case 'calendar':
      return { name: 'calendar' };
    case 'settings':
      return { name: 'settings' };
    case 'stats':
      return { name: 'stats' };
    case 'ai':
      return { name: 'ai' };
    default:
      return { name: 'home' };
  }
}

export function routeToHash(route: Route): string {
  switch (route.name) {
    case 'home':
      return '#/';
    case 'list': {
      const base = `#/list/${filterToPath(route.filter)}`;
      return route.sort === DEFAULT_SORT ? base : `${base}?sort=${route.sort}`;
    }
    case 'todo': {
      const base = drawingWorkspaceHash(route.id, route.drawingId);
      return route.documentName
        ? `${base}${base.includes('?') ? '&' : '?'}doc=${encodeURIComponent(route.documentName)}`
        : base;
    }
    case 'calendar':
      return '#/calendar';
    case 'settings':
      return '#/settings';
    case 'stats':
      return '#/stats';
    case 'ai':
      return '#/ai';
  }
}

function parseFilter(value: string): ListFilter {
  if (!value) return { kind: 'all' };
  if (value === 'today') return { kind: 'today' };
  if (value === 'non-today') return { kind: 'non-today' };
  if (value === 'archived') return { kind: 'archived' };
  if (value === 'deleted') return { kind: 'deleted' };
  if (value.startsWith('status/')) {
    return { kind: 'status', status: value.slice('status/'.length) };
  }
  if (value.startsWith('priority/')) {
    return { kind: 'priority', priority: value.slice('priority/'.length) };
  }
  return { kind: 'all' };
}

function filterToPath(filter: ListFilter): string {
  switch (filter.kind) {
    case 'all':
      return '';
    case 'today':
      return 'today';
    case 'non-today':
      return 'non-today';
    case 'archived':
      return 'archived';
    case 'deleted':
      return 'deleted';
    case 'status':
      return `status/${filter.status}`;
    case 'priority':
      return `priority/${filter.priority}`;
  }
}

function parseSort(query: string): SortKey {
  if (!query) return DEFAULT_SORT;
  const value = new URLSearchParams(query).get('sort');
  return value && (SORT_KEYS as readonly string[]).includes(value)
    ? (value as SortKey)
    : DEFAULT_SORT;
}
