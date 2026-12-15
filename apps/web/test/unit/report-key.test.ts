import { describe, expect, it } from 'vitest';
import { resultsKey } from '../../src/views/report';

describe('resultsKey', () => {
  it('changes when a file gets a new result, not when the list is rebuilt', () => {
    const first = {};
    const key = resultsKey([{ id: 'a', analysis: first }]);
    expect(resultsKey([{ id: 'a', analysis: first }])).toBe(key);
    expect(resultsKey([{ id: 'a', analysis: {} }])).not.toBe(key);
  });
});
