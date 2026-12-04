import { expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');
const appVersion = JSON.parse(read('package.json')).version as string;
const [versionMajor, versionMinor, versionPatch] = appVersion.split('.').map(Number);
const androidVersionCode = versionMajor * 10_000 + versionMinor * 100 + versionPatch;
const manifest = read('android/app/src/main/AndroidManifest.xml');
const buildGradle = read('android/app/build.gradle');
const activity = read('android/app/src/main/java/com/lanyaomedia/xmt/MainActivity.java');
const capacitorConfig = read('capacitor.config.ts');
const runtime = read('src/platform/runtime.ts');
const debugManifest = read('android/app/src/debug/AndroidManifest.xml');
const secureCredential = read('android/app/src/main/java/com/lanyaomedia/xmt/SecureCredentialPlugin.java');
const deepLinks = JSON.parse(read('shared/mobile-deep-links.json')) as Array<{ host: string }>;

test('Android runtime stays versioned, secure, and protected by native auth contracts', () => {
  expect(capacitorConfig).toMatch(/appId:\s*'com\.lanyaomedia\.xmt'/);
  expect(buildGradle).toMatch(new RegExp(`versionCode\\s+${androidVersionCode}`));
  expect(buildGradle).toMatch(new RegExp(`versionName\\s+"${appVersion.replaceAll('.', '\\.')}"`));
  expect(manifest).toMatch(/android:usesCleartextTraffic="false"/);
  expect(manifest).toMatch(/android:allowBackup="false"/);
  expect(debugManifest).toMatch(/android:usesCleartextTraffic="true"/);
  expect(debugManifest).toMatch(/tools:replace="android:usesCleartextTraffic"/);
  expect(runtime).toMatch(/VITE_ANDROID_ALLOW_CLEARTEXT/);
  expect(runtime).toMatch(/getNativeEndpointConfigurationError/);
  expect(runtime).toMatch(/NativeEndpointConfigurationError/);
  expect(read('src/pages/Login.tsx')).toMatch(/getNativeEndpointConfigurationError/);

  const errorBoundary = read('src/components/ErrorBoundary.tsx');
  expect(errorBoundary).toMatch(/window\.location\.reload/);
  expect(errorBoundary).toMatch(/复制诊断信息/);
  expect(errorBoundary).toMatch(/import\.meta\.env\.DEV/);
  const layout = read('src/components/Layout.tsx');
  expect(layout).toMatch(/StatusBar\.setStyle/);
  expect(layout).toMatch(/StatusBar\.setBackgroundColor/);
  const app = read('src/App.tsx');
  expect(app).toMatch(/NativeSessionBootstrap/);
  expect(app).toMatch(/installNativeAuthRuntime/);
  expect(app).toMatch(/refreshNativeSession/);
  expect(app).toMatch(/NativeSessionBootstrap>[\s\S]*<Routes>/);
  const nativeAuthRuntime = read('src/auth/native/native-auth-runtime.ts');
  expect(nativeAuthRuntime).toMatch(/createNativeAuthRuntime/);
  expect(nativeAuthRuntime).toMatch(/refreshInFlight/);
  expect(manifest).toMatch(/android:launchMode="singleTask"/);
  for (const { host } of deepLinks) {
    expect(manifest).toMatch(new RegExp(`<data android:scheme="xmt" android:host="${host}"`));
  }
  expect(activity).toMatch(/registerPlugin\(SecureCredentialPlugin\.class\)/);
  expect(secureCredential).toMatch(/KeyStore\.getInstance\("AndroidKeyStore"\)/);
  expect(secureCredential).toMatch(/KEY_ALGORITHM_AES/);
  expect(secureCredential).toMatch(/BLOCK_MODE_GCM/);
  expect(secureCredential).toMatch(/ENCRYPTION_PADDING_NONE/);
  expect(secureCredential).toMatch(/Context\.MODE_PRIVATE/);
  expect(secureCredential).toMatch(/getIV\(\).*\+\s*":"\s*\+/);
  expect(secureCredential).toMatch(/GCMParameterSpec\(128/);
});
