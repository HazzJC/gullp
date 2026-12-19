<p align="center">
  <a href="https://hazzjc.github.io/gullp/">
    <img src="docs/media/banner.png" alt="Gullp! Shrink videos for Discord, right on your PC" width="100%" />
  </a>
</p>

<p align="center">
  <strong>A free desktop app that shrinks videos to fit Discord's upload limits.</strong><br />
  Works on Windows (macOS in progress), stays 100% on your PC, and comes with a small crew of animated seagulls.
</p>

<p align="center">
  <a href="https://hazzjc.github.io/gullp/">Project Page</a> ·
  <a href="#see-it-in-action">Demo</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#formats-and-graphics-cards">Formats</a> ·
  <a href="#build-from-source">Build from Source</a>
</p>

---

Drop a video in, pick your Discord size limit, trim out any boring bits, check how it looks, and drag the finished clip straight into chat. Everything runs locally on your computer with FFmpeg built in, so nothing is ever uploaded to a website.

## See it in action

<p align="center">
  <a href="https://hazzjc.github.io/gullp/#demo">
    <img src="docs/media/demo.gif" alt="Gullp! walkthrough showing day and night harbour, trimming, before and after compare, and export" width="840" />
  </a>
</p>

<p align="center">
  <sub>Want the full crisp video? Watch <a href="docs/media/demo.mp4"><code>docs/media/demo.mp4</code></a> or view it on the <a href="https://hazzjc.github.io/gullp/#demo">project page</a>.</sub>
</p>

## What you can do

- **Pick your Discord limit:** Choose **10 MB** (Discord Free), **50 MB** (Nitro Basic), **500 MB** (Nitro), or type any custom size. Gullp! picks good settings for you, checks the finished file size, and tries again slightly smaller if it ever runs over.
- **Trim and cut out boring parts:** Drag the yellow handles to shorten a clip, or use **Start cut** and **End cut** to remove up to 15 middle sections. **Find downtime** spots quiet or frozen moments, and **Find highlights** jumps to the loudest moments in your clip. Full undo and redo (`Ctrl+Z` / `Ctrl+Shift+Z`).
- **Crop, speed up, or split:** Drag corners to crop or pick a shape like square or vertical. Speed up a clip, add **Auto captions**, or **Split into parts** when a long recording needs to go in more than one Discord message.
- **Keep the audio tracks you want:** Great for OBS and ShadowPlay recordings that save game sound and your mic separately. Tick the tracks you want, adjust their volume, mix them together, or turn on **Even out loudness**.
- **Check quality before you export:** Click **Preview** to test a short sample first. Drag the **Before / After** slider, zoom in up to 8×, hold `B` to see the original, and check the simple 0 to 100 quality score.
- **Send straight to Discord:** Drag the finished file card right into a Discord chat, click **Copy to clipboard** and paste (`Ctrl+V`), watch the full video, or save it to a folder.
- **Quick clips inbox:** Point Gullp! at your recordings folder and new clips show up in a handy bar when you open the app.
- **Day and night harbour:** Switch between sunny day and starry night (with a sweeping lighthouse beam and a sleeping seagull). Follows your system reduced-motion setting.

## Screenshots

<table>
  <tr>
    <td width="50%">
      <img src="docs/media/harbour-day.png" alt="Gullp! Day harbour landing screen" />
      <br /><sub><strong>Day harbour:</strong> drop a video, press <code>Ctrl+O</code>, or click <strong>Try a sample</strong>.</sub>
    </td>
    <td width="50%">
      <img src="docs/media/harbour-night.png" alt="Gullp! Night harbour landing screen" />
      <br /><sub><strong>Night harbour:</strong> remembered on your PC, with a sweeping beacon and sleeping lookout.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/media/editor-night.png" alt="Gullp! video editor with timeline and size estimate" />
      <br /><sub><strong>Editor:</strong> trim, cut, crop, find highlights or quiet parts, and see the estimated size live.</sub>
    </td>
    <td width="50%">
      <img src="docs/media/compare-night.png" alt="Gullp! before and after comparison slider with quality score" />
      <br /><sub><strong>Compare preview:</strong> drag the Before/After divider, zoom up to 8×, and check the quality score.</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/media/export-ready.png" alt="Gullp! Ready to share screen" width="72%" /><br />
  <sub><strong>Ready to share:</strong> drag straight into Discord, copy to clipboard, watch, or save.</sub>
</p>

## Opening the app

In a built copy on Windows, open `release\Gullp\Gullp.exe` and keep the rest of the folder beside it. FFmpeg 9.1 is already included inside `resources\ffmpeg`, so you do not need to install anything else. If that copy is missing, Gullp! looks for FFmpeg on your system and tells you how to install it.

**Handy shortcuts:** `Ctrl+O` open a video · `Space` play or pause · `←` / `→` jump 1 second (hold `Shift` for 1 frame) · `I` / `O` set start or end · `B` hold for Before in Compare · `Ctrl+Z` / `Ctrl+Shift+Z` undo and redo.

## Formats and graphics cards

Most people can leave the defaults alone. If you want smaller files or a GIF, open **Advanced controls**.

| Format | File type | Audio | Good to know |
| --- | --- | --- | --- |
| **H.264** *(default)* | MP4 | AAC | Works everywhere Discord does |
| **HEVC** | MP4 | AAC | Smaller files, though some browsers and older PCs cannot play it |
| **AV1** | MP4 | AAC | Smallest files, though older phones and PCs may not play it |
| **VP9** | WebM | Opus | Smaller WebM for browsers and desktop apps |
| **GIF** | GIF | None | Silent looping clip for short reactions |

When Gullp! opens, it runs a tiny quick test to see which graphics hardware your PC can use. **Auto** picks a dedicated graphics card first, then built-in graphics, then your CPU (you can change this in **Settings › Encoder**).

| Hardware | Used for | Formats |
| --- | --- | --- |
| **NVIDIA graphics** | NVENC | H.264, HEVC, AV1 (RTX 40 and newer) |
| **AMD graphics** | AMF (including Ryzen built-in graphics) | H.264, HEVC, AV1 (RX 7000 and newer) |
| **Intel graphics** | Quick Sync (built-in graphics and Arc) | H.264, HEVC, VP9, AV1 (Arc and newer) |
| **Apple Mac** | VideoToolbox (macOS) | H.264, HEVC |
| **Windows fallback** | Media Foundation (opt-in) | H.264, HEVC |
| **CPU** | Software encoding (x264, x265, SVT-AV1, libvpx) | All |

Graphics cards are much faster, while CPU encoding uses two passes and often keeps slightly sharper detail at very small file sizes. If a graphics card refuses a clip (for example, a very narrow crop), Gullp! automatically switches to CPU and lets you know.

## How files are handled

- **Supported videos:** Common formats like MP4, MOV, MKV, WebM, AVI, WMV, and MPEG. Gullp! uses the main video track and whichever audio tracks you tick.
- **Smart sizing:** Gullp! sets aside room for audio and file overhead, then picks a sensible resolution and frame rate (up to 30 fps in Auto mode) so small clips do not get bloated.
- **Temporary files:** If your video format cannot play directly in the preview player, Gullp! creates a temporary viewing copy while you edit. Previews and final exports always use your original file, and temp files are deleted when you close the video or quit.

## Build from source

Requires **Node.js 24+** and npm on Windows. The first run downloads FFmpeg 9.1 into `vendor/ffmpeg` and checks its SHA-256 hash.

```powershell
npm.cmd ci
npm.cmd start              # build and open Gullp!
npm.cmd test               # run engine tests
npm.cmd run test:ui        # run desktop UI tests
npm.cmd run package        # build Windows folder in release\Gullp
node tests/desktop.cjs --packaged
```

To download FFmpeg directly (or for macOS builds):

```powershell
npm.cmd run ffmpeg
npm.cmd run ffmpeg -- --target darwin-arm64   # or darwin-x64 (untested)
```

To re-render the 3D seagull animations with Blender 5:

```powershell
blender -b --factory-startup -P scripts/crew.py -- wave sleep snip scan press shine fly
node scripts/atlas.mjs
```

## License and credits

- **Bundled FFmpeg** is GPL-licensed: [Gyan's full shared build](https://github.com/GyanD/codexffmpeg) on Windows and [Martin Riedl's static builds](https://ffmpeg.martin-riedl.de) on macOS. `LICENSE.txt` and `SOURCE.txt` ship beside the binaries. Sharing Gullp! publicly means following FFmpeg's GPL terms.
- Sample video: [flower.mp4](https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4) from MDN's CC0 video examples.
- Font: [DM Sans](https://fonts.google.com/specimen/DM+Sans) under the SIL Open Font License.
- Seagull crew: original low-poly models and animations, using [Low-poly Seagull by anadaren](https://sketchfab.com/3d-models/7f16c26621d4475a8ae4e2603286a3e1) as a visual reference. The coastal artwork and app logo are original SVG.
