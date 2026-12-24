# Short videos (TikTok, 1080x1920, 30 fps)

Every screen is the real product: `capture.ts` runs the built Worker in Miniflare with a made-up
bakery and photographs it. `render.mjs` animates those pictures. No music: add it in TikTok.

```sh
pnpm install && pnpm --filter @eolian/web build
pnpm dlx vite-node@3.2.4 tools/video/capture.ts      # fills shots/ and fonts/
cd tools/video && mkdir -p out
node render.mjs videos/01-say-it.mjs out/01.mp4      # needs ffmpeg and playwright
# screens for videos 02 to 04: pnpm dlx vite-node@3.2.4 tools/video/capture-more.ts (from the root)
node render.mjs videos/01-say-it.mjs out/s --stills 1,7,20   # check single moments first
```

A new video is a new file in `videos/`: scenes with a title, screen pictures, camera keyframes,
taps and labels. A scene is a phone, a computer window, the bare website, or big words. `engine.js` holds the look and the motion. Show only what is deployed.
Keep key things above y=1500, where TikTok puts its caption.

## Voice

`voice.py` speaks the lines of `voice/<video>.json` with Kokoro-82M (Apache 2.0) on this machine and
lays them on the finished video; no outside service gets the text. `pip install kokoro-onnx
soundfile`. The models folder needs `model.onnx` (npm `kokoro-fp32{a,b,c}-shards`, parts 0 to 18
joined in order) and `voices.npz` (the `.bin` files of npm `kokoro-js`, each reshaped to
`(-1, 1, 256)` float32 and saved with `numpy.savez`). Chosen voices: `af_heart`, `am_michael`,
`bf_emma`.

## Reels (vertical, 1080x1920, 60 fps, 3D)

A step above the first short videos: a 3D phone or browser window under studio light, a moving
camera, motion blur, a finger above the glass. Everything on the screens is the real product,
driven by touch in the built Worker; the businesses are made up (`reels/sites.ts`).

```sh
npm i --prefix /tmp/three three@0.188 esbuild              # or THREE=/dir/with/node_modules
(cd apps/web && pnpm build)
node tools/video/reels/flowers.mjs                         # only for "move": grows its pictures
pnpm dlx vite-node@3.2.4 tools/video/reels/film-night.ts   # films the pages: out/reels/NAME*/
python tools/video/reels/voice.py --models DIR             # speaks reels/voice.json
node tools/video/reels/render.mjs night silent.mp4         # or: out --stills 0.5,3,9
python tools/video/reels/sound.py night silent.mp4 night.mp4
```

- `recorder.ts` films a page at exact 60 fps however slow the machine is, and saves the finger apart.
- `stage.js` is the 3D scene, `reel-NAME.js` one reel: camera, cuts, words, sound cues.
- `sound.py` makes every effect itself (no samples) and levels the mix to -14 LUFS.
- `film-move.ts` stands in for Browser Run and the old site's DNS; the copying is Transplant's own.
- Keep words and taps between y 130 and 1500: apps cover the bottom and the right edge.

## Long videos (YouTube, 1920x1080)

`long/studio.ts` uses the real product with a cursor and films it in step with the narration. Each
film is a story (`long/NAME.ts`) and its lines (`long/NAME.json`): `tour` shows publishing and
editing, `ai` shows whether AI can read a site, `paint` shows price estimates from request to
acceptance.

```sh
python long/tts.py NAME --models DIR                  # voice first: the film follows its length
pnpm dlx vite-node@3.2.4 tools/video/long/NAME.ts     # from the repository root
python long/assemble.py NAME out/NAME.mp4             # also writes .srt and chapter times
node long/thumbnail.mjs NAME out/NAME.jpg
```
