const { withAppBuildGradle } = require("expo/config-plugins");

/**
 * Google Play builds: the upload key and the versionCode.
 *
 * Signing. Release builds sign with the upload key when one is configured,
 * from environment variables or a git-ignored properties file:
 *
 *   NEMU_UPLOAD_STORE_FILE / NEMU_UPLOAD_STORE_PASSWORD /
 *   NEMU_UPLOAD_KEY_ALIAS / NEMU_UPLOAD_KEY_PASSWORD, or
 *   android/keystore.properties (storeFile, storePassword, keyAlias,
 *   keyPassword), or the file named by NEMU_UPLOAD_KEY_PROPERTIES.
 *
 * `expo prebuild --clean` deletes android/, so a long-lived properties file
 * belongs outside it (NEMU_UPLOAD_KEY_PROPERTIES). Without a key,
 * `assembleRelease` signs with the debug key (local and CI APKs) and
 * `bundleRelease`, the Play artifact, fails.
 *
 * versionCode. The iOS build number is the build's local time, yyyyMMddHHmm
 * (scripts/ios/common.sh), too large for Play's versionCode (at most
 * 2100000000). Android uses the same build number counted as minutes since
 * 2026-01-01 00:00: `NEMU_BUILD_NUMBER=202611121530` gives 454530. It rises
 * with every build number, so one build number names the same build on both
 * stores, and it fits until the year 6018. Without NEMU_BUILD_NUMBER the
 * versionCode stays app.json's.
 */
const VERSION_CODE_EPOCH = Date.UTC(2026, 0, 1);
const MAX_VERSION_CODE = 2_100_000_000;

/** Play's versionCode for a yyyyMMddHHmm build number; throws on anything else. */
function androidVersionCode(buildNumber) {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(buildNumber));
  if (!match) throw new Error(`NEMU_BUILD_NUMBER must be yyyyMMddHHmm, got "${buildNumber}"`);
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const at = Date.UTC(year, month - 1, day, hour, minute);
  const date = new Date(at);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute
  ) {
    throw new Error(`NEMU_BUILD_NUMBER is not a real date and time: "${buildNumber}"`);
  }
  const code = (at - VERSION_CODE_EPOCH) / 60_000;
  if (code < 1 || code > MAX_VERSION_CODE) {
    throw new Error(`NEMU_BUILD_NUMBER "${buildNumber}" is outside Play's versionCode range`);
  }
  return code;
}

const MARKER = "// nemu: release signing";

const SIGNING_SETUP = [
  MARKER,
  "// Upload key from the environment or a git-ignored properties file (plugins/with-android-release.cjs).",
  "def nemuUploadKeyProperties = new Properties()",
  'def nemuUploadKeyFile = System.getenv("NEMU_UPLOAD_KEY_PROPERTIES") ? file(System.getenv("NEMU_UPLOAD_KEY_PROPERTIES")) : rootProject.file("keystore.properties")',
  "if (nemuUploadKeyFile.exists()) nemuUploadKeyFile.withInputStream { nemuUploadKeyProperties.load(it) }",
  "def nemuUploadKey = { String name, String variable -> System.getenv(variable) ?: nemuUploadKeyProperties.getProperty(name) }",
  'def nemuUploadStoreFile = nemuUploadKey("storeFile", "NEMU_UPLOAD_STORE_FILE")',
  'def nemuUploadStorePassword = nemuUploadKey("storePassword", "NEMU_UPLOAD_STORE_PASSWORD")',
  'def nemuUploadKeyAlias = nemuUploadKey("keyAlias", "NEMU_UPLOAD_KEY_ALIAS")',
  'def nemuUploadKeyPassword = nemuUploadKey("keyPassword", "NEMU_UPLOAD_KEY_PASSWORD")',
  "def nemuHasUploadKey = [nemuUploadStoreFile, nemuUploadStorePassword, nemuUploadKeyAlias, nemuUploadKeyPassword].every { it }",
  "",
  "",
].join("\n");

const RELEASE_SIGNING_CONFIG = [
  "        release {",
  "            if (nemuHasUploadKey) {",
  "                storeFile rootProject.file(nemuUploadStoreFile)",
  "                storePassword nemuUploadStorePassword",
  "                keyAlias nemuUploadKeyAlias",
  "                keyPassword nemuUploadKeyPassword",
  "            }",
  "        }",
  "",
].join("\n");

const BUNDLE_GATE = [
  "",
  "// nemu: the Play artifact (bundleRelease) never falls back to the debug key.",
  "gradle.taskGraph.whenReady { graph ->",
  "    if (nemuHasUploadKey) return",
  '    if (graph.allTasks.any { it.project == project && it.name == "bundleRelease" }) {',
  '        throw new GradleException("bundleRelease needs the upload key: set NEMU_UPLOAD_STORE_FILE, NEMU_UPLOAD_STORE_PASSWORD, NEMU_UPLOAD_KEY_ALIAS and NEMU_UPLOAD_KEY_PASSWORD, or write android/keystore.properties")',
  "    }",
  '    logger.warn("nemu: no upload key, release builds are signed with the debug key")',
  "}",
  "",
].join("\n");

/** `android/app/build.gradle` signing release builds with the upload key when one is set. */
function applyReleaseSigning(buildGradle) {
  if (buildGradle.includes(MARKER)) return buildGradle;
  const androidBlock = buildGradle.indexOf("\nandroid {");
  const debugConfig = /( {4}signingConfigs \{\n {8}debug \{[\s\S]*?\n {8}\}\n)/;
  const releaseSigning = /(\n {8}release \{\n(?: {12}\/\/[^\n]*\n)*) {12}signingConfig signingConfigs\.debug\n/;
  if (androidBlock < 0 || !debugConfig.test(buildGradle) || !releaseSigning.test(buildGradle)) {
    throw new Error("with-android-release: app/build.gradle no longer has the template's signing blocks");
  }
  const withSetup = `${buildGradle.slice(0, androidBlock + 1)}${SIGNING_SETUP}${buildGradle.slice(androidBlock + 1)}`;
  const signed = withSetup
    .replace(debugConfig, `$1${RELEASE_SIGNING_CONFIG}`)
    .replace(releaseSigning, "$1            signingConfig nemuHasUploadKey ? signingConfigs.release : signingConfigs.debug\n");
  const base = signed.endsWith("\n") ? signed : `${signed}\n`;
  return `${base}${BUNDLE_GATE}`;
}

function withAndroidRelease(config, env = process.env) {
  if (env.NEMU_BUILD_NUMBER) {
    config.android = { ...config.android, versionCode: androidVersionCode(env.NEMU_BUILD_NUMBER) };
  }
  return withAppBuildGradle(config, (gradleConfig) => {
    gradleConfig.modResults.contents = applyReleaseSigning(gradleConfig.modResults.contents);
    return gradleConfig;
  });
}

module.exports = withAndroidRelease;
module.exports.androidVersionCode = androidVersionCode;
module.exports.applyReleaseSigning = applyReleaseSigning;
