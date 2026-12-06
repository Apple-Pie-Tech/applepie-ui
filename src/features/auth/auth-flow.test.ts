import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { normalizeReturnTo } from './auth-flow.ts';

describe('normalizeReturnTo', () => {
  it('sends a sign-in without a usable returnTo to the record screen, where the app opens', () => {
    for (const value of [undefined, '', '  ', '/', 'https://evil.example', '/auth?returnTo=%2Frecord']) {
      assert.equal(normalizeReturnTo(value), '/record', String(value));
    }
  });

  it('keeps an explicit in-app route, deep-link parameters included', () => {
    assert.equal(normalizeReturnTo('/universe'), '/universe');
    assert.equal(normalizeReturnTo('/account'), '/account');
    assert.equal(normalizeReturnTo('/universe?topicId=lisbon&menu=generate'), '/universe?topicId=lisbon&menu=generate');
    assert.equal(normalizeReturnTo(['/account', '/universe']), '/account');
  });
});
