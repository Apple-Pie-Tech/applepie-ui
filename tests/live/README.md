# Live end-to-end tests

These tests drive the real web app against the deployed **dev** stack
(`docs/testing/test-plan.md` in the ApplePie root repo). They never run in CI. They sign
in real test users and speak into the app through Chromium's fake microphone. Then they
wait for real transcription (Gradium), topic building (Bedrock) and podcast generation.
A full run costs well under 1 USD.

| File | Plan suites | Runs against |
|---|---|---|
| `dev-e2e.spec.ts` | S1, S3–S7, S9, S10 | the deployed dev site |
| `podcast.spec.ts` | S8, 9.3 | the deployed dev site (8.1), and a local development build (8.2–8.4) |

## What is not real

- **Sign-in:** Google's screen is skipped. The test users from
  `~/.config/applepie/test-users.env` sign in with a password, and the session goes into the
  same `localStorage` key the app writes after Google.
- **Microphone:** Chromium plays a Polly speech clip through the fake microphone
  (`--use-file-for-fake-audio-capture`). The app records it with `MediaRecorder` as usual.
- **Subscription:** podcasts need one, and the deployed web build can never have it. So 8.2–8.4
  use a local development build with the test-only entitlement switch. The test forwards
  that page's API calls from Node and adds the CORS header, because dev allows only its own
  origin.

## Run

```bash
# 1. Speech clips (once): WAVs from clips.json via Amazon Polly, 16 kHz mono
#    -> $LIVE_CLIPS_DIR/<clip id>.wav  (see the generator in the test plan's S0)
# 2. Reset the test users' indexes, audio and podcasts on dev (S0 step 3)
export SUPABASE_URL=$(gh variable get EXPO_PUBLIC_SUPABASE_URL)
export SUPABASE_PUBLISHABLE_KEY=$(gh variable get EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
export LIVE_INGEST_URL=$(gh variable get -e dev EXPO_PUBLIC_INGEST_API_URL)
export LIVE_PROVISION_URL=$(gh variable get -e dev EXPO_PUBLIC_PROVISION_API_URL)
export LIVE_BASE_URL=https://d2t027w0zfwq2k.cloudfront.net
export LIVE_CLIPS_DIR=/path/to/clips LIVE_EVIDENCE_DIR=/path/to/evidence
export AWS_PROFILE=admin   # read-only lookups: S3, S3 Vectors, SQS, CloudWatch Logs

npx playwright test -c playwright.live.config.ts tests/live/dev-e2e.spec.ts

# Podcasts: start the local build against dev, then point the suite at it
EXPO_PUBLIC_..._URL/KEY=<dev values> npx expo start --web --port 8082
LIVE_DEPLOYED_URL=$LIVE_BASE_URL LIVE_BASE_URL=http://localhost:8082 \
  npx playwright test -c playwright.live.config.ts tests/live/podcast.spec.ts
```

Screenshots, failed uploads and the podcast WAV, script and cover land in `$LIVE_EVIDENCE_DIR`.
