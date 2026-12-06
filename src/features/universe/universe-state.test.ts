import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { emptyMapMessage, LEGACY_EMPTY_MAP_MESSAGE, storedCountsMessage } from './universe-state.ts';

describe('storedCountsMessage', () => {
  it('pluralises both counts', () => {
    assert.equal(storedCountsMessage(3, 2), '3 memories stored and 2 topics found');
    assert.equal(storedCountsMessage(0, 0), '0 memories stored and 0 topics found');
  });

  it('uses the singular for exactly one', () => {
    assert.equal(storedCountsMessage(1, 1), '1 memory stored and 1 topic found');
    assert.equal(storedCountsMessage(1, 0), '1 memory stored and 0 topics found');
    assert.equal(storedCountsMessage(4, 1), '4 memories stored and 1 topic found');
  });
});

describe('emptyMapMessage', () => {
  const empty = { edges: [], points: [] };

  it('shows the counts when the server sends both', () => {
    assert.equal(emptyMapMessage({ ...empty, memory_count: 2, topic_count: 0 }), '2 memories stored and 0 topics found');
  });

  it('falls back to the old text for a server without the counts', () => {
    assert.equal(LEGACY_EMPTY_MAP_MESSAGE, 'No memories yet. Record one to start your map.');
    assert.equal(emptyMapMessage(empty), LEGACY_EMPTY_MAP_MESSAGE);
    assert.equal(emptyMapMessage({ ...empty, memory_count: 2 }), LEGACY_EMPTY_MAP_MESSAGE);
    assert.equal(emptyMapMessage({ ...empty, topic_count: 2 }), LEGACY_EMPTY_MAP_MESSAGE);
  });
});
