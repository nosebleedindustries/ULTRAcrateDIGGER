# ULTRAcrateDIGGER

**AUTO_CRATE DIGGER** is a Windows desktop crate-digging instrument and bar-accurate sample cutter. It discovers records through Discogs, auditions their linked YouTube media, transfers selected audio through a local `yt-dlp` bridge, analyzes the audio locally, and exports precise musical loops as WAV.

The final self-extracting Windows package is included at:

```text
release/AUTO_CRATE_DIGGER_Play.exe
```

The user confirmed that this final package starts and works. The application does not require Python, `yt-dlp`, ffmpeg, Node.js, or the analysis models to be installed separately on the destination computer.

## 1. Run the working application

1. Run `release/AUTO_CRATE_DIGGER_Play.exe` on Windows x64.
2. Confirm extraction. The self-extractor creates `AUTO_CRATE_DIGGER_Portable/AUTO_CRATE_DIGGER` in the current user's home directory and starts the application.
3. Add a free Discogs **personal access token** under **ACCESS KEY**.
4. Use **DIG** to discover records, then **AUTO CUT** on a result.
5. Alternatively, drag a local audio file into the cutter.
6. Set the loop length and position, preview it, and export the WAV.

Keep the executable and `resources` directory together when using the extracted portable folder. The binary is not code-signed, so Windows SmartScreen or an antivirus may request confirmation. Only allow it if you trust this source.

## 2. Repository map

```text
ULTRAcrateDIGGER/
├── api/
│   ├── boot.ts                 # Hono server, loopback binding, static files
│   └── routes/audio.ts         # Validated yt-dlp streaming bridge
├── assets/                     # Kode Mono and its OFL license
├── bin/yt-dlp                  # Linux/Docker launcher
├── desktop/
│   ├── main.cjs                # Electron lifecycle and local-server startup
│   ├── preload.cjs             # Minimal isolated preload
│   ├── installer.nsi           # Optional per-user NSIS installer
│   └── icon.*                  # Crate icon sources
├── desktop-runtime/python/     # Windows embeddable Python + yt_dlp
├── dist/
│   ├── boot.js                 # Bundled production server
│   └── public/                 # Built client + canonical ONNX models
├── python/yt_dlp/              # Portable yt-dlp source for Docker/local use
├── release/
│   └── AUTO_CRATE_DIGGER_Play.exe
├── scripts/                    # Client, Electron and NSIS build scripts
├── src/
│   ├── analysis/               # Beat, harmony and chord post-processing
│   ├── dsp/                    # FFT, resampling, mel and VQT implementations
│   ├── app.js                  # Input, editor, waveform, loop and WAV export
│   ├── crate.js                # Discogs discovery and audition UI
│   ├── style.css               # Brick Pro-inspired visual system
│   └── wav.js                  # Sample-exact slicing and PCM encoding
├── vendor/ort/                 # ONNX Runtime Web/WASM runtime
├── index.html                  # Application interface
├── Dockerfile                  # Web-server deployment option
└── package.json                # Dependencies and reproducible build commands
```

No `node_modules` directory is included. Run `npm ci` to recreate development dependencies from the lockfile. Third-party runtime components needed by the finished desktop application are included explicitly.

## 3. Toolchain

| Layer | Tooling used | Purpose |
|---|---|---|
| UI | HTML, CSS, vanilla JavaScript | Lightweight interface with no frontend framework |
| Typography | Kode Mono Variable, OFL license | Monospaced Brick Pro/TURBOTONE-inspired presentation |
| Audio input | Web Audio API, `OfflineAudioContext` | Browser decoding to mono 44.1 kHz PCM |
| ML inference | ONNX Runtime Web, WASM execution provider | Local Beat This! and BTC inference |
| DSP | Custom JavaScript FFT, half-band FIR, log-mel and full-rate VQT | Deterministic model front-ends with no server analysis |
| Discovery | Discogs Database API | Metadata search and release details |
| Audition | YouTube nocookie embed | Listening before importing |
| Transfer | `yt-dlp` 2026.11.23 | Best-audio stream selected from a validated YouTube ID |
| Local server | Hono 4.11.7, `@hono/node-server` 2.1.11 | Loopback HTTP API and static-file serving |
| Desktop | Electron 41.7.1 | Native Windows window and process lifecycle |
| Server build | TypeScript 5.9.3, esbuild 0.27.1 | Type checking and a self-contained `dist/boot.js` bundle |
| Windows packaging | `@electron/packager` 18.4.4 | Windows x64 portable application |
| Embedded runtime | Python 3.12.8 embeddable amd64 | Private Windows Python runtime |
| Optional installer | NSIS 3.08 | Per-user installer, shortcuts and uninstaller |
| Final delivery | 7-Zip 26.02 and 7zSD SFX module 26.06 | Verified self-extracting single executable |
| Version control | Git + Git LFS | Source history and large binary storage |

The original visual/source inspiration included Brick Pro/TURBOTONE and the community **Open Crate Digger** project at `sd88me/mpc-vst-cratedigger`. The application code in this repository implements its own browser/Electron pipeline; Open Crate Digger was an architectural inspiration, not a Discogs audio host.

## 4. System architecture

```text
Discogs search
    │  text / genre / style / decade / country
    ▼
Random results page → shuffled candidates → release-detail workers
    │                                      keep releases with YouTube links
    ▼
Up to 16 record cards
    │
    ├── LISTEN → YouTube audition
    │
    └── AUTO CUT
           │ video ID only
           ▼
    Local Hono API on 127.0.0.1:3000
           │ spawns bundled python.exe + yt-dlp.py
           ▼
    bestaudio[ext=m4a] / bestaudio[ext=webm] / bestaudio
           │ stdout, streamed without a temporary media file
           ▼
    Browser decodeAudioData → mono 44.1 kHz PCM
           │
           ├── Beat This! → beats/downbeats → BPM/meter/phase
           ├── VQT → BTC → chord timeline
           └── VQT chroma → Krumhansl-Schmuckler → key
           ▼
    Bar grid → selection/snapping/random → loop preview → 16-bit WAV
```

Discogs supplies metadata and linked media URLs; it does not supply the audio stream. YouTube transfer is performed locally by `yt-dlp`. Local file drag-and-drop bypasses both services and enters the same decoding and analysis pipeline.

## 5. Audio and analysis algorithms

### 5.1 Shared decoding and resampling

Files and remote transfers converge in `processAudio()` in `src/app.js`. `OfflineAudioContext(1, 1, 44100)` decodes supported MP3/WAV/M4A/WebM inputs to mono PCM. The original `AudioBuffer` is retained for loop playback; channel zero is retained for analysis and export.

`src/dsp/resample.js` converts 44.1 kHz to 22.05 kHz using a **127-tap Hamming-windowed half-band FIR** and 2:1 decimation. Inputs already at 22.05 kHz pass through as `Float64Array`. Other rates are rejected explicitly rather than resampled with an unverified approximation.

### 5.2 Beat This! front-end

`src/dsp/mel.js` reproduces the model front-end with:

- sample rate: **22,050 Hz**;
- FFT: **1,024 points**, Hann window, centered zero padding;
- hop: **441 samples**, producing **50 frames/s**;
- **128** triangular mel filters, Slaney scale, without filter-area normalization;
- frequency range: **30–11,000 Hz**;
- magnitude divided by `sqrt(n_fft)`;
- logarithm: `log1p(1000 * magnitude)`.

The FFT implementation is local code in `src/dsp/fft.js`; the analysis does not call a remote ML service.

### 5.3 Beat This! inference and beat post-processing

`src/analysis/pipeline.js` evaluates the Beat This! ONNX model in overlapping chunks:

- chunk length: **1,500 frames** (30 seconds at 50 fps);
- discarded border: **6 frames** at each side;
- overlap strategy: **keep_first** for duplicate output frames;
- separate beat and downbeat logits.

`src/analysis/beatpost.js` applies local-maximum peak picking equivalent to a 7-frame max pool (`±3` frames), accepts positive logits, and merges adjacent detections using an incremental mean that retains sub-frame timing. Downbeats are snapped to their nearest beat and deduplicated.

BPM is derived from the **median inter-beat interval**:

```text
BPM = 60 / median(beat[i+1] - beat[i])
```

Octave correction folds the result into **55–215 BPM**. Meter is estimated from a histogram of beat-index distances between successive downbeats, accepting 2–12 beats per bar and defaulting to 4 when evidence is insufficient. The first downbeat establishes grid phase.

### 5.4 Constant-Q/VQT harmonic front-end

`src/dsp/vqt.js` implements a full-rate constant-Q transform modeled on the verified librosa pipeline:

- sample rate: **22,050 Hz**;
- hop: **2,048 samples**;
- minimum frequency: **C1 = 32.70319566257483 Hz**;
- **144 bins**, **24 bins/octave**;
- `filterScale = 1`, `gamma = 0`;
- Hann-windowed complex wavelets with L1 normalization;
- FFT filter construction and row sparsification at quantile `1e-3`;
- magnitude scaling by `1/sqrt(filter_length)`;
- output `log(magnitude + 1e-6)`.

The VQT is computed in **10-second chunks**. This yields 108 frames per full chunk and a harmonic timeline unit of `10 / 108` seconds. The implementation preserves the phase and magnitude conventions needed by the BTC checkpoint rather than substituting a generic STFT chromagram.

### 5.5 BTC chord recognition

BTC features are normalized with the checkpoint's supplied `btc_stats.txt` mean and standard deviation. Inference uses fixed **108-frame windows**, zero-padding the final incomplete window. Argmax over each frame's class logits produces labels; consecutive identical labels collapse into timed chord events. `src/analysis/vocab.js` maps model classes to display labels, including `N` for no chord.

### 5.6 Key estimation

`src/analysis/harmony.js` implements **Krumhansl-Schmuckler** key estimation:

1. Z-normalize the log-VQT over the selected clip.
2. Exponentiate the normalized values.
3. Fold bins into 12 pitch classes using `round(12 * bin / binsPerOctave) mod 12`.
4. Average chroma over time.
5. Correlate against all rotations of the classic major and minor Krumhansl profiles.
6. Return the highest-scoring key and map correlation from `[-1, 1]` to `[0, 1]` confidence.

The same VQT is reused for global key and for re-estimation over the current loop selection. A selection shorter than ten VQT frames falls back to the global key. The first chord is selected by maximum non-`N` chord coverage inside the first bar; disagreement with the estimated tonic marks low confidence.

## 6. Musical editor algorithms

### Bar grid and snapping

`BarGrid` derives:

```text
barDuration = beatsPerBar * 60 / BPM
barStart(k) = firstDownbeatSec + k * barDuration
barAt(t) = floor((t - firstDownbeatSec) / barDuration)
```

Selections snap to whole bars and musical lengths **1, 2, 4, 8, 16, 32 or 64 bars**. Moving the left handle keeps the right bar fixed; moving the right handle preserves the anchor. The visual grid was deliberately removed while retaining mathematical quantization.

### Zoom, pan and waveform

Zoom levels are **1, 1.5, 2, 3, 4, 6, 8, 12 and 16×**. Zooming preserves the focused time position; the pan slider controls the visible window. Mouse-wheel zoom works with Ctrl or whenever zoom is already active.

For each canvas column, `computePeaks()` finds minimum and maximum PCM peaks within the visible time range, sampling at most approximately 1,024 points per column. The renderer draws stacked horizontal line segments whose amplitude exceeds each row threshold, matching the reference display instead of drawing a conventional filled waveform. Peaks are cached by width and time window.

### Random sample discovery

The dice control chooses a uniform random anchor from all positions that fit the current loop length. If possible, it avoids repeating the current anchor. With zoom active, a newly selected off-screen loop is centered automatically.

### Loop and export

Preview uses `AudioBufferSourceNode.loopStart` and `loopEnd`. Changing the selection restarts an active loop so the audible and visible ranges stay synchronized.

`src/wav.js` rounds the start/end times to sample indices and slices `[start, end)` exactly. Export writes a 44-byte RIFF/WAVE header followed by mono signed 16-bit PCM at the decoded sample rate, normally 44.1 kHz. Samples are clamped to `[-1, 1]`. Filenames include bar range, rounded BPM, selected key and relative major/minor key.

## 7. Discogs discovery approach

`src/crate.js` sends the Discogs token directly from the user's browser to `https://api.discogs.com`. It is stored only in browser `localStorage` under `autoCrateDigger.discogsToken`; it is not sent to the local Hono API and must never be committed.

A dig performs:

1. A 100-result search probe with the selected filters.
2. Selection of a random page, capped at page 100.
3. Fisher–Yates shuffling of results and retention of up to 64 candidates.
4. Four concurrent release-detail workers, with at most 48 lookups.
5. Rejection of releases without a parseable YouTube URL.
6. A second length check immediately before insertion, ensuring **at most 16 records** even with concurrent workers.

YouTube ID parsing supports `youtu.be`, watch URLs, embeds, shorts and live URLs. LISTEN uses a `youtube-nocookie.com` iframe. AUTO CUT dispatches only the parsed video ID and display title through the internal `crate:auto-import` event.

## 8. Local audio bridge and security

`api/routes/audio.ts` accepts only IDs matching:

```text
^[A-Za-z0-9_-]{6,20}$
```

The YouTube URL is constructed server-side; arbitrary user URLs are not passed to a shell. `spawn()` receives an argument array without shell interpolation. The selector is:

```text
bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio
```

Audio is written to stdout and streamed to the browser. No ffmpeg conversion or temporary audio file is required. Backpressure pauses the child stdout when the web stream queue is full. The bridge limits concurrency to two transfers, applies first-data and total timeouts, captures bounded stderr, and kills/cleans up the child on cancellation or error.

`YT_DLP_PATH` selects the executable and `YT_DLP_SCRIPT` optionally inserts a script before other arguments. On Windows this produces:

```text
python.exe yt-dlp.py --no-playlist ... https://www.youtube.com/watch?v=<validated-id>
```

Availability checks are cached for 60 seconds. The server binds to **127.0.0.1**, not a public interface. Electron uses context isolation, sandboxing, disabled Node integration and external HTTPS opening through the OS shell.

## 9. Desktop assembly approach

### 9.1 Local process model

`desktop/main.cjs` resolves different paths in development and packaged builds. It starts `dist/boot.js` through Electron's Node mode (`ELECTRON_RUN_AS_NODE=1`), injects absolute static/runtime paths, and hides the child console on Windows.

A lightweight `/api/health` route reports server readiness **without launching Python**. Only after it responds does Electron load `http://127.0.0.1:3000`. A single-instance lock focuses the existing window on repeated launches. Closing the application terminates the local server.

### 9.2 Reproducible development and installer build

Requirements for rebuilding: Node.js, npm, and—only for the optional NSIS installer—`makensis`. The Windows Python runtime and models are already in the repository.

```bash
npm ci
npm run check
npm run build
npm run dev
```

Desktop development on a workstation:

```bash
npm run desktop
```

Windows x64 portable output:

```bash
npm run desktop:win
```

Optional NSIS installer:

```bash
npm run desktop:installer
```

`scripts/copy-static.mjs` copies the client but deliberately does **not** repeatedly copy the roughly 90 MB models. Their canonical location is `dist/public/models`. esbuild bundles the server and its dependencies into `dist/boot.js`, which is essential because the packaged deployment does not carry `node_modules`.

`@electron/packager` places `dist` and `desktop-runtime` under `resources`, packages application code as `app.asar`, applies the crate icon and writes Windows metadata.

### 9.3 Final self-extracting package

The final delivery avoids both NSIS and ZIP extractor compatibility issues. The portable folder was compressed as 7z/LZMA2 and combined with the official Windows `7zSD.sfx` module and this configuration:

```ini
;!@Install@!UTF-8!
Title="AUTO_CRATE DIGGER"
BeginPrompt="Extract AUTO_CRATE DIGGER and start the application?"
ExtractTitle="Extracting AUTO_CRATE DIGGER"
InstallPath="%USERPROFILE%\\AUTO_CRATE_DIGGER_Portable"
OverwriteMode="0"
RunProgram="AUTO_CRATE_DIGGER\\AUTO_CRATE_DIGGER.exe"
;!@InstallEnd@!
```

Conceptual build commands (paths depend on the workstation):

```bash
7z a -t7z -m0=lzma2 -mx=7 AUTO_CRATE_DIGGER.7z AUTO_CRATE_DIGGER
cat 7zSD.sfx sfx-config.txt AUTO_CRATE_DIGGER.7z > AUTO_CRATE_DIGGER_Play.exe
7z t AUTO_CRATE_DIGGER_Play.exe
```

On Windows, `copy /b 7zSD.sfx+sfx-config.txt+AUTO_CRATE_DIGGER.7z AUTO_CRATE_DIGGER_Play.exe` is the equivalent concatenation command. The resulting package contains 31 folders and 1,129 files and was verified with a complete archive test.

## 10. Problems encountered and how they were solved

### Repeated model copying caused timeouts and truncated ONNX files

**Symptom:** builds and version saves timed out; later, ONNX protobuf parsing failed.  
**Cause:** roughly 90 MB of models were copied repeatedly, and one interrupted copy left a truncated model.  
**Solution:** established `dist/public/models` as the single canonical model location and removed model copying from the normal client build. Model hashes were compared between source and packaged output.

### Discogs occasionally returned 18 rather than 16 records

**Symptom:** concurrent workers overshot the result limit.  
**Cause:** several asynchronous workers passed their initial condition before another worker inserted a record.  
**Solution:** rechecked `records.length < 16` immediately before `push()`.

### Remote audio failed in the hosted preview

**Symptom:** AUTO CUT returned transfer errors despite working with a real fixture extractor.  
**Diagnosis:** the hosted environment could not establish TLS connections to YouTube, Google APIs or `googlevideo.com`; the error included `SSL: UNEXPECTED_EOF_WHILE_READING`.  
**Solution:** added explicit `YOUTUBE_NETWORK_BLOCKED` reporting and moved the transfer bridge into the desktop application so it uses the user's own network instead of the preview server.

### Manual downloading contradicted the product concept

**Symptom:** discovery and listening did not place material in the cutter automatically.  
**Solution:** shared one `processAudio()` pipeline between local files and remote transfers, added AUTO CUT to every record and AUTO IMPORT after audition, and streamed M4A/WebM directly into browser decoding. ffmpeg and manual video downloads were removed from the workflow.

### First NSIS download failed its integrity check

**Symptom:** Windows displayed `Installer integrity check has failed`.  
**Cause:** the compression/write process was interrupted, leaving a partial executable.  
**Solution:** ran packaging asynchronously to completion, recorded its exit status, enabled forced CRC checking, and tested the full archive with 7-Zip before delivery. A valid installer contained 1,184 files and passed with `Everything is Ok`.

### Desktop startup timed out and Avast produced many alerts

**Symptom:** the log showed that the server was listening, but Electron claimed the engine could not start; repeated Python launches triggered antivirus alerts.  
**Cause:** readiness polling called `/api/audio/health`, which synchronously spawned Python to check `yt-dlp` on every retry. The HTTP probe timed out first.  
**Solution:** added a separate instant `/api/health` route that performs no Python work, pointed Electron startup to it, and cached actual audio-bridge checks for 60 seconds. Python now runs when its functionality is needed, not dozens of times during window startup.

### The large single-file download was impractical

**Symptom:** the 325 MiB installer could not be downloaded through the chat interface.  
**Approach:** a temporary six-part, hash-verified reconstruction package was produced, but the user reasonably requested a simpler folder-based delivery. It was replaced rather than retained as the final workflow.

### Portable ZIP extraction omitted the executable and DLLs

**Symptom:** only `version`, `resources` and `locales` appeared after extraction.  
**Diagnosis:** extraction did not complete correctly for the user’s ZIP path; the archive itself passed a full integrity test.  
**Solution:** abandoned ZIP extraction as the final delivery method and built one Windows self-extracting executable using the official 7zSD module. It extracts the complete folder and launches the correct entry point automatically. The user confirmed this final version works.

## 11. Verification record

- TypeScript check and production build complete successfully.
- Electron startup was smoke-tested locally with the UI and instant health endpoint responding.
- The audio bridge reported available in the local test environment.
- A real `song_120bpm.wav` fixture repeatedly produced **120.0 BPM** and **C major**, with the editor and random control enabled.
- Local drag-and-drop, loop selection, zoom and WAV behavior were tested during development.
- Source and packaged Beat This!/BTC models had matching SHA-256 hashes.
- NSIS and final SFX packages were tested as complete archives, not merely checked for file existence.
- The final self-extracting executable contains **1,129 files** and passed `7z t` with **Everything is Ok**.
- The user subsequently reported: **“now works perfect”**.

A real YouTube transfer still depends on the user's network, source availability and upstream extractor compatibility. That behavior cannot be guaranteed for every linked video. No credentials or private Discogs tokens are included in this repository.

## 12. Publishing this repository on GitHub

The prepared remote name is intended to be:

```text
https://github.com/nosebleedindustries/ULTRAcrateDIGGER
```

The executable is larger than GitHub's normal 100 MB file limit, so `.gitattributes` tracks it and other large binaries with **Git LFS**. Do not upload the executable as a regular Git blob.

### Option A: GitHub CLI

Authenticate on a machine with access to the account, then run from this folder:

```bash
git init -b main
git lfs install
git add .
git commit -m "Initial ULTRAcrateDIGGER source and Windows release"
gh auth login
gh repo create nosebleedindustries/ULTRAcrateDIGGER \
  --public --source=. --remote=origin --push
git lfs push --all origin main
```

### Option B: create the empty repository on GitHub first

Create `nosebleedindustries/ULTRAcrateDIGGER` without a README, license or `.gitignore`, then run:

```bash
git init -b main
git lfs install
git add .
git commit -m "Initial ULTRAcrateDIGGER source and Windows release"
git remote add origin https://github.com/nosebleedindustries/ULTRAcrateDIGGER.git
git branch -M main
git push -u origin main
git lfs push --all origin main
```

Git LFS storage and bandwidth depend on the account's quota. As an alternative for users who should not need LFS to download the application, attach the same executable as a release asset:

```bash
gh release create v1.0.0 \
  release/AUTO_CRATE_DIGGER_Play.exe \
  --repo nosebleedindustries/ULTRAcrateDIGGER \
  --title "AUTO_CRATE DIGGER 1.0.0" \
  --notes "Verified self-extracting Windows x64 application"
```

## 13. Third-party components and responsible use

- **Beat This!**: beat/downbeat ONNX inference.
- **BTC**: chord-recognition ONNX inference.
- **ONNX Runtime Web**: local WASM model execution.
- **Krumhansl-Schmuckler**: key-profile correlation method.
- **librosa/torchaudio conventions**: references used while validating VQT and mel front-ends.
- **yt-dlp**: local linked-media extraction; retain its license and upstream notices.
- **Discogs API**: record metadata and release links; API terms and rate limits apply.
- **YouTube**: audition and linked source media; source availability and platform terms apply.
- **Electron, Hono, Python, 7-Zip and NSIS**: application/server/runtime/packaging infrastructure.
- **Kode Mono**: bundled under the included SIL Open Font License.

Use AUTO CUT only for media you are legally allowed to access and process. This repository does not bypass authentication, DRM or paywalls, and Discogs does not host the transferred audio.
