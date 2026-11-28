# Game Switcher

Tray + library app for your Steam, Epic, GOG, Xbox (and more) games: one-click switching with close / suspend / keep-open, play stats, collections, launch profiles, and a quick-switcher hotkey (Ctrl+Alt+G).

## Install
Download **Game-Switcher-Setup-x.y.z.exe** from the [latest release](https://github.com/linuxenabled-commits/game-switcher/releases/latest) and run it (per-user install, no admin needed). The app checks for new versions itself and offers a one-click update. The installer is unsigned, so Windows SmartScreen may warn once: choose *More info -> Run anyway*.

## Run from source
```
npm install
npm start
```
(If Electron's `node_modules/electron/dist` is empty, run `node node_modules/electron/install.js`.)

## Publish a new version
1. Bump `version` in `package.json`, commit, push.
2. `git tag vX.Y.Z && git push origin vX.Y.Z`
3. GitHub Actions builds the installer and publishes the release; installed copies offer the update.

## Data
Settings, sessions and logs live in `%APPDATA%/game-switcher` and survive updates. Add an empty `portable.flag` next to the exe for a fully portable profile.
