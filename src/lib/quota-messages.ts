// What to say when a usage quota refuses a request. Pure: no React Native
// imports, so node's test runner can load it (quota-messages.test.ts).
//
// The codes are the `detail` of a 429 from POST /ingest and POST /podcasts, and
// `quota_unavailable` of a 503 (app/usage_quota.py in both services). Periods
// reset at 00:00 UTC.

const DAY_LIMIT = /_quota_day$/;

const MESSAGES: Readonly<Record<string, string>> = {
  audio_seconds_not_in_plan: 'Recording is not available for your account.',
  audio_seconds_quota_day: "You've reached today's limit for recorded audio. It resets at midnight UTC.",
  audio_seconds_quota_month: "You've reached this month's limit for recorded audio. It resets on the 1st.",
  memories_not_in_plan: 'Recording is not available for your account.',
  memories_quota_day: "You've reached today's limit for memories. It resets at midnight UTC.",
  memories_quota_month: "You've reached this month's limit for memories. It resets on the 1st.",
  podcasts_not_in_plan: 'Podcasts are not available for your account.',
  podcasts_quota_day: "You've reached today's limit for podcasts. It resets at midnight UTC.",
  podcasts_quota_month: "You've reached this month's limit for podcasts. It resets on the 1st.",
  quota_unavailable: 'Your usage could not be checked right now. Try again in a minute.',
};

/** Null when `detail` is not a quota code. */
export function quotaMessage(detail: unknown): string | null {
  return typeof detail === 'string' && Object.hasOwn(MESSAGES, detail) ? MESSAGES[detail] : null;
}

/**
 * For a refused upload. The recording lives only in the open app, so when a day
 * limit refused it, say what keeps it: the retry button sends it once the limit
 * has reset.
 */
export function recordingQuotaMessage(detail: unknown): string | null {
  const message = quotaMessage(detail);
  if (message === null || !DAY_LIMIT.test(String(detail))) {
    return message;
  }

  return `${message} Keep the app open to send this then.`;
}
