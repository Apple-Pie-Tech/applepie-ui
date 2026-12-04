/**
 * Copy for the public landing page.
 *
 * Every factual claim below is taken from somewhere in this repository, and the
 * source is recorded next to it. Nothing here should be added without a source:
 * the page is outward-facing, so an unsourced sentence is a guess in public.
 */

/** The app is open to sign-ins; it is still early, so the page says so. */
export const LANDING_STATUS = 'Early access';

/** `app.config.ts` -> `ios.infoPlist`, `data-ingestion/README.md` -> "Apple Pie Data Ingestion". */
export const LANDING_BRAND = 'Apple Pie';

/** `README.md` -> "Expo/React Native UI for the Apple Pie memory graph, recording flow, and generation triggers." */
export const LANDING_HEADLINE = 'A memory graph for the stories you tell out loud.';

/** `app.config.ts` -> `ios.infoPlist.NSMicrophoneUsageDescription`, verbatim. */
export const LANDING_LEDE =
  'Apple Pie records your voice memories so you can revisit them later.';

export type LandingStep = {
  body: string;
  id: string;
  title: string;
};

export const LANDING_STEPS: readonly LandingStep[] = [
  {
    /**
     * `README.md` -> "recording uploads to `POST /ingest`" and "record controls
     * show `Sending…`, `Saved`, and `Retry ready`".
     * `data-ingestion/README.md` -> "If only `audio` is present, transcribe it".
     */
    body: 'Speak a memory into the app. The recording uploads, and the audio is transcribed.',
    id: 'record',
    title: 'Record',
  },
  {
    /**
     * `data-ingestion/README.md` -> "turns them into semantically meaningful
     * text chunks, embeds those chunks, and writes them to Qdrant".
     * `story-labeling-api/README.md` -> "clusters Qdrant story chunk embeddings
     * with HDBSCAN, labels each cluster".
     */
    body: 'The transcript is split into meaning-sized chunks, embedded, and clustered. Each cluster gets a label, so related memories gather under one topic.',
    id: 'group',
    title: 'Group',
  },
  {
    /**
     * `src/features/universe/universe-screen.tsx` -> the universe hints "Drag to
     * swim through your life graph" and "Tap a glow to enter a topic", and the
     * search placeholder "Search places, people, feelings".
     */
    body: 'Topics become a map you can drag through, zoom into, and search by place, person, or feeling.',
    id: 'revisit',
    title: 'Revisit',
  },
  {
    /**
     * `README.md` -> "the generation menu can create real `POST /podcasts` jobs
     * and poll their status".
     * `src/features/universe/universe-screen.tsx` -> the "Podcast episode"
     * generation action.
     */
    body: 'Open a topic and turn the recordings under it into a podcast episode.',
    id: 'generate',
    title: 'Generate',
  },
];

/** `src/app/auth.tsx` -> the default sign-in description. */
export const LANDING_NOTE =
  'Apple Pie is in early access. Sign in with Google to record your own memories; your account is created the first time you continue.';

export const LANDING_SIGN_IN = 'Sign in with Google';
export const LANDING_OPEN_APP = 'Open your universe';
export const LANDING_EXPLORE = 'Explore the sample map';
