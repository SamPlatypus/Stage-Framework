# FriendBot OS — Standalone Desktop Wrapper

A self-contained, zero-`node_modules`, zero-cloud desktop command center for the **FriendBot Stage Framework**.

## Quick Start (No Build Step Required)

1. Open `index.html` directly in any modern browser, **or** serve locally:
   ```bash
   python3 -m http.server 8080
   ```
2. Visit `http://localhost:8080` and use the **Command** button in the bottom-left corner to:
   - Mount or import `.rigforge` character JSON packages
   - Broadcast cues across all active windows
   - Switch Dark/Light mode, window style presets (`Glassmorphism`, `Retro Win98`, `Flat`, `Terminal`), accent colors, background images, and custom CSS stylesheets
   - Configure per-window `llama.cpp` endpoints and export `launch-stage-local.sh`

## Included Files

- `index.html` — Semantic desktop shell, Command Center menu, taskbar, and system tray
- `styles.css` — CSS-variable theme engine with all 4 window style presets
- `characters.js` — Preloaded `.rigforge` v1.0.0 character ensemble (`Maren`, `Moss`, `Tessa`, `Pip`)
- `mcp-client.js` — JSON-RPC 2.0 HTTP connector for `/api/mcp` with offline simulator fallback
- `theme-engine.js` — Live theme persistence, background image loader, and custom CSS injector
- `window-manager.js` — Pointer-event drag, resize, snap-to-grid, z-order, and tiling engine
- `app.js` — Full desktop orchestration runtime
- `avatars/` — Bundled local portrait images
