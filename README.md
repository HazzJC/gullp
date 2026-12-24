<p align="center">
  <a href="https://hazzjc.github.io/gullp/">
    <img src="docs/media/banner.png" alt="Gullp! local video compressor for Discord" width="100%" />
  </a>
</p>

<h1 align="center">Gullp!</h1>

<p align="center">
  Free desktop app that compresses videos to fit Discord's upload limits.<br />
  Runs locally on Windows and macOS with FFmpeg bundled in.
</p>

<p align="center">
  <a href="https://github.com/HazzJC/gullp/releases/latest">
    <img src="https://img.shields.io/badge/Download_for_Windows_and_Mac-007d82?style=for-the-badge" alt="Download for Windows and Mac" />
  </a>
  &nbsp;
  <a href="https://hazzjc.github.io/gullp/">
    <img src="https://img.shields.io/badge/Project_Page-142f41?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Project Page" />
  </a>
</p>

<p align="center">
  <a href="https://github.com/HazzJC/gullp/releases/latest">
    <img src="https://img.shields.io/github/v/release/HazzJC/gullp?label=Latest&color=007d82" alt="Latest release" />
  </a>
  <a href="https://github.com/HazzJC/gullp/releases">
    <img src="https://img.shields.io/github/downloads/HazzJC/gullp/total?label=Downloads&color=006b8b" alt="Total downloads" />
  </a>
  <img src="https://img.shields.io/badge/Platform-Windows_10%2F11-blue" alt="Windows 10/11" />
  <img src="https://img.shields.io/badge/macOS-Apple_Silicon_%26_Intel-lightgrey" alt="macOS, Apple Silicon and Intel" />
</p>

<p align="center">
  <a href="https://hazzjc.github.io/gullp/#demo">
    <img src="docs/media/demo.gif" alt="Gullp! demo" width="840" />
  </a>
  <br />
  <sub><a href="docs/media/demo.mp4">Watch the full MP4</a></sub>
</p>

## Download

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Windows (x64)</h3>
      <p>One-click installer with FFmpeg 9.1 bundled inside. Installs for your account only, so no admin prompt. A portable zip is there too.</p>
      <p>
        <a href="https://github.com/HazzJC/gullp/releases/latest">
          <img src="https://img.shields.io/badge/Download_Latest-007d82?style=for-the-badge" alt="Download the latest version" />
        </a>
      </p>
      <p><sub>Run <code>Gullp-Setup</code>, or extract the zip and run <code>Gullp.exe</code> (keep the rest of the folder beside it). Gullp! isn't code-signed, so Windows may show a SmartScreen notice: choose More info, then Run anyway. <a href="https://github.com/HazzJC/gullp/releases">All releases &amp; notes</a>.</sub></p>
    </td>
    <td width="50%" valign="top">
      <h3>macOS</h3>
      <p>New in v1.3.0. A disk image with FFmpeg 9.1 bundled inside: <code>mac-arm64</code> for Apple Silicon (M1 or newer), <code>mac-x64</code> for Intel.</p>
      <p>
        <a href="https://github.com/HazzJC/gullp/releases/latest">
          <img src="https://img.shields.io/badge/Download_Latest-007d82?style=for-the-badge" alt="Download the latest version" />
        </a>
      </p>
      <p><sub>Open the <code>.dmg</code> and drag Gullp! into Applications. Gullp! isn't signed with Apple, so macOS blocks it the first time: go to System Settings > Privacy &amp; Security and choose Open Anyway.</sub></p>
    </td>
  </tr>
</table>

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Discord limits &amp; presets</h3>
      Target 20 MB, 50 MB, 1000 MB, or a custom size. Picks resolution, bitrate, and 30/60 fps for you, or lets you pick a preset (Balanced, Gameplay 60fps, Meme GIF, Voice clip) or quality mode. Re-encodes slightly smaller if an export overshoots. Clips that already fit copy untouched in a second.
    </td>
    <td width="50%" valign="top">
      <h3>Trim, cut, crop &amp; captions</h3>
      Trim start/end, cut up to 50 middle sections, crop, change speed (0.5× to 4×), add fades, or split long clips into multiple parts. Find downtime and Find highlights jump straight to quiet stretches or loud moments. Auto captions are made on your PC, with a colour and name for each person talking.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Multi-track audio</h3>
      Built for OBS and ShadowPlay clips that record game audio and your mic on separate tracks. Pick which tracks to keep, adjust per-track volume, mix them down, or normalize loudness.
    </td>
    <td width="50%" valign="top">
      <h3>Frame-matched preview</h3>
      Render a short preview before a full export. Compare Before and After with a divider slider, zoom up to 8×, step frame-by-frame, hold <code>B</code> to flash the original, and check the 0–100 quality score.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Fast sharing &amp; clips inbox</h3>
      Drag the finished clip directly into Discord, copy it to your clipboard (<code>Ctrl+V</code> into chat), or save it. Finds OBS, ShadowPlay, Medal, and SteelSeries folders automatically, and supports batch compression.
    </td>
    <td width="50%" valign="top">
      <h3>Day &amp; night harbour</h3>
      Switch between day and night harbour themes with animated seagulls, crabs, skipping fish, and an aurora after dark.
    </td>
  </tr>
</table>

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

A few useful shortcuts: `I` and `O` set start/end, `←`/`→` step 1 second (`Shift` for 1 frame), and in Compare, holding `B` shows the original while `←`/`→` step one frame.

## Codecs and hardware

The default is H.264/AAC in MP4, which plays everywhere in Discord. Other codecs and GIF export are under Advanced controls.

| Codec | Container | Audio | Notes |
| --- | --- | --- | --- |
| H.264 (default) | MP4 | AAC | Works everywhere in Discord |
| HEVC | MP4 | AAC | Smaller files, some browsers and older PCs can't play it |
| AV1 | MP4 | AAC | Smallest files, older phones and PCs may not play it |
| VP9 | WebM | Opus | Smaller WebM for browsers and desktop |
| GIF | GIF | None | Silent looping clip |

Once your settings have been still for a moment and playback is paused, Gullp! quietly starts the export in the background, so it is often done by the time you click Compress. Change anything and it starts again. It skips slow exports and laptops on battery, and you can turn it off in Settings > Head start.

On first launch, Gullp! tests which encoders your machine supports, remembers the answer, and picks dedicated GPU first, then integrated GPU, then CPU. You can change this in Settings > Advanced > Encoder. GPU encoding is much faster, while 2-pass CPU encoding can keep slightly sharper detail at very small file sizes. If a GPU encoder refuses a clip (for example, a very narrow crop), Gullp! falls back to CPU and tells you.

| Hardware | Encoder | Codecs |
| --- | --- | --- |
| NVIDIA | NVENC | H.264, HEVC, AV1 (RTX 40+) |
| AMD | AMF (including Ryzen iGPU) | H.264, HEVC, AV1 (RX 7000+) |
| Intel | Quick Sync (iGPU and Arc) | H.264, HEVC, VP9, AV1 (Arc+) |
| macOS | VideoToolbox | H.264, HEVC |
| Windows fallback | Media Foundation (opt-in) | H.264, HEVC |
| CPU | x264, x265, SVT-AV1, libvpx | All |

Gullp! accepts MP4, MOV, MKV, WebM, AVI, WMV, and MPEG files. It keeps the main video track and whichever audio tracks you tick. Auto mode uses 60 fps when the budget allows it at the same resolution, otherwise 30 fps, and scales resolution down when needed. If the preview player can't decode a format directly, Gullp! makes a temporary viewing copy in the background (you can trim and export while it's made) and deletes it when you close the clip or quit. Previews and final exports always use your original file.

## Captions

Turn on Auto captions under Advanced controls and pick a one-time download. Everything runs on your computer.

| Model | Download | Languages |
| --- | --- | --- |
| Parakeet (recommended) | 739 MB, including speaker detection | English and 24 other European languages |
| Whisper Base | 148 MB | Many, including Japanese, Korean and Chinese |
| Whisper Tiny | 78 MB | The same, with more mistakes |

Speaker detection tells up to eight people apart and gives each their own colour. It comes with Parakeet and can be added to Whisper in Settings (68 MB). If your recording has a separate microphone track with "mic" in its name, as OBS makes by default, your own lines are labelled "You". Fix words, names, colours and who said what in Edit captions. Your changes stay when you trim, cut or change the speed.

## License and credits

- Bundled FFmpeg is GPL-licensed: [Gyan's full shared build](https://github.com/GyanD/codexffmpeg) on Windows and [Martin Riedl's static builds](https://ffmpeg.martin-riedl.de) on macOS. `LICENSE.txt` and `SOURCE.txt` ship beside the binaries. Sharing Gullp! publicly means following FFmpeg's GPL terms.
- Captions use [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache 2.0) with NVIDIA's [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) (CC BY 4.0) and [Nemotron 3 Diarization](https://huggingface.co/nvidia/Nemotron-3-Diarization) (OpenMDW 1.1), or OpenAI's [Whisper](https://github.com/openai/whisper) (MIT). Models are downloaded when you choose them. Full notices are in [speech-licences.txt](scripts/speech-licences.txt).
- Sample video: a 3D herring gull modelled and animated in [scripts/sample_scene.py](scripts/sample_scene.py), rendered with Blender by `node scripts/sample.mjs`, with synthesised sound.
- Font: [DM Sans](https://fonts.google.com/specimen/DM+Sans) under the SIL Open Font License.
- Seagull crew: original low-poly models and animations using [Low-poly Seagull by anadaren](https://sketchfab.com/3d-models/7f16c26621d4475a8ae4e2603286a3e1) as reference. The harbour artwork and app logo are original SVGs.

## Build from source

Requires Node.js 24+ on Windows or a Mac. The first run downloads FFmpeg 9.1 into `vendor/ffmpeg` and the speech engine into `vendor/speech`, and checks their SHA-256 hashes.

The speech engine is a nightly build, because speaker detection is newer than the latest sherpa-onnx release. Nightly files are replaced every day, so keep the copies in `vendor/archives`: a fresh checkout needs them to build with Parakeet. `scripts/speech.mjs` explains how to move to a release once there is one.

```powershell
npm.cmd ci
npm.cmd start              # build and open Gullp!
npm.cmd test               # engine tests
npm.cmd run test:ui        # desktop UI tests
npm.cmd run package        # build Windows folder in release\Gullp
npm.cmd run installer      # package, then build release\Gullp-Setup-<version>.exe (about 6 minutes)
node tests/desktop.cjs --packaged
npm.cmd run capture        # refresh README/site screenshots, banner and demo
```

Download FFmpeg or the speech engine directly, or for macOS:

```powershell
npm.cmd run ffmpeg
npm.cmd run ffmpeg -- --target darwin-arm64   # or darwin-x64
npm.cmd run speech -- --target darwin-arm64
```

The installer is built with [NSIS](https://nsis.sourceforge.io), which is downloaded into `vendor/nsis` and checked in the same way. Its scenes are rendered from the app's own seagull crew. `node scripts/installer.mjs --fast` skips the strong compression while you try changes. For unattended installs use `/S`, with `/D=C:\path` last to pick the folder.

On a Mac, use `npm` instead of `npm.cmd`. `npm run package` builds `release/Gullp.app` and `npm run installer` builds `release/Gullp-<version>-mac-<arch>.dmg`, for the kind of processor it runs on. The disk image needs Python 3.11 or newer. [mac.yml](.github/workflows/mac.yml) builds and tests the Intel one on GitHub, for every version tag or when run by hand, and attaches the disk image to the run. Build the Apple Silicon one on a Mac.

To include captions in the engine tests, download the models once with `node scripts/models.mjs vendor/models` (740 MB) and set `GULLP_MODELS` to that folder.

Re-render the 3D seagull animations with Blender 5:

```powershell
blender -b --factory-startup -P scripts/crew.py -- wave sleep snip scan press shine fly listen cheer deliver
node scripts/atlas.mjs
```
