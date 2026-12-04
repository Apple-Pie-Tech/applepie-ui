import React from 'react';
import { Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

import { useRecording } from '@/features/recording/recording-state';

export type RecordingTimerStyles = {
  detail: StyleProp<TextStyle>;
  stack: StyleProp<ViewStyle>;
  status: StyleProp<TextStyle>;
  statusError: StyleProp<TextStyle>;
  timer: StyleProp<TextStyle>;
};

// The record dock's readout: elapsed time, the status label, the time left
// while a recording can still be finished, and the error or notice detail.
// Shared by the native and web docks; each passes its own platform styles.
export function RecordingTimer({ styles }: { styles: RecordingTimerStyles }) {
  const { elapsedSeconds, ingestError, notice, remainingSeconds, status, statusLabel } = useRecording();
  const hasError = status === 'error';
  const canFinish = status === 'recording' || status === 'paused';
  const detail = hasError && ingestError ? ingestError : notice;

  return (
    <View style={styles.stack}>
      <Text style={styles.timer}>{formatElapsed(elapsedSeconds)}</Text>
      {statusLabel ? <Text style={[styles.status, hasError && styles.statusError]}>{statusLabel}</Text> : null}
      {canFinish && !statusLabel ? <Text style={styles.status}>{formatElapsed(remainingSeconds)} left</Text> : null}
      {detail ? (
        <Text numberOfLines={3} style={styles.detail}>
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

function formatElapsed(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
