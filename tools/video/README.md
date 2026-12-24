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

## The main film (`main/`, 2560x1440, 60 fps, 2 minutes)

The film for the website, directories and YouTube: a made-up pottery studio gets a site, changes
it, sets a rule and takes a booking. The screens are the real product, photographed by
`capture.ts`; the pottery is rendered in Blender; music and sounds are made by `music.py`.

```sh
pip install bpy pillow                              # Blender as a Python module, no GPU needed
python main/clay/stills.py hero 1 48                # photos of the demo site: hero, mug, bowl, vase
python main/clay/wheel.py OUT 1600 8 0-254:2        # clay on the wheel, about 16 s a frame on 4 cores
python main/clay/finished.py OUT 2560 40 254        # the same shot with the glazed vase (art/end.jpg)
pnpm dlx vite-node@3.2.4 tools/video/main/capture.ts  # from the repository root, after a web build
python main/prepare.py                              # cuts shots/ into art/
python long/tts.py main --models DIR                # voice, lines in long/main.json
cd main && node render.mjs cues.json --cues && python music.py ../out/main
node render.mjs /tmp/s --stills 3,26,47             # look at single moments first
node render.mjs film.mp4                            # picture; add out/main/mix.wav with ffmpeg
```

`art/wheel/0001.jpg…` are the wheel frames brought to 60 fps with ffmpeg `minterpolate`.
Everything in `film.js` is a function of time. Cuts fall on bars of the music (2.4 s).

## "Bring the website you have" (`move/`, 2560x1440, 60 fps, 116 s)

A made-up watch repair shop moves its site from 2012 with Transplant, gets a new look by a request,
changes its hours once and answers with a quote. The old site and the shop are invented
(`move/pages.ts`); the move itself is the real extension, run locally by `capture.ts` against a
fake outside world. The watch is modelled and rendered in Blender. Helpers of both films live in
`main/stage.js`, the music in `move/score.py`.

```sh
python move/watch/movement.py run loop balance 1440 10 0-119        # the balance wheel, a 2 s loop
python move/watch/movement.py still wide wide 2560 20 key rim soft low   # one picture per lamp
python move/watch/movement.py still bal balance 2560 16 key rim soft low
DSF=3 pnpm dlx vite-node@3.2.4 tools/video/move/capture.ts          # from the repository root
python move/prepare.py RENDERS_DIR                                  # cuts shots/ into art/
python long/tts.py move --models DIR
cd main && node render.mjs ../move/cues.json --cues --film ../move && python music.py ../out/move ../move
node render.mjs film.mp4 --film ../move --to 116
```

## "The light stays on" (`night/`, 2560x1440, 60 fps, 117.5 s)

A made-up boat operator with a site in two languages takes a booking while the owner sleeps. The
business is invented (`night/pages.ts`); the booking is the real extension: `capture.ts` sets it up
through the agent's tool, books as a guest in Czech, confirms from the email, closes a day and
cancels a trip, and photographs every step. The lens and the island are rendered in Blender.

```sh
python night/light/optic.py run RENDERS_DIR/loop room 1440 10 0-299:2        # the lens, a 5 s loop
sh night/light/between.sh RENDERS_DIR/loop                                   # the frames between
python night/light/island.py RENDERS_DIR/wide-dusk.jpg wide 2560 20 dusk     # also night, asleep, dawn
DSF=3 pnpm dlx vite-node@3.2.4 tools/video/night/capture.ts                  # from the repository root
python night/prepare.py RENDERS_DIR
python long/tts.py night --models DIR
cd main && node render.mjs ../night/cues.json --cues --film ../night && python music.py ../out/night ../night
node render.mjs film.mp4 --film ../night --to 117.5
```
