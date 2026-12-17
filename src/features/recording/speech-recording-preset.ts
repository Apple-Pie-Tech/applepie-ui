import { AudioQuality, IOSOutputFormat, type RecordingOptions } from 'expo-audio';

import { SPEECH_BITS_PER_SECOND } from './recording-limits';

/**
 * Speech, not music: AAC mono 16 kHz at 32 kbps. Ingest decodes every upload to
 * 16 kHz mono PCM before transcription, so a higher rate or a second channel
 * only costs upload bytes. Replaces RecordingPresets.HIGH_QUALITY (44.1 kHz
 * stereo 128 kbps, about 4 minutes under ingest's 4 MB cap).
 */
export const SPEECH_RECORDING_PRESET: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 16_000,
  numberOfChannels: 1,
  bitRate: SPEECH_BITS_PER_SECOND,
  android: {
    outputFormat: 'mpeg4',
    audioEncoder: 'aac',
  },
  ios: {
    outputFormat: IOSOutputFormat.MPEG4AAC,
    audioQuality: AudioQuality.HIGH,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  web: {
    // Opus in WebM where the browser has it; expo-audio drops an unsupported
    // type and lets the browser choose. bitsPerSecond is a request, which
    // Chrome honours (28.8 kbps measured) and some browsers may not.
    mimeType: 'audio/webm',
    bitsPerSecond: SPEECH_BITS_PER_SECOND,
  },
};
