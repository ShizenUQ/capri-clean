# CapriCore for Android — build 3 (Capri on screen)

Port of CapriCore 1.4.3 (GPL-3.0). The interface is the source's own HTML/CSS/JS
(styles.css, cyberpunk.css, Exo 2, the animation director and sprite modules),
hosted in a WebView. Only the layout variables are changed for a phone
(`app/src/main/assets/web/mobile.css`).

## What this build has
- Main page: header, toolbar, subtitle box, Capri frame, composer, history and settings sheets.
- Sprite catalogue loader + the source's animation director (runs with the Capri art pack).
- Build 2: API providers (Gemini, Claude, OpenRouter, DeepSeek, Hugging Face, ProxyAPI, Custom), encrypted keys, streaming chat, Fish Audio voice that speaks sentence by sentence.

- Build 3: Capri herself (blink, look-around, moods, lip-sync from the real audio, the source's voice-effect glitch), mood tags from replies, and the avatar gallery (poses, expressions, animations, overlay clips).

## Build (no Android Studio needed)
1. In Termux, from this folder: `sh setup-repo.sh capricore-android`
2. GitHub → Actions → "Build APK" → download the `CapriCore-debug-apk` artifact.
3. Install the APK (app id `com.caprichooms.capricore.next`, installs next to your other build).

## Add Capri's art
`sh add-art.sh capri-1.0.0.tar.gz` (from the v1.4.0 release), then it pushes and rebuilds.
Large files: plain git works under 100 MB per file.

## Layout
- `app/src/main/assets/web/` — the interface
- `app/src/main/assets/capri-pack/` — Capri art pack (not included)
- `app/src/main/java/.../MainActivity.kt` — WebView host
- `.github/workflows/build-apk.yml` — CI build
