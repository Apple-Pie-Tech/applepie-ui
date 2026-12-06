/**
 * The Content-Type and file extension an upload is labelled with, derived from
 * the recording itself rather than from a platform MIME table.
 *
 * Why: on Android, expo-file-system's `File.type` comes from `MimeTypeMap`,
 * which maps `.m4a` to `audio/mpeg`. The phone's AAC-in-MP4 recordings reached
 * ingest labelled as MP3 and were stored that way. Deriving the label here
 * keeps it truthful on every platform.
 *
 * `source` is either a MIME type (web: the MediaRecorder blob's `type`, e.g.
 * `audio/webm;codecs=opus`) or a file URI / name (native: the recorder's output
 * URI, whose extension follows the recording preset).
 */
export type AudioUploadFormat = {
  contentType: string;
  extension: string;
};

/**
 * For anything not recognised. Ingest has no allow-list: a type that is neither
 * WAV nor one its transcriber reads natively is decoded with FFmpeg, which
 * sniffs the container, so an honest octet-stream still transcribes.
 */
export const FALLBACK_AUDIO_UPLOAD_FORMAT: AudioUploadFormat = {
  contentType: 'application/octet-stream',
  extension: '.bin',
};

const MP4: AudioUploadFormat = { contentType: 'audio/mp4', extension: '.m4a' };
const WEBM: AudioUploadFormat = { contentType: 'audio/webm', extension: '.webm' };
const OGG: AudioUploadFormat = { contentType: 'audio/ogg', extension: '.ogg' };
const WAV: AudioUploadFormat = { contentType: 'audio/wav', extension: '.wav' };
const MP3: AudioUploadFormat = { contentType: 'audio/mpeg', extension: '.mp3' };

/** Keyed by file extension (without the dot) or by MIME subtype. */
const FORMAT_BY_TOKEN: Record<string, AudioUploadFormat> = {
  aac: MP4,
  m4a: MP4,
  mp4: MP4,
  'x-m4a': MP4,
  webm: WEBM,
  oga: OGG,
  ogg: OGG,
  opus: OGG,
  'vnd.wave': WAV,
  wav: WAV,
  wave: WAV,
  'x-wav': WAV,
  mp3: MP3,
  mpeg: MP3,
};

const MIME_TYPE_PATTERN = /^(?:audio|video)\/([a-z0-9.+-]+)\s*(?:;.*)?$/;

export function audioUploadFormatFor(source: string | null | undefined): AudioUploadFormat {
  const value = source?.trim().toLowerCase();
  if (!value) {
    return FALLBACK_AUDIO_UPLOAD_FORMAT;
  }

  const token = MIME_TYPE_PATTERN.exec(value)?.[1] ?? extensionOf(value);
  return (token && FORMAT_BY_TOKEN[token]) || FALLBACK_AUDIO_UPLOAD_FORMAT;
}

function extensionOf(uri: string): string | null {
  const fileName = uri.split(/[?#]/)[0].split('/').pop() ?? '';
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(dot + 1) : null;
}
