import { fetch } from 'expo/fetch';
import { Platform } from 'react-native';

import {
  AuthSessionMissingError,
  buildAuthHeaders,
} from '@/features/auth/access-token';

import { getProvisionEndpoint, provisionApiKey } from '@/constants/provision';

export type ProvisionUniversePoint = {
  audio_url?: string;
  id: string;
  is_central: boolean;
  is_synthetic: boolean;
  label: string;
};

export type ProvisionUniverseEdge = {
  source_id: string;
  target_id: string;
};

export type ProvisionUniverseResponse = {
  edges: ProvisionUniverseEdge[];
  /** Distinct memories stored, including ones not yet in a topic. Absent from older servers. */
  memory_count?: number;
  points: ProvisionUniversePoint[];
  /** Absent from older servers. */
  topic_count?: number;
};

export type ProvisionPodcastStatus = 'pending' | 'running' | 'completed' | 'failed';

export type ProvisionPodcastScriptLine = {
  speaker: string;
  text: string;
};

export type ProvisionPodcastScript = {
  parts: ProvisionPodcastScriptLine[];
};

export type ProvisionPodcastListItem = {
  audio_url?: string | null;
  cover_url?: string | null;
  id: string;
  label: string;
  status: ProvisionPodcastStatus;
};

export type ProvisionPodcastDetail = ProvisionPodcastListItem & {
  error?: string | null;
  script?: ProvisionPodcastScript | null;
};

export function mergePodcastListItem(
  item: ProvisionPodcastListItem,
  existing?: ProvisionPodcastDetail | null,
): ProvisionPodcastDetail {
  const preserveDetails = existing?.id === item.id;

  return {
    ...item,
    error: preserveDetails ? existing?.error ?? null : null,
    script: preserveDetails ? existing?.script ?? null : null,
  };
}

export async function fetchUniverse(): Promise<ProvisionUniverseResponse> {
  const payload = asRecord(
    await requestJson(getProvisionEndpoint('/universe'), { headers: await buildAuthHeaders() }),
    'universe',
  );
  return {
    edges: readRequiredRecordArray(payload.edges, 'edges').map((item) => ({
      source_id: readRequiredString(item.source_id, 'source_id'),
      target_id: readRequiredString(item.target_id, 'target_id'),
    })),
    points: readRequiredRecordArray(payload.points, 'points').map((item) => ({
      audio_url: readOptionalString(item.audio_url),
      id: readRequiredString(item.id, 'id'),
      is_central: readOptionalBoolean(item.is_central),
      is_synthetic: readOptionalBoolean(item.is_synthetic),
      label: readRequiredString(item.label, 'label'),
    })),
    memory_count: readOptionalCount(payload.memory_count),
    topic_count: readOptionalCount(payload.topic_count),
  };
}

export async function createPodcast(label: string): Promise<ProvisionPodcastDetail> {
  // The `x-api-key` stays on the write only: it gates the Bedrock and Polly
  // spend of POST /podcasts. Throws AuthSessionMissingError with no live
  // session, which the caller routes to the sign-in screen.
  const headers = await buildAuthHeaders({
    'Content-Type': 'application/json',
    ...(provisionApiKey ? { 'x-api-key': provisionApiKey } : {}),
  });

  return parsePodcastDetail(
    await requestJson(getProvisionEndpoint('/podcasts'), {
      body: JSON.stringify({ label }),
      headers,
      method: 'POST',
    }),
  );
}

// The reads require the bearer token and return only the caller's data: the
// API answers 401 without one and 404 for another user's podcast id. Each
// throws AuthSessionMissingError with no live session, so callers must not
// call them while signed out.
export async function fetchPodcastDetail(podcastId: string): Promise<ProvisionPodcastDetail> {
  return parsePodcastDetail(
    await requestJson(getProvisionEndpoint(`/podcasts/${encodeURIComponent(podcastId)}`), {
      headers: await buildAuthHeaders(),
    }),
  );
}

export async function fetchPodcasts(): Promise<ProvisionPodcastListItem[]> {
  return parsePodcastList(
    await requestJson(getProvisionEndpoint('/podcasts'), { headers: await buildAuthHeaders() }),
  );
}

async function requestJson(input: string, init?: RequestInit): Promise<unknown> {
  let response: Response;

  try {
    response = await fetch(input, init);
  } catch (error) {
    throw toProvisionRequestError(error);
  }

  if (response.status === 401) {
    // The server rejected the token rather than the request. Raised as an auth
    // error so the caller sends the user to sign in again, instead of showing
    // the API's deliberately opaque "unauthorized" string as a failure.
    // Checked before the body is read: a 401 from a gateway may have no JSON.
    throw new AuthSessionMissingError('Invalid JWT');
  }

  const text = await response.text();

  if (!response.ok) {
    throw new Error(getErrorMessage(parseOptionalJsonValue(text), response.status));
  }

  return parseJsonValue(text);
}

function parseOptionalJsonValue(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function toProvisionRequestError(error: unknown) {
  if (looksLikeNetworkRequestError(error)) {
    return new Error(
      Platform.OS === 'web'
        ? 'Provision API is unreachable from this browser. Check CORS, network access, or whether the service is down.'
        : 'Provision API request failed before a response was received.',
    );
  }

  if (error instanceof Error) {
    return error;
  }

  return new Error('Provision API request failed before a response was received.');
}

function parsePodcastDetail(payload: unknown): ProvisionPodcastDetail {
  const record = asRecord(payload, 'detail');
  const item = parsePodcastListItem(record);

  return {
    ...item,
    error: readOptionalString(record.error) ?? null,
    script: parseOptionalScript(record.script),
  };
}

function parsePodcastList(payload: unknown): ProvisionPodcastListItem[] {
  return readRequiredRecordArray(payload, 'podcasts').map((item) => parsePodcastListItem(item));
}

function parsePodcastListItem(payload: Record<string, unknown>): ProvisionPodcastListItem {
  return {
    audio_url: readOptionalString(payload.audio_url) ?? null,
    cover_url: readOptionalString(payload.cover_url) ?? null,
    id: readRequiredString(payload.id, 'id'),
    label: readRequiredString(payload.label, 'label'),
    status: readRequiredStatus(payload.status),
  };
}

function parseOptionalScript(value: unknown): ProvisionPodcastScript | null {
  if (!isRecord(value)) {
    return null;
  }

  return {
    parts: readRequiredRecordArray(value.parts, 'script.parts').map((item) => ({
      speaker: readRequiredString(item.speaker, 'speaker'),
      text: readRequiredString(item.text, 'text'),
    })),
  };
}

function parseJsonValue(text: string): unknown {
  if (!text.trim()) {
    throw new Error('Provision API returned an empty response');
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error('Provision API returned invalid JSON');
  }
}

// Error codes POST /podcasts answers with from its entitlement gate
// (data-provision-api app/main.py require_podcast_entitlement).
const PROVISION_ERROR_MESSAGES: Record<string, string> = {
  entitlement_unavailable: 'Podcast access could not be checked right now. Try again in a minute.',
  podcast_entitlement_required: 'Podcasts are not available for your account yet.',
};

function getErrorMessage(payload: unknown, statusCode: number) {
  if (isRecord(payload)) {
    const detail = payload.detail;
    if (typeof detail === 'string' && detail.trim()) {
      return PROVISION_ERROR_MESSAGES[detail.trim()] ?? detail.trim();
    }
  }

  return `Provision API request failed (${statusCode})`;
}

function looksLikeNetworkRequestError(error: unknown) {
  if (!(error instanceof Error)) {
    return false;
  }

  const signature = `${error.name} ${error.message}`.toLowerCase();

  return (
    signature.includes('failed to fetch') ||
    signature.includes('load failed') ||
    signature.includes('network request failed') ||
    signature.includes('networkerror') ||
    signature.includes('err_failed') ||
    signature.includes('cors')
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readRequiredRecordArray(
  value: unknown,
  fieldName: string,
): Record<string, unknown>[] {
  if (Array.isArray(value) && value.every(isRecord)) {
    return value;
  }

  throw new Error(`Provision response missing ${fieldName}`);
}

function asRecord(value: unknown, fieldName: string): Record<string, unknown> {
  if (isRecord(value)) {
    return value;
  }

  throw new Error(`Provision response missing ${fieldName}`);
}

function readRequiredStatus(value: unknown): ProvisionPodcastStatus {
  if (value === 'pending' || value === 'running' || value === 'completed' || value === 'failed') {
    return value;
  }

  throw new Error('Provision response missing status');
}

function readRequiredString(value: unknown, fieldName: string) {
  if (typeof value === 'string' && value.trim()) {
    return value;
  }

  throw new Error(`Provision response missing ${fieldName}`);
}

function readOptionalString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function readOptionalCount(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function readOptionalBoolean(value: unknown) {
  return value === true;
}
