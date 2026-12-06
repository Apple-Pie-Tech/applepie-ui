#!/usr/bin/env bash
# Builds a signed Android release of Apple Pie. See docs/android-release.md.
#
#   scripts/android-release.sh --first-upload       prod AAB for the one manual Play upload
#   scripts/android-release.sh --interim-apk        prod arm64 APK + SHA-256, for testers
#                                                   until the Play account exists
#   scripts/android-release.sh --variant dev        dev-variant AAB (local only)
#
# Options:
#   --variant prod|dev   app variant (default prod). dev sets APP_VARIANT=dev.
#   --env-file PATH      EXPO_PUBLIC_* backend values (default .env.prod / .env.dev).
#                        Not read in CI, where the workflow sets them.
#   --out DIR            where the artifacts go (default build-android/)
#
# Always signs with the upload keystore from ANDROID_UPLOAD_KEYSTORE_PATH,
# ANDROID_UPLOAD_KEYSTORE_PASSWORD, ANDROID_UPLOAD_KEY_ALIAS and
# ANDROID_UPLOAD_KEY_PASSWORD, and fails if they are missing: it never produces a
# debug-signed build. ANDROID_VERSION_CODE is passed through (app.config.ts).
#
# Prod AABs come from .github/workflows/android-release.yml. Locally a prod AAB
# needs --first-upload, because Play requires the very first upload by hand.
set -euo pipefail

die() { echo "android-release: $*" >&2; exit 1; }

variant=prod
mode=aab
first_upload=false
env_file=''
out_dir=build-android

while (($#)); do
  case "$1" in
    --variant) variant="${2:-}"; shift 2 ;;
    --first-upload) first_upload=true; shift ;;
    --interim-apk) mode=apk; shift ;;
    --env-file) env_file="${2:-}"; shift 2 ;;
    --out) out_dir="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,22p' "$0"; exit 0 ;;
    *) die "unknown argument: $1 (see --help)" ;;
  esac
done

in_ci=false
if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
  in_ci=true
fi

case "$variant" in
  prod|dev) ;;
  *) die "--variant must be prod or dev, got '$variant'" ;;
esac

if [[ "$mode" == apk && "$variant" != prod ]]; then
  die '--interim-apk builds the prod app only.'
fi
if [[ "$mode" == apk && "$first_upload" == true ]]; then
  die '--interim-apk and --first-upload are separate builds; pick one.'
fi
if [[ "$mode" == aab && "$variant" == prod && "$first_upload" != true && "$in_ci" != true ]]; then
  die 'prod AABs are built by the android-release workflow (tag android-v*). Pass --first-upload only for the one manual upload Play requires.'
fi

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

# --- signing -----------------------------------------------------------------
unset ANDROID_ALLOW_DEBUG_SIGNING
for name in ANDROID_UPLOAD_KEYSTORE_PATH ANDROID_UPLOAD_KEYSTORE_PASSWORD ANDROID_UPLOAD_KEY_ALIAS ANDROID_UPLOAD_KEY_PASSWORD; do
  [[ -n "${!name:-}" ]] || die "$name is not set. This script never debug-signs; see docs/android-release.md."
done
[[ -f "$ANDROID_UPLOAD_KEYSTORE_PATH" ]] || die "ANDROID_UPLOAD_KEYSTORE_PATH does not exist: $ANDROID_UPLOAD_KEYSTORE_PATH"
ANDROID_UPLOAD_KEYSTORE_PATH="$(cd "$(dirname "$ANDROID_UPLOAD_KEYSTORE_PATH")" && pwd)/$(basename "$ANDROID_UPLOAD_KEYSTORE_PATH")"
export ANDROID_UPLOAD_KEYSTORE_PATH

# --- variant and backend -----------------------------------------------------
if [[ "$variant" == dev ]]; then
  export APP_VARIANT=dev
else
  unset APP_VARIANT
fi

if [[ "$in_ci" != true ]]; then
  env_file="${env_file:-.env.$variant}"
  [[ -f "$env_file" ]] || die "missing $env_file with the $variant backend's EXPO_PUBLIC_* values (see .env.example)."
  set -a
  # shellcheck disable=SC1090
  source "$env_file"
  set +a
fi

for name in EXPO_PUBLIC_SUPABASE_URL EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY EXPO_PUBLIC_INGEST_API_URL EXPO_PUBLIC_PROVISION_API_URL; do
  value="${!name:-}"
  [[ -n "$value" ]] || die "$name is empty; a store build would crash at start."
  if [[ "$variant" == prod && "$name" == *_URL && "$value" =~ (localhost|127\.0\.0\.1|example\.supabase\.co) ]]; then
    die "$name=$value is not a prod backend."
  fi
done

# --- toolchain ---------------------------------------------------------------
jdk_bin="${JAVA_HOME:+$JAVA_HOME/bin/}"
java_major="$("${jdk_bin}java" -XshowSettings:properties -version 2>&1 | sed -n 's/^ *java.specification.version = //p')"
[[ "$java_major" == 17 || "$java_major" == 21 ]] || die "need JDK 17 or 21 for the Android build, found ${java_major:-none}. Set JAVA_HOME."
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[[ -d "$sdk/build-tools" ]] || die 'set ANDROID_HOME to the Android SDK.'
build_tools="$(find "$sdk/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n 1)"

# --- build -------------------------------------------------------------------
app_version="$(npx expo config --json | node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(0, "utf8")).version)')"
version_code="${ANDROID_VERSION_CODE:-1}"
echo "android-release: $variant $mode, version $app_version ($version_code)"

# EXPO_PUBLIC_* values are inlined when Metro transforms each file, and Metro's
# transform cache does not notice when they change. Without this, a release built
# after a local or test run carries that run's backend URLs.
rm -rf "$(node -p 'require("os").tmpdir()')/metro-cache"

npx expo prebuild --platform android --clean --no-install

if [[ "$mode" == apk ]]; then
  (cd android && ./gradlew --no-daemon assembleRelease -PreactNativeArchitectures=arm64-v8a)
  built=android/app/build/outputs/apk/release/app-release.apk
  name="applepie-$app_version-$version_code-arm64.apk"
else
  (cd android && ./gradlew --no-daemon bundleRelease)
  built=android/app/build/outputs/bundle/release/app-release.aab
  name="applepie-$app_version-$version_code-$variant.aab"
fi
[[ -f "$built" ]] || die "Gradle did not produce $built"

# --- verify the signature is the upload key, not the debug key ------------------
expected="$("${jdk_bin}keytool" -list -v -keystore "$ANDROID_UPLOAD_KEYSTORE_PATH" -storepass:env ANDROID_UPLOAD_KEYSTORE_PASSWORD \
  -alias "$ANDROID_UPLOAD_KEY_ALIAS" | sed -n 's/^[[:space:]]*SHA256: //p' | head -n 1 | tr -d ':' | tr 'A-F' 'a-f')"
[[ -n "$expected" ]] || die 'could not read the upload certificate from the keystore.'

if [[ "$mode" == apk ]]; then
  # "Signer #1 certificate ..." or "V2 Signer: certificate ..." depending on the
  # build-tools version; every signer line must name the same, single certificate.
  actual="$("$build_tools/apksigner" verify --print-certs "$built" 2>/dev/null \
    | sed -n 's/^.*[Ss]igner.* certificate SHA-256 digest: //p' | sort -u)"
  # Exactly one native ABI: arm64 only.
  abis="$(unzip -Z1 "$built" 'lib/*' | cut -d/ -f2 | sort -u | tr '\n' ' ')"
  [[ "$abis" == 'arm64-v8a ' ]] || die "expected only arm64-v8a native libraries, found: $abis"
else
  # Not -strict: that rejects every self-signed certificate, which upload keys are.
  "${jdk_bin}jarsigner" -verify "$built" >/dev/null || die "jarsigner rejected $built"
  actual="$("${jdk_bin}keytool" -printcert -jarfile "$built" | sed -n 's/^[[:space:]]*SHA256: //p' | head -n 1 | tr -d ':' | tr 'A-F' 'a-f')"
fi
[[ "$actual" == "$expected" ]] || die "$built is signed by $actual, not the upload key $expected"

# --- verify the bundle talks to the configured backend --------------------------
bundle_entry='assets/index.android.bundle'
[[ "$mode" == aab ]] && bundle_entry='base/assets/index.android.bundle'
# Extracted to a file first: piping unzip into grep -q fails under pipefail
# when grep exits early.
bundle_copy="$(mktemp)"
trap 'rm -f "$bundle_copy"' EXIT
unzip -p "$built" "$bundle_entry" > "$bundle_copy"
for url_var in EXPO_PUBLIC_SUPABASE_URL EXPO_PUBLIC_INGEST_API_URL EXPO_PUBLIC_PROVISION_API_URL; do
  host="$(node -p 'new URL(process.argv[1]).host' "${!url_var}")"
  grep -qaF "$host" "$bundle_copy" \
    || die "the JS bundle in $built does not contain $url_var's host $host; it was built with other values."
done

# --- publish locally ---------------------------------------------------------
mkdir -p "$out_dir"
cp "$built" "$out_dir/$name"
echo "android-release: signed with upload certificate SHA-256 $expected"
if [[ "$mode" == apk ]]; then
  (cd "$out_dir" && sha256sum "$name" | tee "$name.sha256")
fi
echo "android-release: $out_dir/$name"
