# yeye.ar

WebAR for Yeimy Sanchez's paintings. A visitor scans the QR code next to a
painting, the page opens the phone camera, recognises the canvas and plays
animated layers on top of it.

Built with [A-Frame](https://aframe.io) 1.8 and
[MindAR](https://github.com/hiukim/mind-ar-js) 1.2.5, loaded from a CDN.
There is no build step: it's a static site.

## Layout

```
index.html                  gallery page listing the artworks
player/                     shared code used by every artwork
  player.js                 reads manifest.json and builds the AR scene
  player.css
  components/
    chroma-key.js           makes a colour in a video transparent (e.g. magenta)
    depth-parallax.js       moves layers slightly with the viewer, by depth (z)
    tracking-stabilizer.js  smooths tracking jitter when the phone is close
ar/<slug>/                  one folder per artwork; its URL is /ar/<slug>/
  index.html                tiny page that loads ../../player/ (same for all)
  manifest.json             everything specific to this artwork
  manifest.stg.json         optional, used with ?stg (see Staging)
  target.mind               compiled MindAR image target of the painting
  assets/                   images, videos and audio for the layers
```

QR codes point at `/ar/<slug>/index.html`, so never rename an artwork folder
that already has a printed QR code.

## Run locally

```bash
npx serve .            # or: python3 -m http.server 8080
```

The camera only works over HTTPS (or `localhost`), so to try it on a phone use
GitHub Pages or a tunnel such as `npx localtunnel` / `ngrok`.

## Adding an artwork

1. Copy `ar/paramo/index.html` to `ar/<slug>/index.html` (no changes needed).
2. Compile a photo or scan of the painting into `ar/<slug>/target.mind` with the
   [MindAR image compiler](https://hiukim.github.io/mind-ar-js-doc/tools/compile).
3. Put the layer files in `ar/<slug>/assets/` and write `ar/<slug>/manifest.json`.
4. Add a card for it in the root `index.html`.

## manifest.json

```jsonc
{
  "title": "Paramo",                       // page title and loading text
  "version": "2026-12-12",                 // change it whenever assets change,
                                           // so phones re-download them
  "target": "target.mind",                 // optional, this is the default
  "instagram": { "url": "...", "label": "yeye" },          // optional link
  "audio": { "src": "assets/river.mp3", "volume": 0.3 },   // optional ambient loop
  "mindar":     { "filterMinCF": 0.001 },  // optional MindAR tuning
  "stabilizer": { "wobbleThreshold": 0.008 },              // optional
  "parallax":   { "depthScale": 0.3 },     // optional, for all layers
  "reveal": { "duration": 2.2, "hold": 0.5, "glow": { "height": 0.41 } },
                                           // optional opening: layers start flat on
                                           // the painting, then spread into depth with
                                           // a light sweep (glow height = painting h/w)
  "overlays": [
    {
      "id": "bush-video",
      "url": { "mp4": "assets/bush.mp4" }, // or png / jpg / gif / webp / webm
      "position": [0, -0.2, 0.4],          // x, y, z
      "scale": [1.1625, 0.805, 1],         // width, height, 1
      "opacity": 0.9,
      "chroma": {                          // optional, videos only
        "color": "#FF00FF",                // colour made transparent
        "threshold": 0.7,
        "smoothing": 0,
        "backgroundMask": [1.1625, 1.5]    // optional: fade out outside this w,h
      },
      "alphaTest": 0.3,                    // optional, images: skip pixels below this
                                           // alpha so overlapping cut-outs at different
                                           // depths don't punch holes in each other
      "motion": { "type": "sway", "x": 0.015, "period": 6, "phase": 0.3 },
                                           // optional looping movement: "sway" (x/y
                                           // amplitude) or "circle" (radius, direction
                                           // 1/-1); painting widths, seconds, phase 0-1
                                           // "scale": 0.01 also swells it by 1% (breathing)
                                           // "twinkle": 0.6 dims it by up to 60% (stars)
                                           // "flare": 0.08 widens it along its own x by
                                           // up to 8%, never narrower (nostrils)
      "rotation": -42.2,                   // optional, degrees around the viewing axis
      "wave": { "amp": 0.006, "period": 7, "freq": 3 },
                                           // optional slow wave through the layer (hair
                                           // drifting in water); fades out at its borders
      "tap": { "type": "ripple" },          // optional tap reaction: "ripple" (rings on
                                           // the water; size, rings, color) or "dart"
                                           // (shoots sideways and drifts back; distance)
      "material": "depthWrite: false",     // optional extra A-Frame material settings
      "revealFade": true,                  // optional: fade in during the opening reveal
      "occluder": true,                    // optional: draw nothing but hide what is
                                           // behind (e.g. a frame around the canvas)
      "parallax": { "depthScale": 0.2 }    // optional, overrides for this layer
    }
  ]
}
```

Units: the painting is 1.0 wide and centred on 0,0; y goes up. A painting with
an aspect ratio of 2:1 therefore spans x from -0.5 to 0.5 and y from -0.25 to
0.25. `z` is the layer's distance in front of the canvas and drives the
parallax. Defaults for `mindar`, `stabilizer` and `parallax` are at the top of
`player/player.js`.

Videos play muted, looped and inline. Keep images ≤ 2048 px on the long edge
(phones can't use bigger textures anyway) and compress videos (ffmpeg) before
committing.

## Staging

Open `/ar/<slug>/?stg` to load `manifest.stg.json` instead of `manifest.json`.
Try changes there on a phone, then copy them into `manifest.json` when happy.

## Deployment

Any static host works (e.g. GitHub Pages from `main`): upload the repository as is.

## License

MIT, see [`LICENSE`](./LICENSE).
