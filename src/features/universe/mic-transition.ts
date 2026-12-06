export type UniverseMode = 'record' | 'universe';

/**
 * The map screen opens with the record screen's mic and fades it out, which
 * only reads as a transition when the user just left the record screen. From
 * anywhere else (Account, sign-in, a deep link, a cold start) the map shows
 * directly.
 */
export function shouldPlayMicFade(mode: UniverseMode, previousPathname: string | null) {
  return mode === 'universe' && previousPathname === '/record';
}
