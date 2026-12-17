import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  INGEST_MAX_AUDIO_BYTES,
  MAX_RECORDING_SECONDS,
  MAX_UPLOAD_BYTES,
  RECORDING_LIMIT_LABEL,
  RecordingTooLargeError,
  SPEECH_BITS_PER_SECOND,
  exceedsUploadLimit,
  isUploadTooLargeResponse,
  maxRecordingSecondsFor,
  recordingLimitMessage,
  remainingRecordingSeconds,
} from './recording-limits.ts';

describe('upload byte limit', () => {
  it('keeps a 10% margin under ingest MAX_AUDIO_BYTES', () => {
    assert.equal(INGEST_MAX_AUDIO_BYTES, 4_000_000);
    assert.equal(MAX_UPLOAD_BYTES, 3_600_000);
  });

  it('accepts a file at the limit and refuses one byte over', () => {
    assert.equal(exceedsUploadLimit(MAX_UPLOAD_BYTES), false);
    assert.equal(exceedsUploadLimit(MAX_UPLOAD_BYTES + 1), true);
  });

  it('does not call an empty or unknown size too large', () => {
    assert.equal(exceedsUploadLimit(0), false);
    assert.equal(exceedsUploadLimit(Number.NaN), false);
  });
});

describe('maxRecordingSecondsFor', () => {
  it('rounds down to whole minutes that fit the byte limit with encoder headroom', () => {
    // 64 kbps: the byte limit binds before the transcription ceiling does.
    const bitsPerSecond = 64_000;
    const seconds = maxRecordingSecondsFor(bitsPerSecond);

    assert.equal(seconds, 7 * 60);
    // The nominal size at that length leaves at least 5% for encoder overshoot and the container.
    assert.ok((seconds * bitsPerSecond) / 8 <= MAX_UPLOAD_BYTES / 1.05);
    // And one more minute would not.
    assert.ok(((seconds + 60) * bitsPerSecond) / 8 > MAX_UPLOAD_BYTES / 1.05);
  });

  it('fits the speech bitrate inside the byte guard', () => {
    const seconds = maxRecordingSecondsFor(SPEECH_BITS_PER_SECOND);

    assert.equal(seconds % 60, 0);
    assert.ok((seconds * SPEECH_BITS_PER_SECOND) / 8 <= MAX_UPLOAD_BYTES / 1.05);
  });

  it('gives a shorter limit for a higher bitrate', () => {
    assert.ok(maxRecordingSecondsFor(64_000) < maxRecordingSecondsFor(32_000));
  });

  it('never exceeds the transcription ceiling, however low the bitrate', () => {
    assert.equal(maxRecordingSecondsFor(8_000), MAX_RECORDING_SECONDS);
    assert.ok(maxRecordingSecondsFor(SPEECH_BITS_PER_SECOND) <= MAX_RECORDING_SECONDS);
  });

  it('rejects a bitrate that is not a positive number', () => {
    assert.throws(() => maxRecordingSecondsFor(0), RangeError);
    assert.throws(() => maxRecordingSecondsFor(Number.NaN), RangeError);
  });
});

describe('remainingRecordingSeconds', () => {
  it('counts down from the limit and stops at zero', () => {
    assert.equal(remainingRecordingSeconds(0, 600), 600);
    assert.equal(remainingRecordingSeconds(599, 600), 1);
    assert.equal(remainingRecordingSeconds(600, 600), 0);
    assert.equal(remainingRecordingSeconds(700, 600), 0);
  });
});

describe('isUploadTooLargeResponse', () => {
  it('treats the Lambda transport 413 as too large', () => {
    assert.equal(isUploadTooLargeResponse(413, null), true);
  });

  it("treats ingest's own size refusal as too large", () => {
    assert.equal(isUploadTooLargeResponse(400, 'audio exceeds maximum size'), true);
  });

  it('leaves other failures alone', () => {
    assert.equal(isUploadTooLargeResponse(400, 'metadata must be valid JSON'), false);
    assert.equal(isUploadTooLargeResponse(500, null), false);
    assert.equal(isUploadTooLargeResponse(400, undefined), false);
  });
});

describe('recording limit message', () => {
  it('names the limit in minutes, the same text for the timer stop and a refused upload', () => {
    assert.equal(recordingLimitMessage(600), 'Memories can be up to 10 minutes long.');
    assert.equal(new RecordingTooLargeError(600).message, recordingLimitMessage(600));
    assert.equal(new RecordingTooLargeError(600).statusLabel, RECORDING_LIMIT_LABEL);
  });

  it('says "1 minute" in the singular', () => {
    assert.equal(recordingLimitMessage(60), 'Memories can be up to 1 minute long.');
  });
});
