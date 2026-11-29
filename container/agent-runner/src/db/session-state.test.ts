import { beforeEach, describe, expect, test } from 'bun:test';

import { initTestSessionDb } from './connection.js';
import { clearContinuation, getContinuation, setContinuation } from './session-state.js';

beforeEach(() => {
  initTestSessionDb();
});

describe('session-state — continuation', () => {
  test('set/get round-trip', () => {
    setContinuation('claude-conv-1');
    expect(getContinuation()).toBe('claude-conv-1');
  });

  test('set overwrites the previous value', () => {
    setContinuation('old');
    setContinuation('new');
    expect(getContinuation()).toBe('new');
  });

  test('clearContinuation removes the value', () => {
    setContinuation('drop-me');
    clearContinuation();
    expect(getContinuation()).toBeUndefined();
  });

  test('returns undefined when nothing was stored', () => {
    expect(getContinuation()).toBeUndefined();
  });
});
