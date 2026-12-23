# Short videos (TikTok, 1080x1920, 30 fps)

Every screen is the real product: `capture.ts` runs the built Worker in Miniflare with a made-up
bakery and photographs it. `render.mjs` animates those pictures. No music: add it in TikTok.

```sh
pnpm install && pnpm --filter @eolian/web build
pnpm dlx vite-node@3.2.4 tools/video/capture.ts      # fills shots/ and fonts/
cd tools/video && mkdir -p out
node render.mjs videos/01-say-it.mjs out/01.mp4      # needs ffmpeg and playwright
node render.mjs videos/01-say-it.mjs out/s --stills 1,7,20   # check single moments first
```

A new video is a new file in `videos/`: scenes with a title, screen pictures, camera keyframes,
finger taps and labels. `engine.js` holds the look and the motion. Show only what is deployed.
Keep key things above y=1500, where TikTok puts its caption.
