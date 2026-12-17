import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { quotaMessage, recordingQuotaMessage } from './quota-messages.ts';

describe('quota messages', () => {
  it('has a message for every code the services send', () => {
    for (const feature of ['memories', 'audio_seconds', 'podcasts']) {
      for (const refusal of ['quota_day', 'quota_month', 'not_in_plan']) {
        assert.ok(quotaMessage(`${feature}_${refusal}`), `${feature}_${refusal}`);
      }
    }
    assert.ok(quotaMessage('quota_unavailable'));
  });

  it('leaves every other detail to the caller', () => {
    for (const detail of ['unauthorized', 'toString', '', undefined, 42]) {
      assert.equal(quotaMessage(detail), null);
      assert.equal(recordingQuotaMessage(detail), null);
    }
  });

  it('tells a recording refused for the day how to survive until the reset', () => {
    assert.equal(
      recordingQuotaMessage('memories_quota_day'),
      "You've reached today's limit for memories. It resets at midnight UTC. Keep the app open to send this then.",
    );
    assert.equal(recordingQuotaMessage('memories_quota_month'), quotaMessage('memories_quota_month'));
  });
});
