import type { ProvisionUniverseResponse } from './provision-client';

/**
 * What the map shows, per ADR-0002.
 *
 * - `signed-out`: the static bundled sample map, always under a "Sample data"
 *   banner. No request is made without a token.
 * - `loading`: the signed-in user's map is on its way. Nothing is drawn, so
 *   neither the sample nor a previous user's map can show through.
 * - `loaded`: the user's own map. An empty response is a valid, empty map.
 * - `failed`: an explicit error. Never falls back to the sample map.
 */
export type MapState =
  | { kind: 'signed-out' }
  | { kind: 'loading' }
  | { kind: 'loaded'; universe: ProvisionUniverseResponse }
  | { kind: 'failed'; message: string };

export function isSampleMap(state: MapState) {
  return state.kind === 'signed-out';
}

export function isEmptyLoadedMap(state: MapState) {
  return state.kind === 'loaded' && state.universe.points.length === 0;
}

export function toFailedMapState(error: unknown): MapState {
  const reason = error instanceof Error && error.message.trim() ? error.message.trim().replace(/\.$/, '') : null;

  return {
    kind: 'failed',
    message: reason ? `Couldn’t load your universe. ${reason}.` : 'Couldn’t load your universe.',
  };
}
