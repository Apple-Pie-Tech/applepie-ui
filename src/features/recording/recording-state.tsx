import { useAudioRecorder, useAudioRecorderState } from 'expo-audio';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { isAuthSessionUnavailableError } from '@/features/auth/auth-flow';
import { useAuth } from '@/features/auth/auth-state';

import { IngestResult, submitRecordingToIngest } from './ingest-client';
import {
  bootstrapRecordingCapability,
  ensureRecordingCanStart,
  getFinalizedRecordingUri,
  getRecordingCapabilityError,
  toRecordingCapabilityError,
} from './recording-capability';
import {
  maxRecordingSecondsFor,
  RECORDING_LIMIT_LABEL,
  recordingLimitMessage,
  RecordingTooLargeError,
  remainingRecordingSeconds,
  SPEECH_BITS_PER_SECOND,
} from './recording-limits';
import { SPEECH_RECORDING_PRESET } from './speech-recording-preset';

export type RecordingStatus = 'idle' | 'recording' | 'paused' | 'sending' | 'sent' | 'error';

export type RecordingResult = {
  uri: string;
  durationSeconds: number;
  createdAt: number;
};

type RecordingContextValue = {
  cancel: () => void;
  elapsedSeconds: number;
  ingestError: string | null;
  ingestResult: IngestResult | null;
  lastRecording: RecordingResult | null;
  /** True once the timer stopped capture at the limit; the recording can only be sent or cancelled. */
  limitReached: boolean;
  maxRecordingSeconds: number;
  /** A message to show while recording or paused, such as the limit stop. Errors use ingestError. */
  notice: string | null;
  pause: () => void;
  permissionGranted: boolean;
  remainingSeconds: number;
  resume: () => void;
  send: () => void;
  start: () => void;
  status: RecordingStatus;
  statusLabel: string | null;
  toggle: () => void;
};

// One limit for every platform: web requests the same bitrate as native, and
// the byte guard in ingest-client catches a browser that does not honour it.
const MAX_RECORDING_SECONDS = maxRecordingSecondsFor(SPEECH_BITS_PER_SECOND);

const RecordingContext = createContext<RecordingContextValue | null>(null);

export function RecordingProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, user } = useAuth();
  const recorder = useAudioRecorder(SPEECH_RECORDING_PRESET);
  const recorderState = useAudioRecorderState(recorder, 250);

  const [status, setStatus] = useState<RecordingStatus>('idle');
  const [lastRecording, setLastRecording] = useState<RecordingResult | null>(null);
  const [ingestError, setIngestError] = useState<string | null>(null);
  const [ingestResult, setIngestResult] = useState<IngestResult | null>(null);
  const [permissionGranted, setPermissionGranted] = useState(false);
  const [frozenElapsed, setFrozenElapsed] = useState<number | null>(null);
  const [errorLabel, setErrorLabel] = useState<string | null>(null);
  const [limitReached, setLimitReached] = useState(false);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const surfaceRecordingError = useCallback((error: Error, fallbackLabel: string) => {
    setPermissionGranted(false);
    setErrorLabel(error instanceof Error && 'statusLabel' in error ? String(error.statusLabel) : fallbackLabel);
    setIngestError(error.message);
    setStatus('error');
  }, []);

  useEffect(() => {
    let mounted = true;

    (async () => {
      try {
        const result = await bootstrapRecordingCapability();
        if (!mounted) {
          return;
        }

        if (typeof result.permissionGranted === 'boolean') {
          setPermissionGranted(result.permissionGranted);
        }
      } catch (err) {
        console.warn('[recording] permission/audio mode setup failed', err);
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  const clearResetTimer = useCallback(() => {
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, []);

  const start = useCallback(() => {
    clearResetTimer();
    setFrozenElapsed(null);
    setErrorLabel(null);
    setIngestError(null);
    setIngestResult(null);
    setLastRecording(null);
    setLimitReached(false);

    (async () => {
      try {
        const capability = await ensureRecordingCanStart({ permissionGranted });
        if (capability.kind !== 'supported') {
          surfaceRecordingError(toRecordingCapabilityError(capability), capability.statusLabel);
          return;
        }

        if (typeof capability.permissionGranted === 'boolean') {
          setPermissionGranted(capability.permissionGranted);
        }

        await recorder.prepareToRecordAsync();
        recorder.record();
        setPermissionGranted(true);
        setStatus('recording');
      } catch (err) {
        const capabilityError = getRecordingCapabilityError(err);
        if (capabilityError) {
          surfaceRecordingError(capabilityError, capabilityError.statusLabel);
          return;
        }

        const message = err instanceof Error ? err.message : 'Recording failed to start';
        setPermissionGranted(false);
        setErrorLabel('Recording error');
        setIngestError(message);
        setStatus('error');
        console.warn('[recording] failed to start', err);
      }
    })();
  }, [clearResetTimer, permissionGranted, recorder, surfaceRecordingError]);

  const pause = useCallback(() => {
    try {
      recorder.pause();
      setStatus('paused');
    } catch (err) {
      const capabilityError = getRecordingCapabilityError(err);
      if (capabilityError) {
        surfaceRecordingError(capabilityError, capabilityError.statusLabel);
        return;
      }

      const message = err instanceof Error ? err.message : 'Recording failed to pause';
      setErrorLabel('Recording error');
      setIngestError(message);
      setStatus('error');
      console.warn('[recording] failed to pause', err);
    }
  }, [recorder, surfaceRecordingError]);

  const resume = useCallback(() => {
    if (limitReached) {
      return;
    }

    clearResetTimer();
    try {
      recorder.record();
      setStatus('recording');
    } catch (err) {
      const capabilityError = getRecordingCapabilityError(err);
      if (capabilityError) {
        surfaceRecordingError(capabilityError, capabilityError.statusLabel);
        return;
      }

      const message = err instanceof Error ? err.message : 'Recording failed to resume';
      setErrorLabel('Recording error');
      setIngestError(message);
      setStatus('error');
      console.warn('[recording] failed to resume', err);
    }
  }, [clearResetTimer, limitReached, recorder, surfaceRecordingError]);

  const cancel = useCallback(() => {
    clearResetTimer();
    setFrozenElapsed(null);
    setErrorLabel(null);
    setIngestError(null);
    setIngestResult(null);
    setLastRecording(null);
    setLimitReached(false);
    setStatus('idle');

    (async () => {
      try {
        await recorder.stop();
      } catch {
        // recorder may not be active — safe to ignore
      }
    })();
  }, [clearResetTimer, recorder]);

  const send = useCallback(() => {
    clearResetTimer();
    const canRetry = status === 'error' && lastRecording !== null;
    const canSendCurrent = status === 'recording' || status === 'paused';

    if (!canRetry && !canSendCurrent) {
      return;
    }

    const userId = user?.id?.trim();

    if (!isAuthenticated || !userId) {
      return;
    }

    const finalElapsed = lastRecording?.durationSeconds ?? Math.floor((recorderState.durationMillis ?? 0) / 1000);
    setFrozenElapsed(finalElapsed);
    setErrorLabel(null);
    setIngestError(null);
    setIngestResult(null);
    setLimitReached(false);
    setStatus('sending');

    (async () => {
      let retryReady = canRetry;

      try {
        const recording = canRetry
          ? lastRecording
          : await finalizeRecording({
              finalElapsed,
              recorder,
            });

        setLastRecording(recording);
        retryReady = true;

        const result = await submitRecordingToIngest(recording, userId, MAX_RECORDING_SECONDS);
        setIngestResult(result);
        setStatus('sent');

        resetTimerRef.current = setTimeout(() => {
          setStatus('idle');
          setFrozenElapsed(null);
          setErrorLabel(null);
          resetTimerRef.current = null;
        }, 1400);
      } catch (err) {
        if (err instanceof RecordingTooLargeError) {
          // Over the byte guard or refused by ingest as too large: sending it
          // again would fail the same way, so drop it instead of offering a retry.
          setLastRecording(null);
          setIngestError(err.message);
          setErrorLabel(err.statusLabel);
          setStatus('error');
          console.warn('[recording] recording too large to send', err);
          return;
        }

        const capabilityError = getRecordingCapabilityError(err);
        // A dead session reaches here as AuthSessionMissingError, raised either
        // by buildAuthHeaders before the request or by the API's 401. The raw
        // message ("Auth session missing") reads like a bug, so say what to do
        // instead. No redirect from here on purpose: this runs inside a
        // status-driven effect, and app-tabs already routes the next send press
        // once the provider has flipped isAuthenticated to false.
        const message = isAuthSessionUnavailableError(err)
          ? 'Your sign-in expired. Sign in again to send this recording.'
          : err instanceof Error
            ? err.message
            : 'Upload failed';
        setIngestError(message);
        setErrorLabel(capabilityError?.statusLabel ?? (retryReady ? null : 'Recording error'));
        setStatus('error');
        console.warn('[recording] failed to send', err);
      }
    })();
  }, [clearResetTimer, isAuthenticated, lastRecording, recorder, recorderState.durationMillis, status, user?.id]);

  const liveElapsed = Math.floor((recorderState.durationMillis ?? 0) / 1000);

  // Auto-stop: at the limit, capture pauses for good. Send and cancel still work;
  // resume does not. Polled at 250 ms, so it lands within a quarter second.
  useEffect(() => {
    if (status !== 'recording' || liveElapsed < MAX_RECORDING_SECONDS) {
      return;
    }

    try {
      recorder.pause();
    } catch (err) {
      console.warn('[recording] failed to stop at the limit', err);
    }
    setLimitReached(true);
    setStatus('paused');
  }, [liveElapsed, recorder, status]);

  const toggle = useCallback(() => {
    if (status === 'sending') {
      return;
    }

    if (status === 'recording') {
      pause();
      return;
    }

    if (status === 'paused') {
      resume();
      return;
    }

    start();
  }, [pause, resume, start, status]);

  useEffect(
    () => () => {
      clearResetTimer();
    },
    [clearResetTimer],
  );

  const elapsedSeconds =
    status === 'idle'
      ? 0
      : (status === 'sending' || status === 'sent' || status === 'error') && frozenElapsed != null
        ? frozenElapsed
        : liveElapsed;

  const remainingSeconds = remainingRecordingSeconds(elapsedSeconds, MAX_RECORDING_SECONDS);
  const notice = limitReached && status === 'paused' ? recordingLimitMessage(MAX_RECORDING_SECONDS) : null;

  const statusLabel =
    limitReached && status === 'paused'
      ? RECORDING_LIMIT_LABEL
      : status === 'sending'
      ? 'Sending…'
      : status === 'sent'
        ? 'Saved'
        : status === 'error'
          ? errorLabel ?? 'Retry ready'
          : null;

  const value = useMemo(
    () => ({
      cancel,
      elapsedSeconds,
      ingestError,
      ingestResult,
      lastRecording,
      limitReached,
      maxRecordingSeconds: MAX_RECORDING_SECONDS,
      notice,
      pause,
      permissionGranted,
      remainingSeconds,
      resume,
      send,
      start,
      status,
      statusLabel,
      toggle,
    }),
    [
      cancel,
      elapsedSeconds,
      ingestError,
      ingestResult,
      lastRecording,
      limitReached,
      notice,
      pause,
      permissionGranted,
      remainingSeconds,
      resume,
      send,
      start,
      status,
      statusLabel,
      toggle,
    ],
  );

  return <RecordingContext.Provider value={value}>{children}</RecordingContext.Provider>;
}

export function useRecording() {
  const context = useContext(RecordingContext);

  if (!context) {
    throw new Error('useRecording must be used within RecordingProvider');
  }

  return context;
}

async function finalizeRecording({
  finalElapsed,
  recorder,
}: {
  finalElapsed: number;
  recorder: ReturnType<typeof useAudioRecorder>;
}): Promise<RecordingResult> {
  await recorder.stop();
  const uri = getFinalizedRecordingUri(recorder.uri);

  return {
    createdAt: Date.now(),
    durationSeconds: finalElapsed,
    uri,
  };
}
