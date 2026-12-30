# Apps nativas

La misma app web (`apps/web/dist`) se empaqueta para cada sistema:

| Sistema               | Herramienta | Carpeta                  | Resultado                          |
| --------------------- | ----------- | ------------------------ | ---------------------------------- |
| Android               | Capacitor 9 | `apps/web/android`       | APK / AAB                          |
| iOS                   | Capacitor 9 | `apps/web/ios`           | App de Xcode (solo en un Mac)      |
| Windows, macOS, Linux | Tauri 2     | `apps/web/src-tauri`     | Instalador `.exe`/`.msi`, `.dmg`, `.deb`/`.rpm`/`.AppImage` |

Identificador de la app en todos: `app.cuaderno.notas`.

## Permisos (micrófono, cámara y reconocimiento de voz)

Se piden de forma nativa la primera vez que se usan (dictar, grabar una nota de voz o tomar una foto).

| Sistema | Dónde se declaran | Qué muestra |
| ------- | ----------------- | ----------- |
| Android | `android/app/src/main/AndroidManifest.xml`: `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `CAMERA` y la consulta del servicio de reconocimiento de voz | Diálogo de permisos de Android |
| iOS | `ios/App/App/Info.plist`: `NSMicrophoneUsageDescription`, `NSSpeechRecognitionUsageDescription`, `NSCameraUsageDescription`, `NSPhotoLibraryUsageDescription` | Diálogos de iOS con esos textos |
| macOS | `src-tauri/Info.plist` (micrófono y cámara) y `src-tauri/Entitlements.plist` | Diálogos de macOS |
| Windows | WebView2 pregunta al usar el micrófono o la cámara | Ventana de permiso de WebView2 |
| Linux | `src-tauri/src/lib.rs` activa `getUserMedia` en WebKitGTK y acepta las solicitudes de la app | — |

## Dictado según el sistema

Las vistas web de las apps no traen Web Speech API, así que el dictado usa:

- **Android e iOS:** el reconocedor del sistema (plugin `@capacitor-community/speech-recognition`), con texto provisional y escucha continua.
- **Navegador (PWA):** Web Speech API como antes.
- **Escritorio (Tauri) y navegadores sin Web Speech:** graba y transcribe con el servidor (Whisper). Hace falta entrar a la cuenta (Sincronizar). El texto aparece al detener.

## Servidor desde el celular

La app nativa no ve `localhost` del PC. En la app: **Sincronizar → Servidor** = `http://<IP-del-PC>:8000`, y levanta docker-compose con `S3_PUBLIC_ENDPOINT=http://<IP-del-PC>:9000`. Android e iOS permiten `http` en la red local para desarrollo (`usesCleartextTraffic`, `allowMixedContent`, `NSAllowsLocalNetworking`); en producción usa `https` y quita esas opciones.

## Compilar

Desde la raíz del repositorio:

```sh
npm run app:sync      # compila la web y la copia a android/ e ios/
npm run app:android   # APK de depuración: apps/web/android/app/build/outputs/apk/debug/app-debug.apk
npm run app:desktop   # instaladores de escritorio en apps/web/src-tauri/target/release/bundle/
```

Requisitos:

- **Android:** JDK 21 y Android SDK (plataforma 37, build-tools 37). `ANDROID_HOME` apuntando al SDK.
- **iOS:** un Mac con Xcode 16+. `npx cap sync ios` (en Windows necesita el Modo de desarrollador para crear enlaces simbólicos; si no, se hace en el Mac) y luego `npx cap open ios`.
- **Escritorio:** Rust estable. En Windows, Visual Studio Build Tools con C++; en macOS, Xcode Command Line Tools; en Linux, `libwebkit2gtk-4.1-dev`, `libsoup-3.0-dev` y los paquetes de la [guía de Tauri](https://tauri.app/start/prerequisites/). Cada sistema compila sus propios instaladores.
  Desde Windows o macOS, los paquetes de Linux (`.deb` y `.AppImage`) se pueden compilar con Docker:

  ```sh
  docker build -f docker/tauri-linux/Dockerfile -o out/linux .
  ```

## Verificar dentro de la app

`apps/web/scripts/native-check.mjs` se conecta a la vista web de la app y prueba el arrastre de notas, el apilado, el lápiz con presión y el inicio del dictado:

```sh
# Android (emulador o celular con depuración USB)
adb forward tcp:9222 localabstract:webview_devtools_remote_$(adb shell pidof app.cuaderno.notas)
node apps/web/scripts/native-check.mjs http://127.0.0.1:9222 touch

# Windows (Tauri)
set WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222
"apps/web/src-tauri/target/release/cuaderno.exe"
node apps/web/scripts/native-check.mjs http://127.0.0.1:9222 mouse
```
