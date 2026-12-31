# Aurora Harp

A harp made of light. Pinch strings out of the air, pluck them, and send up the northern lights.

**Play it:** https://thakurtpr.github.io/air-strings/

- **Hands** become constellations
- **Plucks** raise a curtain of aurora from the string
- **Your melody** draws its own constellation: each note flies up and becomes a star, higher notes sit higher
- **Skies:** Northern, Dawn, Deep and Dream. Colours only, the sound is the same in all of them
- **Sound** is Karplus-Strong plucked strings, computed in the browser with no samples. 24 notes from C D E♭ G A♭
- **Record** saves a clean vertical video with the sound

## Run
Browsers only give the camera to https or localhost:

    python3 -m http.server 8000

## Credits
Hand tracking is Google MediaPipe Hands (`vendor/`, from npm `@mediapipe/hands`, Apache 2.0).
The idea of pulling strings out of the air comes from [@yurii17k](https://www.instagram.com/yurii17k/).
Earlier versions: [Air Strings](https://github.com/thakurtpr/air-strings/tree/161f2b8) and [Hawa Sitar](https://github.com/thakurtpr/air-strings/tree/14986e2).

## Changing things
Settings are at the top of `app.js`. The big files in `vendor/` are gzipped and cached by the page: if you change one, update its size in `FILES`, raise `VERSION`, and raise `app.js?v=` in `index.html`.
