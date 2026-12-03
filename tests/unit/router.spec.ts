// Router: parseHash / routeToHash round-trip, focused on the sort query
// (?sort=manual|alpha|created|due|priority) that the 排序 button writes into the
// #/list/<path>?sort=<key> hash. The sort query is optional and defaults to
// 手动排序 (manual); parseHash must map a missing query back to the default,
// reject unknown values, and routeToHash must OMIT the query for the default
// so URLs stay clean.

import { describe, it, expect } from 'vitest';
import { parseHash, routeToHash, DEFAULT_SORT, SORT_KEYS } from '@ai-todo/app-ui';

describe('router sort deep-link', () => {
  it('defaults to manual when no ?sort= query is present', () => {
    const r = parseHash('#/list/status/next');
    expect(r).toMatchObject({ name: 'list' });
    expect((r as { sort: string }).sort).toBe(DEFAULT_SORT);
    expect((r as { sort: string }).sort).toBe('manual');
  });

  it('parses a ?sort= query on a list route', () => {
    const r = parseHash('#/list/status/next?sort=due');
    expect((r as { sort: string }).sort).toBe('due');
  });

  it('parses ?sort= on the bare 全部 list route (#/list/?sort=)', () => {
    const r = parseHash('#/list/?sort=priority');
    expect((r as { sort: string }).sort).toBe('priority');
  });

  it('rejects an unknown sort value and falls back to the default', () => {
    const r = parseHash('#/list?sort=bogus');
    expect((r as { sort: string }).sort).toBe(DEFAULT_SORT);
  });

  it('routeToHash omits ?sort= for the default so URLs stay clean', () => {
    const h = routeToHash({ name: 'list', filter: { kind: 'all' }, sort: 'manual' });
    expect(h).toBe('#/list/');
    expect(h).not.toContain('?sort=');
  });

  it('routeToHash emits ?sort=<key> for a non-default sort', () => {
    const h = routeToHash({ name: 'list', filter: { kind: 'status', status: 'next' }, sort: 'created' });
    expect(h).toBe('#/list/status/next?sort=created');
  });

  it('round-trips every SortKey through parseHash(routeToHash(...))', () => {
    for (const sort of SORT_KEYS) {
      const hash = routeToHash({ name: 'list', filter: { kind: 'all' }, sort });
      const back = parseHash(hash) as { sort: string };
      expect(back.sort).toBe(sort);
    }
  });

  it('keeps the filter path intact when a sort query is present', () => {
    // A status filter survives the ?sort split.
    const r = parseHash('#/list/status/next?sort=due') as { filter: { kind: string; status?: string }; sort: string };
    expect(r.filter).toMatchObject({ kind: 'status', status: 'next' });
    expect(r.sort).toBe('due');
  });

  it('parses the 已删除 recovery view', () => {
    const r = parseHash('#/list/deleted');
    expect(r.filter).toMatchObject({ kind: 'deleted' });
    const h = routeToHash({ name: 'list', filter: { kind: 'deleted' }, sort: 'manual' });
    expect(h).toBe('#/list/deleted');
  });
});

describe('router non-list routes unaffected by sort', () => {
  it('home route has no sort field', () => {
    const r = parseHash('#/');
    expect(r.name).toBe('home');
    expect('sort' in r).toBe(false);
  });

  it('todo route carries the id and no sort', () => {
    const r = parseHash('#/todo/01ABC');
    expect(r).toMatchObject({ name: 'todo', id: '01ABC' });
  });

  it('round-trips a document deep link through the task workspace', () => {
    const route = {
      name: 'todo' as const,
      id: '01ABC',
      documentName: '设计 评审/结论.md',
    };
    const hash = routeToHash(route);
    expect(hash).toBe(
      `#/todo/01ABC?doc=${encodeURIComponent(route.documentName)}`,
    );
    expect(parseHash(hash)).toEqual(route);
  });
});

describe('drawing links use the task document workspace', () => {
  const drawingId = 'file:01ABC:%E7%BB%98%E5%9B%BE%20%26%20%E5%9B%BE.excalidraw';
  it('round-trips opaque file references through the canonical query', () => {
    const route = { name: 'todo' as const, id: '01ABC', drawingId };
    const hash = routeToHash(route);
    expect(hash).toBe(`#/todo/01ABC?drawing=${encodeURIComponent(drawingId)}`);
    expect(parseHash(hash)).toEqual(route);
  });
  it('converts legacy drawing links without decoding the opaque reference', () => {
    const route = parseHash(`#/todo/01ABC/drawing/${drawingId}`);
    expect(route).toEqual({ name: 'todo', id: '01ABC', drawingId });
    expect(routeToHash(route)).not.toContain('/drawing/');
  });
  it('opens the task workspace for legacy drawing-list links', () => {
    expect(parseHash('#/todo/01ABC/drawing')).toEqual({ name: 'todo', id: '01ABC' });
    expect(routeToHash(parseHash('#/todo/01ABC/drawing'))).toBe('#/todo/01ABC');
  });
});
