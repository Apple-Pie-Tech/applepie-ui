# Android releases

Store builds reach testers through Google Play **internal testing**. Pushing a tag
`android-v<version>` runs `.github/workflows/android-release.yml`: lint, typecheck and unit
tests, then (after an approver accepts the `play-internal` environment) a prod AAB signed
with the upload key, uploaded to the internal track. That workflow is the only producer of
prod AABs. Until the Play organisation account exists, testers get an interim
release-signed APK instead (see the last section).

## Pieces in this repo

| What | Where |
|---|---|
| Release workflow (tag `android-v*`, internal track only) | `.github/workflows/android-release.yml` |
| Local build script (AAB or interim APK) | `scripts/android-release.sh`, `npm run android:release -- …` |
| Release signing for the generated `android/` | `plugins/with-release-signing.js` (an Expo config plugin) |
| versionCode | `ANDROID_VERSION_CODE`, read by `app.config.ts` |

Release builds read the upload keystore from four environment variables and **fail** without
them instead of falling back to the debug key:

```
ANDROID_UPLOAD_KEYSTORE_PATH      absolute path to the .jks
ANDROID_UPLOAD_KEYSTORE_PASSWORD
ANDROID_UPLOAD_KEY_ALIAS
ANDROID_UPLOAD_KEY_PASSWORD       same as the store password for a PKCS12 keystore
```

`ANDROID_ALLOW_DEBUG_SIGNING=1` brings the debug key back for a local release build that never
leaves your machine (for example measuring the map in release mode). The script never sets it.

The script needs JDK 17 or 21 (`JAVA_HOME`) and `ANDROID_HOME`. It reads prod backend values from
a gitignored `.env.prod` (same `EXPO_PUBLIC_*` names as `.env.example`, filled with the prod
Supabase project and the prod Lambda function URLs). After building it checks that the
artifact's signing certificate is the upload certificate.

## One-time setup

Do these in order. Nothing here is automated.

### 1. Play developer account

1. Create the Google Play developer account as an **organisation** for Trigub Technologies
   (needs a D-U-N-S number). Turn on 2-step verification for the owner account.
2. Create the app `tech.trigub.applepie` in Play Console. Fill in the privacy policy URL
   (`https://<frontend>/privacy`).

### 2. Upload keystore

Create it once, outside the repository, and keep two copies in a password manager:

```bash
keytool -genkeypair -keystore applepie-upload.jks -storetype PKCS12 \
  -alias upload -keyalg RSA -keysize 4096 -validity 10000 \
  -dname "CN=Trigub Technologies"
```

With PKCS12 the key password equals the store password. Never commit it (`*.jks` is gitignored).

### 3. First upload and Play App Signing (manual; Play requires it)

1. Write `.env.prod` with the prod backend values.
2. Build the first AAB. Use the version-code offset (below) as its code, so every CI build is
   higher:

   ```bash
   export JAVA_HOME=/usr/lib/jvm/java-21-openjdk ANDROID_HOME=/opt/android-sdk
   export ANDROID_UPLOAD_KEYSTORE_PATH=$PWD/../applepie-upload.jks ANDROID_UPLOAD_KEY_ALIAS=upload
   read -rs ANDROID_UPLOAD_KEYSTORE_PASSWORD; export ANDROID_UPLOAD_KEYSTORE_PASSWORD
   export ANDROID_UPLOAD_KEY_PASSWORD=$ANDROID_UPLOAD_KEYSTORE_PASSWORD
   ANDROID_VERSION_CODE=1000000 npm run android:release -- --first-upload
   ```

   The AAB lands in `build-android/`.
3. In Play Console, create an internal testing release, accept **Play App Signing** (Google
   holds the app signing key; yours is only the upload key), upload the AAB, add the testers'
   list and roll the release out. Until one release has been rolled out the API accepts only
   draft releases, and the workflow (which rolls out with status `completed`) would fail.

### 4. Google Cloud: Workload Identity Federation

In a Google Cloud project you control (`$PROJECT`, number `$PROJECT_NUMBER`):

```bash
gcloud services enable iamcredentials.googleapis.com sts.googleapis.com androidpublisher.googleapis.com --project "$PROJECT"

gcloud iam service-accounts create play-internal-release --project "$PROJECT" \
  --display-name "GitHub: applepie-ui internal testing uploads"

gcloud iam workload-identity-pools create github --project "$PROJECT" --location global

# Only this repository (by immutable id), only android-v* tags, only the play-internal environment.
gcloud iam workload-identity-pools providers create-oidc applepie-ui --project "$PROJECT" \
  --location global --workload-identity-pool github \
  --issuer-uri https://token.actions.githubusercontent.com \
  --attribute-mapping 'google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.ref=assertion.ref,attribute.environment=assertion.environment' \
  --attribute-condition "assertion.repository_id == '1240566623' && assertion.repository_owner_id == '285169041' && assertion.ref.startsWith('refs/tags/android-v') && assertion.environment == 'play-internal'"

gcloud iam service-accounts add-iam-policy-binding \
  "play-internal-release@$PROJECT.iam.gserviceaccount.com" --project "$PROJECT" \
  --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository_id/1240566623"
```

The service account needs no Google Cloud roles: its rights come from Play Console (next step).
Do not create a JSON key unless WIF cannot be used; see the fallback below.

### 5. Play Console: invite the service account

Users and permissions → invite `play-internal-release@$PROJECT.iam.gserviceaccount.com`, with
access to the Apple Pie app only and only these permissions:

- view app information (read-only)
- release apps to **testing tracks**

Do not grant production release, store listing, pricing or admin rights. The workflow also
hard-codes the `internal` track; the Play permission is the real limit.

### 6. GitHub environment `play-internal`

Settings → Environments → New environment `play-internal`:

- **Required reviewers:** the owner (and "prevent self-review" if there is a second approver).
- **Deployment branches and tags:** selected, add tag rule `android-v*` only.
- **Variables:**

  | Name | Value |
  |---|---|
  | `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/applepie-ui` |
  | `GCP_PLAY_SERVICE_ACCOUNT` | `play-internal-release@$PROJECT.iam.gserviceaccount.com` |
  | `EXPO_PUBLIC_INGEST_API_URL`, `EXPO_PUBLIC_INGEST_API_KEY`, `EXPO_PUBLIC_PROVISION_API_URL`, `EXPO_PUBLIC_PROVISION_API_KEY` | copies of the `prod` environment's values (`prod` only deploys from `main`, so a tag job cannot use it) |

- **Secrets:**

  | Name | Value |
  |---|---|
  | `ANDROID_UPLOAD_KEYSTORE_BASE64` | `base64 -w0 applepie-upload.jks` |
  | `ANDROID_UPLOAD_KEYSTORE_PASSWORD` | store password |
  | `ANDROID_UPLOAD_KEY_ALIAS` | `upload` |
  | `ANDROID_UPLOAD_KEY_PASSWORD` | key password (= store password for PKCS12) |
  | `GCP_PLAY_SERVICE_ACCOUNT_KEY` | **fallback only**: a JSON key for the service account. Used only when `GCP_WORKLOAD_IDENTITY_PROVIDER` is empty. Leave unset with WIF. |

Repository-wide (already set for the web deploy, and prod values): `EXPO_PUBLIC_SUPABASE_URL`,
`EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`; optional `EXPO_PUBLIC_REVENUECAT_*` (unused while
podcasts are hidden).

Repository variable `ANDROID_VERSION_CODE_OFFSET` (optional, default `1000000`): the workflow
uses offset + `github.run_number` as versionCode. Raise it if Play ever reports a code as used;
never lower it.

### 7. Tag ruleset

Settings → Rules → Rulesets → New tag ruleset `android-release-tags`, target tags matching
`refs/tags/android-v*`, enforcement active, rules: restrict creations, updates and deletions;
bypass list: repository admin (the owner) only. Everyone else is then unable to start a release.

## Releasing

1. Bump `version` in `app.config.ts` if the user-visible version changes, merge to `main`.
2. Tag the commit and push the tag:

   ```bash
   git tag android-v1.0.0 && git push origin android-v1.0.0
   ```

   `android-v1.0.0-2` is another build of the same version; the tag must otherwise match
   `version`.
3. Approve the `play-internal` deployment once the checks are green. The run summary shows the
   versionCode and the AAB's SHA-256. Testers get the update from Play.

A re-run of the same workflow run reuses its versionCode, which Play rejects once uploaded: push
a new tag instead.

## Interim distribution (until the Play account is verified)

Testers get a release-signed, arm64-only prod APK with a published checksum. Never a debug build.

```bash
# same keystore exports as for the first upload
ANDROID_VERSION_CODE=1 npm run android:release -- --interim-apk
```

This writes `build-android/applepie-<version>-<code>-arm64.apk` and
`build-android/applepie-<version>-<code>-arm64.apk.sha256`. The script fails if the keystore
variables are missing, if `.env.prod` points at a local or fixture backend, if the APK holds
any ABI other than arm64-v8a, or if it is signed by anything but the upload certificate.

Publish the SHA-256 somewhere other than the file transfer itself (for example in the message
that links the APK). Testers check it before installing:

```bash
sha256sum -c applepie-<version>-<code>-arm64.apk.sha256
```

Also share the upload certificate's SHA-256 (the script prints it) so a tester can compare it
with `apksigner verify --print-certs`.

**Switching to Play.** Play App Signing re-signs Play builds with Google's app signing key, so a
Play build cannot update an interim APK (different certificate): testers uninstall the interim
app first and sign in again. Their memories live on the server and are not lost. Keep interim
version codes below the offset so nothing interim ever outranks a Play build.
