import { describe, expect, it } from 'vitest';
import { nameOf, setNames, withNames } from '../utils/names';

describe('display names', () => {
  it('today\'s name everywhere, usernames and other names stay as they are, live data is not changed', () => {
    setNames({ ramesh: 'Ramesh Bhai' });
    const src = { orders: [{ waiterId: 'ramesh', waiterName: 'Old', items: [{ name: 'Thali' }], prints: [{ at: 'x', by: 'ramesh', kind: 'desk' }] }],
      prints: [{ by: 'Old', user: 'ramesh' }], audit: [{ by: 'ramesh', byName: 'Old' }, { by: 'system', byName: '' }], summary: { byWaiter: [{ key: 'ramesh', label: 'Old' }], byItem: [{ key: 'ramesh', label: 'Item' }] } };
    const before = JSON.stringify(src), out = withNames(src);
    expect(JSON.stringify(src)).toBe(before);
    expect([out.orders[0]!.waiterName, out.orders[0]!.prints[0]!.by, out.prints[0]!.by, out.audit[0]!.byName, out.summary.byWaiter[0]!.label, out.summary.byItem[0]!.label]).toEqual(['Ramesh Bhai', 'ramesh', 'Ramesh Bhai', 'Ramesh Bhai', 'Ramesh Bhai', 'Item']);
    expect(out.orders[0]!.items).toBe(src.orders[0]!.items);
    expect([nameOf('ramesh'), nameOf('gone', 'Saved'), nameOf('gone'), nameOf('constructor')]).toEqual(['Ramesh Bhai', 'Saved', 'gone', 'constructor']);
  });
});
