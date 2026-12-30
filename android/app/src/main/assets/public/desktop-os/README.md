# FriendBot OS — Standalone Desktop Wrapper

A self-contained, zero-`node_modules`, zero-cloud desktop command center for the **FriendBot Stage Framework**.

## Quick Start (No Build Step Required)

1. Open `index.html` directly in any modern browser, **or** serve locally:
   ```bash
   python3 -m http.server 8080
   ```
2. Visit `http://localhost:8080` and use the **Command** button in the bottom-left corner to:
   - Mount or import `.rigforge` character JSON packages
   - Broadcast cues across all active Main Stage windows
   - Switch Dark/Light mode, window style presets (`Glassmorphism`, `Retro Win98`, `Flat`, `Terminal`), accent colors, background images, and custom CSS stylesheets
   - Save and recall local session digests in **Memory** alongside `.rigforge` RAG
   - Record and replay lightweight `.scene.json` timelines or export **WebM video** (default 1280×720 Canvas compositor or optional Tab Capture toggle) in **Scenes**
   - Configure per-window `llama.cpp` endpoints and export `launch-stage-local.sh`

## Stage Mode & Dual-Room Split

- **Room Split (`Main Stage | Split | Private`)**: Use the top channel bar to keep the main production show and your private pet-bot scratchpad side by side (65/35 resizable divider; double-click to reset). Both rooms render live animated `.rigforge` character avatar windows with independent idle motion, viseme lip-sync, events, broadcasts, and Web Audio buses (`Stage Bus` / `Private Bus`). Move bots between channels using **→** on a Main Stage window/tile or **←** on a Private Crew avatar window. When 2+ bots share the narrow split column, Private Crew auto-scales into a compact grid (toggleable via **Fit / Std**), and every Private Crew agent reply includes a **Pitch to Stage** button that broadcasts immediately to Main Stage.
- **Room-Scoped Memory & Scenes**: Both **Memory** and **Scenes** tabs include a **Main Stage | Private Crew** scope selector, **All | Stage | Private** filters, and color-coded room badges so Private scratchpad digests and takes never pollute Main Stage recall.
- **Stage View**: Toggle full-viewport animated portraits with **Dim Studio**, **Neon Void**, **Pure Black**, or custom backgrounds, viseme lip-sync, live RMS amplitude glow, stereo spatial panning, room-scoped Director ducking, **Ducking / Free-for-All / Queue** turn modes, **Blocking & Spotlight** camera presets, **CC** live captions, and **Talk** (push-to-talk / hold Space).
- **Video & Scene Capture**:
  - **Tier 1 (`.scene.json`)**: Records background changes, blocking, spotlight cues, broadcasts, and speeches with a 1×/2× replay bar and 10ms timeline scrubber.
  - **Tier 2 (`.webm`)**: Records Main Stage directly via offscreen Canvas (`canvas.captureStream(30)` + `stageBus` audio tap) even while working in Private Crew — including custom stage backgrounds, radial habitat glow, live idle motion, and antenna/tail skeleton accessories — or via optional **Tab Capture** (`getDisplayMedia`) when allowed by your browser. Note that live Kokoro Web Audio streams are recorded into `.webm`, whereas browser fallback `speechSynthesis` cannot be routed into `MediaStreamDestination`.

## Included Files

- `index.html` — Semantic desktop shell, room switcher bar, Private Crew panel, Command Center menu, taskbar, and system tray
- `styles.css` — CSS-variable theme engine, all 4 window presets, Stage Mode, dual-room split, and recorder styles
- `characters.js` — Preloaded `.rigforge` v1.0.0 character ensemble (`Maren`, `Moss`, `Tessa`, `Pip`)
- `mcp-client.js` — JSON-RPC 2.0 HTTP connector for `/api/mcp` with offline simulator fallback
- `theme-engine.js` — Live theme persistence, background image loader, and custom CSS injector
- `window-manager.js` — Pointer-event drag, resize, snap-to-grid, z-order, and tiling engine
- `audio-mixer.js` — Dual-bus (`stageBus` / `privateBus`) Web Audio mixer with stereo panning, room-scoped ducking, RMS amplitude, and `stageBus` record tap
- `app.js` — Full desktop orchestration, dual-room isolation, blocking/spotlight, Memory, `.scene.json` recorder/replay, and WebM video recorder
- `avatars/` — Bundled local portrait images
