import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { FALLBACK_AUDIO_UPLOAD_FORMAT, audioUploadFormatFor } from './audio-upload-format.ts';

const MP4 = { contentType: 'audio/mp4', extension: '.m4a' };
const WEBM = { contentType: 'audio/webm', extension: '.webm' };
const OGG = { contentType: 'audio/ogg', extension: '.ogg' };
const WAV = { contentType: 'audio/wav', extension: '.wav' };
const MP3 = { contentType: 'audio/mpeg', extension: '.mp3' };

describe('audioUploadFormatFor, from a recording file URI', () => {
  it('labels the native recorder output (AAC in MP4) as audio/mp4, not audio/mpeg', () => {
    assert.deepEqual(
      audioUploadFormatFor('file:///data/user/0/app/cache/Audio/recording-3f2a9c1e-7b1d-4e0a-9a51-0c6f5d2b8e47.m4a'),
      MP4,
    );
  });

  it('maps every MP4-family extension to audio/mp4 with .m4a', () => {
    for (const uri of ['file:///a/b.mp4', 'file:///a/b.aac', 'file:///a/B.M4A']) {
      assert.deepEqual(audioUploadFormatFor(uri), MP4, uri);
    }
  });

  it('maps the other extensions ingest stores', () => {
    assert.deepEqual(audioUploadFormatFor('file:///a/b.webm'), WEBM);
    assert.deepEqual(audioUploadFormatFor('file:///a/b.ogg'), OGG);
    assert.deepEqual(audioUploadFormatFor('file:///a/b.opus'), OGG);
    assert.deepEqual(audioUploadFormatFor('file:///a/b.wav'), WAV);
    assert.deepEqual(audioUploadFormatFor('file:///a/b.mp3'), MP3);
  });

  it('ignores a query string or fragment after the file name', () => {
    assert.deepEqual(audioUploadFormatFor('file:///a/b.m4a?x=1#y'), MP4);
  });

  it('falls back when the URI carries no extension, as a web blob URL does', () => {
    assert.deepEqual(audioUploadFormatFor('blob:http://localhost:8081/2c6e4b1a-0f7d'), FALLBACK_AUDIO_UPLOAD_FORMAT);
    assert.deepEqual(audioUploadFormatFor('file:///a/recording'), FALLBACK_AUDIO_UPLOAD_FORMAT);
  });
});

describe('audioUploadFormatFor, from a MediaRecorder MIME type', () => {
  it('drops codec parameters', () => {
    assert.deepEqual(audioUploadFormatFor('audio/webm;codecs=opus'), WEBM);
    assert.deepEqual(audioUploadFormatFor('audio/ogg; codecs=opus'), OGG);
    assert.deepEqual(audioUploadFormatFor('audio/mp4;codecs=mp4a.40.2'), MP4);
  });

  it('treats a video/* container from an audio-only recorder as audio', () => {
    assert.deepEqual(audioUploadFormatFor('video/webm'), WEBM);
    assert.deepEqual(audioUploadFormatFor('video/mp4'), MP4);
  });

  it('maps the common aliases', () => {
    assert.deepEqual(audioUploadFormatFor('audio/x-m4a'), MP4);
    assert.deepEqual(audioUploadFormatFor('audio/aac'), MP4);
    assert.deepEqual(audioUploadFormatFor('audio/x-wav'), WAV);
    assert.deepEqual(audioUploadFormatFor('audio/wave'), WAV);
    assert.deepEqual(audioUploadFormatFor('audio/mpeg'), MP3);
    assert.deepEqual(audioUploadFormatFor('AUDIO/WEBM'), WEBM);
  });
});

describe('audioUploadFormatFor, unknown input', () => {
  it('falls back to an honest octet-stream that ingest decodes by sniffing', () => {
    assert.deepEqual(FALLBACK_AUDIO_UPLOAD_FORMAT, { contentType: 'application/octet-stream', extension: '.bin' });
    for (const source of [undefined, null, '', '   ', 'audio/flac-ish', 'text/plain', 'file:///a/b.xyz']) {
      assert.deepEqual(audioUploadFormatFor(source), FALLBACK_AUDIO_UPLOAD_FORMAT, String(source));
    }
  });
});
