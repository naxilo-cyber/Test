# Solo Levelling, the running app

An Android app that turns a runner's own Strava history into a Solo Levelling-style status window: rank, level,
stats, quests, shadow army and gates. It is a fan project with its own artwork. The app icon and the shadows were made
with OpenAI's image model, the rest is drawn in code. It is not connected with Strava or with the makers of the series.

The app talks only to Strava, directly from the phone, with the runner's own API key, which Strava gives to its
subscribers. The key, the sign-in and the activities stay in the app's private storage. Nothing goes to any other
server.

## Build

    apt install aapt apksigner zipalign      # Debian or Ubuntu, plus Java 17 or newer and curl
    ./build.sh                               # makes build/solo-levelling.apk

The first build makes a signing key in `signing/`. Keep it: Android only installs an update that carries the same
signature. Neither `signing/` nor `build/` belongs in the repository.

## Test

    node test/scenarios.js                   # needs Playwright with Chromium

This plays sign-in, syncing, limits, faults and the screens through on a stand-in Strava with made-up runs.
`build.sh` also tests the Java classes that need no phone.

## What is where

| Folder | Holds |
|---|---|
| `web/` | The screens. `strava.js` signs in and syncs, `rules.js` turns activities into the game's numbers, `core.js` fills the page, `draw.js` draws, `app.js` ties them together, `phone.js` is the way to the phone |
| `android/` | The Android side: one screen that shows `web/`, private storage, and requests that can only reach strava.com |
| `art/` | The pictures behind the app icon and the shadows, and `make.py`, which cuts them to size. `runner.webp` is a second app icon that is not in use |
| `test/` | The stand-in Strava, the made-up runs and the scenarios |

Licences of the fonts and of D3 are in `web/licences.txt`.
