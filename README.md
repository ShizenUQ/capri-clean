# CapriCore for Android — build 1 (main page)

Port of CapriCore 1.4.3 (GPL-3.0). The interface is the source's own HTML/CSS/JS
(styles.css, cyberpunk.css, Exo 2, the animation director and sprite modules),
hosted in a WebView. Only the layout variables are changed for a phone
(`app/src/main/assets/web/mobile.css`).

## What this build has
- Main page: header, toolbar, subtitle box, Capri frame, composer, history and settings sheets.
- Sprite catalogue loader + the source's animation director (runs with the Capri art pack).
- No AI yet: sending a message shows a placeholder. API providers are build 2.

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
