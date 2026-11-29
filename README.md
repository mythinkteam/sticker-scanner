# Sticker Scanner

A mobile web app (installable PWA) that uses the phone's **front camera** to recognise your 40 stickers
(4 colours × 10 shapes), shows the result with its RFID tag IDs, and **reads the sticker type aloud**.

Everything runs on the phone. No server, no cloud, no internet needed after the first load.

## Put it on your phone

Browsers only allow camera access on **https://** pages (or `localhost`), so the folder has to be hosted somewhere with https.
Any static host works. Two easy options:

1. **Netlify Drop** (no account needed to try): go to https://app.netlify.com/drop and drag this whole folder onto the page.
   Open the link it gives you on your phone.
2. **GitHub Pages**: push this folder to a repo, then turn on Settings → Pages.

**Light matters most.** The front camera has no flash, so the app turns the screen white (sun button, on by default)
to light the sticker like a ring light. Turn the phone's brightness all the way up, and don't hold the sticker up
against a bright window or ceiling light, because the camera then sees only a dark silhouette.

Then on the phone:
- Tap **Start scanning** and allow camera access.
- Hold a sticker inside the white corner frame, flat and facing the camera, about 15–30 cm away.
- When it gets a steady read, the frame turns the sticker's colour and it says e.g. "blue lightning bolt".
- **Add to Home Screen** (Safari share menu, or Chrome ⋮ menu) to install it like an app. It then works offline.

**Testing on the PC:** run `python -m http.server 8000` in this folder and open http://localhost:8000 in Chrome.
You can also use **Or test with a photo** on the start screen to try a picture instead of the camera.

## Buttons
- Speaker icon: turn spoken results on or off.
- Camera icon: switch between front and back camera.
- Tap the result card to hear it again.
- "What the scanner sees" shows the colour mask and the shape it found, plus the top 3 shape matches. Useful if a read is wrong.

## How the recognition works (`classifier.js`)
1. It finds the white drawing first: a bright region ringed by a dark outline. This holds up even when the
   camera shifts colours (white paper often reads light blue, yellow reads orange) or glare washes part of the outline out.
2. The sticker colour is read from the band just outside the outline. Each of the 4 colours is a wide family
   (anything orange-to-yellow is yellow, teal-to-green is green). Pale glare is ignored and only strongly coloured pixels vote.
3. The shape is matched by outline profile, number of holes (donut 1, infinity 2), convexity, squareness and elongation.
   None of these change when the sticker is rotated or mirrored. It's compared against ~1,000 templates built from your sticker images.
4. It locks on instantly from a single confident frame (or two good frames that agree). On your recordings that was the first frame the sticker appeared in.

Tested on frames from your own phone recording, it reads the sticker correctly in almost every frame where the whole drawing is in view and in focus.

## Files
| File | What it is |
|---|---|
| `index.html` | The app: camera, overlay, result card, voice, history |
| `classifier.js` | The computer-vision code (plain JavaScript, no libraries) |
| `worker.js` | Runs the detector in the background so every camera frame can be checked |
| `data.js` | Sticker thumbnails, the RFID map from `rfid_map.txt`, and the shape templates |
| `manifest.webmanifest`, `sw.js`, `icon-*.png` | Home-screen install and offline support |

If you change any file, bump `VERSION` in `sw.js` so installed copies pick up the update.

## Tuning
- If it can't see a colour in dim light, lower `minSat` / `minVal` in `DEFAULTS` at the top of `classifier.js`.
- Colour families are set in `hueBin()` in `classifier.js` if a colour ever lands in the wrong family.
- Shape names match `rfid_map.txt`: the `LIGHT` images are called `BOLT`.

## Making it a store app (optional)
To ship it as a real Android/iOS app, wrap this folder with Capacitor (https://capacitorjs.com):
`npm i @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios`, `npx cap init`, set `webDir` to this folder,
then `npx cap add android` / `npx cap add ios`. Add the camera permission (`android.permission.CAMERA` on Android,
`NSCameraUsageDescription` on iOS).
