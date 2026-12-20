[![Gullp!](docs/media/banner.png)](https://hazzjc.github.io/gullp/)

# Gullp!

Gullp! is a free Windows app that compresses videos to fit Discord's upload limits. It runs locally with FFmpeg bundled in. macOS support is in progress, and there's a [project page](https://hazzjc.github.io/gullp/) with a higher-res demo.

**[Download the latest Windows build](https://github.com/HazzJC/gullp/releases/latest)** (v1.1.0, [release notes](https://github.com/HazzJC/gullp/releases/tag/v1.1.0)).

![Gullp! demo](docs/media/demo.gif)

[Watch the full MP4](docs/media/demo.mp4)

## What it does

- Fits clips to 10 MB, 50 MB, 500 MB, or a custom size. If an export lands slightly over the limit, it re-encodes a bit smaller automatically. A clip that already fits, with no crop, cuts or effects, is copied untouched in a second.
- Picks resolution, bitrate and frame rate for you, including smooth 60 fps when the budget allows. Or use a preset (Balanced, Gameplay 60fps, Meme GIF, Voice clip) or a quality level instead of a size.
- Trim the start and end, cut up to 50 middle sections, crop, change speed from 0.5× to 4×, add fades and auto captions, or split a long recording into multiple parts.
- Find downtime (quiet or frozen stretches) and Find highlights (loud moments) help you jump straight to the parts worth keeping.
- Pick which audio tracks to keep, adjust their volume, mix them down, or normalize loudness. Useful for OBS and ShadowPlay clips that record game audio and your mic on separate tracks.
- Render a short preview before committing to a full export. You can compare before and after with a divider slider, zoom in up to 8x, hold `B` to flash the original, step frame by frame, and check the 0-100 quality score. The Before side is frame-matched to the preview, so it stays in sync through cuts and speed changes.
- Drag the finished clip into Discord, copy it to your clipboard (`Ctrl+V` into chat), or save it to a folder.
- Point Gullp! at your recordings folders (OBS, ShadowPlay, Medal and SteelSeries are found automatically) and new clips show up in an inbox bar. Compress them one at a time, or all at once. You can also drop several videos to batch compress them.
- Switch between a day and night harbour with animated seagulls, crabs, skipping fish and an aurora after dark.

## Screenshots

<table>
  <tr>
    <td width="50%">
      <img src="docs/media/harbour-day.png" alt="Day harbour landing screen" />
      <br /><sub>Day harbour</sub>
    </td>
    <td width="50%">
      <img src="docs/media/harbour-night.png" alt="Night harbour landing screen" />
      <br /><sub>Night harbour</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/media/editor-night.png" alt="Video editor with timeline and size estimate" />
      <br /><sub>Editor</sub>
    </td>
    <td width="50%">
      <img src="docs/media/compare-night.png" alt="Before and after comparison slider" />
      <br /><sub>Before/after compare</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/media/export-ready.png" alt="Ready to share screen" width="72%" /><br />
  <sub>Export</sub>
</p>

## Running and building

If you have a packaged Windows build, open `release\Gullp\Gullp.exe` and keep the rest of the folder beside it. FFmpeg 9.1 is bundled in `resources\ffmpeg`. If it's missing, Gullp! looks for `ffmpeg` on your PATH.

To build from source, you need Node.js 24+ on Windows. The first run downloads FFmpeg 9.1 into `vendor/ffmpeg` and checks its SHA-256 hash.

```powershell
npm.cmd ci
npm.cmd start              # build and open Gullp!
npm.cmd test               # engine tests
npm.cmd run test:ui        # desktop UI tests
npm.cmd run package        # build Windows folder in release\Gullp
node tests/desktop.cjs --packaged
npm.cmd run capture        # refresh README/site screenshots, banner and demo
```

Download FFmpeg directly or for macOS:

```powershell
npm.cmd run ffmpeg
npm.cmd run ffmpeg -- --target darwin-arm64   # or darwin-x64 (untested)
```

Re-render the 3D seagull animations with Blender 5:

```powershell
blender -b --factory-startup -P scripts/crew.py -- wave sleep snip scan press shine fly listen cheer deliver
node scripts/atlas.mjs
```

A few useful editor shortcuts: `I` and `O` set start/end, `←`/`→` step 1 second (`Shift` for 1 frame), and in Compare, holding `B` shows the original while `←`/`→` step one frame.

## Codecs and hardware

The default is H.264/AAC in MP4, which plays everywhere in Discord. If you want smaller files or a GIF, open Advanced controls.

| Codec | Container | Audio | Notes |
| --- | --- | --- | --- |
| H.264 (default) | MP4 | AAC | Works everywhere in Discord |
| HEVC | MP4 | AAC | Smaller files, some browsers and older PCs can't play it |
| AV1 | MP4 | AAC | Smallest files, older phones and PCs may not play it |
| VP9 | WebM | Opus | Smaller WebM for browsers and desktop |
| GIF | GIF | None | Silent looping clip |

On startup, Gullp! tests which encoders your machine supports and picks dedicated GPU first, then integrated GPU, then CPU. You can change this in Settings > Encoder. GPU encoding is much faster, while 2-pass CPU encoding can keep slightly sharper detail at very small file sizes. If a GPU encoder refuses a clip (for example, a very narrow crop), Gullp! falls back to CPU and tells you.

| Hardware | Encoder | Codecs |
| --- | --- | --- |
| NVIDIA | NVENC | H.264, HEVC, AV1 (RTX 40+) |
| AMD | AMF (including Ryzen iGPU) | H.264, HEVC, AV1 (RX 7000+) |
| Intel | Quick Sync (iGPU and Arc) | H.264, HEVC, VP9, AV1 (Arc+) |
| macOS | VideoToolbox | H.264, HEVC |
| Windows fallback | Media Foundation (opt-in) | H.264, HEVC |
| CPU | x264, x265, SVT-AV1, libvpx | All |

Gullp! accepts MP4, MOV, MKV, WebM, AVI, WMV, and MPEG files. It keeps the main video track and whichever audio tracks you tick. Auto mode uses 60 fps when the budget allows it at the same resolution, otherwise 30 fps, and scales resolution down when needed. If the preview player can't decode a format directly, Gullp! makes a temporary viewing copy in the background (you can trim and export while it's made) and deletes it when you close the clip or quit. Previews and final exports always use your original file.

## License and credits

- Bundled FFmpeg is GPL-licensed: [Gyan's full shared build](https://github.com/GyanD/codexffmpeg) on Windows and [Martin Riedl's static builds](https://ffmpeg.martin-riedl.de) on macOS. `LICENSE.txt` and `SOURCE.txt` ship beside the binaries. Sharing Gullp! publicly means following FFmpeg's GPL terms.
- Sample video: [flower.mp4](https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4) from MDN's CC0 video examples.
- Font: [DM Sans](https://fonts.google.com/specimen/DM+Sans) under the SIL Open Font License.
- Seagull crew: original low-poly models and animations using [Low-poly Seagull by anadaren](https://sketchfab.com/3d-models/7f16c26621d4475a8ae4e2603286a3e1) as reference. The harbour artwork and app logo are original SVGs.
