# Stage Framework Android APK

This folder wraps the Stage Framework web app in a native Android WebView (`com.samplatypus.stageframework`, `minSdk 26`, `targetSdk 35`) with two runtime modes:

1. **Bundled Offline UI (default)** — loads the built Vite bundle (`dist/`) directly from `assets/www/` via `WebViewAssetLoader`, with built-in offline fallbacks.
2. **Local Server Mode** — connects to a running Stage Framework server (`server.ts`) so `/api/mcp`, `/api/llama/*`, `/api/audio/kokoro`, and `/api/launch-status` work live.

Tap the translucent **gear icon** (bottom-right, draggable anywhere on screen) to switch modes, enter your server URL, or test connectivity. If a local server is unreachable, the app offers one-tap buttons to retry, edit the URL, or fall back to the bundled offline UI.

## Permissions
- `INTERNET` and `ACCESS_NETWORK_STATE` (with cleartext HTTP enabled for local/LAN servers)
- `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS` (for microphone input / dictation)

## Build in GitHub Actions
Push to `main` or manually run **Actions → Build Android APK → Run workflow**, then download the **`StageFramework-apk`** artifact (`StageFramework.apk`).

## Build locally
```bash
npm install --legacy-peer-deps
npm run build
rm -rf android/app/src/main/assets/www
mkdir -p android/app/src/main/assets/www
cp -r dist/. android/app/src/main/assets/www/
cd android
./gradlew assembleDebug
```
The output APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.

## Connecting to a local server
- **Over Wi-Fi / LAN:** Run Stage Framework on your PC and enter `http://<PC-LAN-IP>:3000` in the gear menu (ensure your firewall allows port `3000`).
- **Over USB (`adb`):** Run `adb reverse tcp:3000 tcp:3000` and enter `http://localhost:3000`.
