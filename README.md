# Hawa Sitar

A sitar made of air. Pinch strings out of nothing, flick them to play a raga, and rangoli blooms where you pluck.

**Play it:** https://thakurtpr.github.io/air-strings/

- **Ragas:** Bhairav, Sarang, Yaman, Bhupali and Malkauns. The page opens on the one for your time of day
- **Notes:** written in Devanagari sargam. String length picks the note, always inside the raga
- **Meend:** hold the end of a ringing string and stretch it to slide the pitch
- **Sound:** sitar tone, sympathetic strings and tanpura are all computed in the browser, no samples
- **Record:** saves a clean vertical video with the sound

## Run
Browsers only give the camera to https or localhost:

    python3 -m http.server 8000

## Credits
Hand tracking is Google MediaPipe Hands (`vendor/`, from npm `@mediapipe/hands`, Apache 2.0).
The idea of pulling strings out of the air comes from [@yurii17k](https://www.instagram.com/yurii17k/). The first version of this project is at [commit 161f2b8](https://github.com/thakurtpr/air-strings/tree/161f2b8).

## Changing things
Settings are at the top of `app.js`. The big files in `vendor/` are gzipped and cached by the page: if you change one, update its size in `FILES`, raise `VERSION`, and raise `app.js?v=` in `index.html`.
