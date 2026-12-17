import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { shouldPlayMicFade } from './mic-transition.ts';

describe('shouldPlayMicFade', () => {
  it('plays the mic-to-map fade only when the map is reached from the record screen', () => {
    assert.equal(shouldPlayMicFade('universe', '/record'), true);
  });

  it('shows the map directly when arriving from anywhere else', () => {
    for (const previous of ['/account', '/auth', '/', '/privacy', '/universe', null]) {
      assert.equal(shouldPlayMicFade('universe', previous), false, String(previous));
    }
  });

  it('never applies to the record screen itself', () => {
    assert.equal(shouldPlayMicFade('record', '/record'), false);
    assert.equal(shouldPlayMicFade('record', '/universe'), false);
  });
});
