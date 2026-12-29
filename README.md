# Air strings

Pinch with both hands to pull a string, let go to leave it in the air, flick it with a fingertip to play.

**Play it:** https://thakurtpr.github.io/air-strings/

## Run
Browsers only give the camera to https or localhost, so serve the folder:

    python3 -m http.server 8000

Then open http://localhost:8000 in Chrome. To put it online, upload the folder to any static https host.

## How it works
- Tracking: Google MediaPipe Hands, 21 points per hand, all in the browser (`vendor/`, from npm `@mediapipe/hands`, Apache 2.0)
- Notes: 24, from C D E♭ G A♭, C2 to G6. String length picks the note
- Sound: Karplus-Strong synthesis through the Web Audio API, no samples
- Graphics: Canvas 2D

Pinch, flick and colour settings are at the top of `app.js`.

The light tracking model is used so it starts fast on phones. The big files in `vendor/` are gzipped, `app.js` unpacks them and keeps them in the browser's cache storage. If you change one, update its size in `FILES`, raise `VERSION`, and raise `app.js?v=` in `index.html`.
