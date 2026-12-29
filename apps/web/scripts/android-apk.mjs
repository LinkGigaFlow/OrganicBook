// Compila el APK de depuración de Android (Windows, macOS o Linux).
// Requiere JDK 21 y el Android SDK (ANDROID_HOME). Uso: npm run android:apk
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const android = fileURLToPath(new URL('../android/', import.meta.url));
const gradlew = join(android, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
const r = spawnSync(gradlew, ['assembleDebug'], {
  cwd: android,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (r.status === 0) {
  console.log('\nAPK: android/app/build/outputs/apk/debug/app-debug.apk');
}
process.exit(r.status ?? 1);
