// How long one memory may be, shared by web and native. Pure: no React Native
// imports, so node's test runner can load it (recording-limits.test.ts).
//
// The binding constraint is data-ingestion's MAX_AUDIO_BYTES in the AWS
// deployment (infrastructure/aws/variables.tf, max_audio_bytes): 4,000,000.
// It sits under Lambda's 6 MB synchronous payload cap after base64, so it is a
// transport limit, not a preference (data-ingestion/docs/presigned-upload.md).
// Between 4 MB and ~4.5 MB ingest answers 400 "audio exceeds maximum size";
// past that Lambda answers 413 before ingest runs.

export const INGEST_MAX_AUDIO_BYTES = 4_000_000;

/** 10% under ingest's cap: the byte guard on the finished file. */
export const MAX_UPLOAD_BYTES = Math.floor(INGEST_MAX_AUDIO_BYTES * 0.9);

/**
 * Requested encoder bitrate, native and web. AAC mono 16 kHz on Android/iOS,
 * Opus in WebM on Chrome and Firefox. Measured: ffmpeg AAC-LC at 32 kbps wrote
 * 31.9 kbps; Chrome's MediaRecorder at 32 kbps wrote 28.8 kbps on speech.
 * Safari and any browser that ignores bitsPerSecond are caught by the byte
 * guard, not the timer.
 */
export const SPEECH_BITS_PER_SECOND = 32_000;

/** Allowance for encoder overshoot and container overhead when turning bytes into time. */
const ENCODER_HEADROOM = 1.05;

/**
 * Longest recording transcription handles in one piece, whatever the bitrate.
 * Measured 2026-12-04 with a looped speech recording, AAC mono 16 kHz 32 kbps,
 * through data-ingestion's GradiumTranscriber: a 12-minute file came back
 * complete; two 15-minute runs both stopped at about 13:20 of audio, dropping
 * the rest without an error. On dev ingest, 12 minutes took 174 s end to end,
 * under the Lambda's 300 s. 12 minutes keeps clear of the cut-off.
 */
export const MAX_RECORDING_SECONDS = 12 * 60;

export const RECORDING_LIMIT_LABEL = 'Limit reached';

export function maxRecordingSecondsFor(bitsPerSecond: number) {
  if (!Number.isFinite(bitsPerSecond) || bitsPerSecond <= 0) {
    throw new RangeError(`bitsPerSecond must be a positive number, got ${bitsPerSecond}`);
  }

  const bytesPerSecond = (bitsPerSecond / 8) * ENCODER_HEADROOM;
  const wholeMinutes = Math.floor(MAX_UPLOAD_BYTES / bytesPerSecond / 60);
  return Math.min(wholeMinutes * 60, MAX_RECORDING_SECONDS);
}

export function remainingRecordingSeconds(elapsedSeconds: number, maxSeconds: number) {
  return Math.max(0, maxSeconds - elapsedSeconds);
}

/** Over the byte guard. An unknown size is not "too large": ingest still checks. */
export function exceedsUploadLimit(bytes: number) {
  return bytes > MAX_UPLOAD_BYTES;
}

/** Lambda's transport 413, or ingest's own 400 for a body over MAX_AUDIO_BYTES. */
export function isUploadTooLargeResponse(status: number, detail: unknown) {
  return status === 413 || (status === 400 && detail === 'audio exceeds maximum size');
}

export function recordingLimitMessage(maxSeconds: number) {
  const minutes = Math.floor(maxSeconds / 60);
  return `Memories can be up to ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} long.`;
}

/** The finished file is over the byte guard, or ingest refused it as too large. */
export class RecordingTooLargeError extends Error {
  readonly statusLabel = RECORDING_LIMIT_LABEL;

  constructor(maxSeconds: number) {
    super(recordingLimitMessage(maxSeconds));
    this.name = 'RecordingTooLargeError';
  }
}
