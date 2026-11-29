# Sticker Scanner: project notes for Claude

Handoff notes from the earlier claude.ai chat where this app was built and tuned. Read this before changing anything.

## What this is
A mobile web app (PWA) that uses the phone's **front camera** to identify the owner's stickers and read the result aloud.
- 40 stickers = 4 colours (RED, YELLOW, GREEN, BLUE) × 10 symbols (ARROW, BOLT, BONE, CIRCLE, CLOUD, DONUT, INFINITY, PLUS, SQUARE, STAR).
- Every sticker is a coloured rectangle with a **white symbol with a thick black outline** in the middle.
- Labels look like `BLUE_INFINITY`. The reference images in `..\` (the parent "Claude RFID" folder) are named e.g. `BLUELIGHT.png`. "LIGHT" = BOLT.
- `..\rfid_map.txt` maps RFID tag UIDs to labels (2 tags per sticker). It has a typo `YELLOW_ARRROW` (treated as YELLOW_ARROW) and BLUE_CLOUD listed twice. `..\sketch_may8a\` is the ESP32 + PN532 reader sketch.
- The owner's phone is **Android** (Chrome). His PC is Windows with McAfee.

## Game rule (for the future game app)
A separate game app (not built yet) will randomly call for a colour, a symbol, or an exact sticker:
- "blue": any BLUE sticker counts.
- "infinity": any colour of INFINITY counts.
- "blue infinity": only that exact sticker.
The scanner reports colour and symbol separately, so matching is `(!call.color || call.color === scan.color) && (!call.symbol || call.symbol === scan.symbol)`.

## Hosting / deploying
- Live at **https://mythinkteam.github.io/sticker-scanner/** (GitHub Pages, repo `mythinkteam/sticker-scanner`, branch `main`, root).
- To update: commit + push the changed files; Pages republishes in ~1 min. Bump `VERSION` in `sw.js` on every release. `sw.js` is network-first (cache only when offline) and the page reloads itself once when a new worker takes over; the old cache-first worker kept showing stale versions after refreshes.
- Camera needs https (or localhost). Netlify Drop hit its daily limit. A local PC server was tried, but the `.bat`/PowerShell server is killed instantly on this PC (probably McAfee), so don't rely on `Start Scanner Server.bat` / `serve.ps1`.
- **Android app (APK)**: the owner now wants it (2026-11-29), because only the native app can change the real screen brightness. `.github/workflows/android.yml` builds it with Capacitor on every push to `main` (in a separate `build/` folder: the repo's own `android/` folder clashed with `npx cap add android`, which is why the first attempt failed) and publishes https://github.com/mythinkteam/sticker-scanner/releases/latest/download/StickerScanner.apk. `android/MainActivity.java` adds `window.AndroidTTS` (speech) and `window.AndroidScreen.setBrightness(0..1, or -1 = phone default)`; in the app the auto-light drives the real backlight (range 30-100%) instead of greying the panel.

## Files
- `index.html`: UI. Top half = pure white "light panel" (lights the sticker from the screen, since front cameras have no flash); camera preview at the bottom; result shown large in the white area; history + debug view below the fold. Speaks results (speechSynthesis, or `AndroidTTS` when wrapped).
- `classifier.js`: the computer vision code (plain JS, no deps). Works in browser, worker and Node.
- `worker.js`: runs the classifier off the main thread; the app analyses frames back to back.
- `data.js`: `self.STICKER_IMAGES` (thumbnails), `self.RFID_TAGS`, `self.SHAPE_TEMPLATES_B64` (~1,000 templates, 68 bytes each).
- `sw.js`, `manifest.webmanifest`, icons: PWA install/offline.

## How detection works (and why)
Real-camera lessons from the owner's screen recordings:
- The phone's white balance is off: **white paper reads light blue** (hue ~220), **yellow reads orange/ochre** (hue ~40–50), green is dark, **red can look pinkish/magenta** (hue ~343).
- Stickers are **glossy**, and glare (including the white screen's own reflection) washes out part of the black outline, especially on yellow.
- Users hold stickers very close, so they fill the frame and the front camera's focus blurs them.
- Skin under warm light looks red-ish (sat ~0.5).

So the pipeline is **shape first, colour second**:
1. `wm = min(R,G,B)` is high only for white paper. Threshold at several levels (`0.84, 0.74, 0.62, 0.45, 0.3, 0.2` × the 97th percentile).
2. A morphological-closing "valley" mask marks thin dark lines (the black outline, even when faded by glare) and cuts them out of the bright mask.
3. Candidates = bright components with a dark ring around them (`ringStats` darkness ≥ 0.45). Touching the frame edge = "move further away".
4. If nothing whole is found, `splitThroughBridges` erodes/re-grows the mask to pinch off narrow leaks through gaps in the outline.
5. Colour = vote over the band just outside the outline, using wide hue families (`hueBin`: red ≥300 or <22, yellow <72, green <168, else blue). Only saturated pixels vote (sat ≥ 0.5, weight sat³), and red needs sat ≥ 0.66 (rejects skin).
6. Shape = rotation/mirror-invariant features (radial signature, holes (donut 1, infinity 2), solidity, rectangularity, elongation), nearest-neighbour against templates. If several candidates qualify, the best template match wins.
7. Lock rule in `index.html`: **one frame with confidence ≥ 0.75 locks instantly**, or two consecutive agreeing frames each ≥ 0.6. The owner wants an instant read while the sticker is moving, with no waiting.

Templates are built from the 40 reference PNGs plus ~1,000 synthetic augmentations (rotation, mirror, perspective, blur, noise, colour casts). If you change feature extraction, rebuild the templates (`buildTemplates` → encode to the 68-byte format → replace `SHAPE_TEMPLATES_B64` in `data.js`).

## Status / known issues
- Last phone recording (latest version, GitHub Pages): 12 different stickers, all named correctly on entry (red circle/infinity/cloud, yellow donut/bone, green square/plus/circle/cloud, blue circle/bone/cloud).
- Not yet tested on the phone: ARROW, BOLT, STAR, and some colour/shape combos.
- Weakest case: glossy yellow stickers with glare (bone was misread as infinity / donut as cloud in older tests). Tilting the sticker helps.
- Frames where the sticker fills the whole view return "Move the sticker a little further away" by design.
- Web pages cannot set screen brightness; the user turns it up manually (only the native wrapper can do it). Instead, the **auto light** loop in `index.html` (`AUTO`, `meterFrame`, `autoLight`) meters every frame (share of blown-out pixels + 97th percentile of min(R,G,B)) and on glare dims the white panel (`--lamp`, instant) and steps camera exposureCompensation down (waits ~220 ms between EV steps so it does not overshoot). Default start = **EV -0.7, panel 100%**: a simulation over all 40 stickers with screen glare read 100% from -2 to 0 EV and collapsed above ~+0.4 EV (old fixed +0.7 was in the bad zone). Debug view shows `light / EV / glare / white`. The bar-chart button in the top bar shows the same details inside the lit panel (for screen recordings; the below-the-fold box needs scrolling, which loses the light). After 1.2 s with no sticker the light resets once to the default; with no sticker in view EV is never raised past EV_START. While glare > 5% nothing locks ("Cutting glare…"), because heavy glare gave confident wrong reads (yellow bone -> donut) in simulation.

## How the owner works
Non-developer. Tests on his Android phone and sends **screen recordings** of the app. To diagnose: extract frames (ffmpeg), crop the preview region, run `StickerCV.analyze` on them, label ground truth by eye, and measure (correct / wrong / nothing, plus precision at the lock thresholds). Keep explanations short and give exact click-by-click steps.
