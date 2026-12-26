// FriendBot OS — Standalone Desktop Environment Runtime (zero node_modules)
(function () {
  const STATE_KEY = 'friendbot-os-state-v1';
  const theme = window.FriendBotTheme.loadTheme();

  let characters = structuredClone(window.RIGFORGE_DEFAULTS);
  let windows = [];
  let activeBroadcast = '';
  let mcpEndpoint = '/api/mcp';
  let totalTokens = 0;
  let stageBusy = false;
  let focusedWindowId = null;
  let viewMode = 'text';
  let stageBg = 'dim-studio';
  let stageCustomBg = '';
  let spatialEnabled = true;
  let duckingEnabled = true;
  const speakingState = new Map(); // windowId -> { startedAt, durationMs, timerId, text }
  let visemeRaf = null;

  const VISEME_SHAPES = {
    REST: { open: 0.08, width: 0.85 },
    MBP: { open: 0.05, width: 0.92 },
    FV: { open: 0.24, width: 1.05 },
    EE: { open: 0.42, width: 1.2 },
    AA: { open: 0.92, width: 1.02 },
    OH: { open: 0.78, width: 0.68 },
    OO: { open: 0.52, width: 0.54 },
    SZ: { open: 0.28, width: 1.12 },
  };

  function charToViseme(ch) {
    const c = ch.toLowerCase();
    if ('mbp'.includes(c)) return 'MBP';
    if ('fv'.includes(c)) return 'FV';
    if ('ei'.includes(c)) return 'EE';
    if (c === 'a') return 'AA';
    if (c === 'o') return 'OH';
    if ('uw'.includes(c)) return 'OO';
    if ('szctd'.includes(c)) return 'SZ';
    return 'REST';
  }

  function startAgentSpeech(win, char, text) {
    if (win.muted) return;
    const prev = speakingState.get(win.windowId);
    if (prev && prev.timerId) clearTimeout(prev.timerId);
    const line = String(text || char.appearance.idleMood || `${char.name} ready.`);
    const durationMs = Math.min(6000, Math.max(2200, line.length * 72));
    const startedAt = performance.now();
    const timerId = setTimeout(() => {
      speakingState.delete(win.windowId);
      renderStageTiles();
    }, durationMs);
    speakingState.set(win.windowId, { startedAt, durationMs, timerId, text: line });

    // Best-effort browser TTS (do not cancel other simultaneous agents)
    if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(line);
      u.pitch = (char.voice && char.voice.pitch) || 1;
      u.rate = (char.voice && char.voice.speed) || 1;
      window.speechSynthesis.speak(u);
    }

    ensureVisemeLoop();
    renderStageTiles();
  }

  function stopAgentSpeech(windowId) {
    if (window.FriendBotAudioMixer) window.FriendBotAudioMixer.stopChannel(windowId);
    const st = speakingState.get(windowId);
    if (st && st.timerId) clearTimeout(st.timerId);
    speakingState.delete(windowId);
    renderStageTiles();
  }

  function ensureVisemeLoop() {
    if (visemeRaf !== null) return;
    const tick = () => {
      if (speakingState.size === 0 || viewMode !== 'stage') {
        visemeRaf = null;
        return;
      }
      const now = performance.now();
      const directorSpeaking =
        duckingEnabled &&
        windows.some((w) => {
          const c = findChar(w.characterId);
          return c && c.role === 'director' && !w.muted && speakingState.has(w.windowId);
        });
      speakingState.forEach((st, winId) => {
        const tile = document.querySelector(`[data-stage-win="${winId}"]`);
        if (!tile) return;
        const win = windows.find((w) => w.windowId === winId);
        const char = win ? findChar(win.characterId) : null;
        const ducked = Boolean(directorSpeaking && char && char.role !== 'director');
        tile.dataset.ducked = ducked ? 'true' : 'false';

        const elapsed = (now - st.startedAt) % Math.max(600, st.text.length * 72);
        const idx = Math.floor(elapsed / 72) % Math.max(1, st.text.length);
        const code = charToViseme(st.text[idx] || ' ');
        const shape = VISEME_SHAPES[code] || VISEME_SHAPES.REST;
        const liveAmp = window.FriendBotAudioMixer ? window.FriendBotAudioMixer.getAmplitude(winId) : 0;
        const open = liveAmp > 0.01 ? Math.min(1, Math.max(0.06, shape.open * 0.45 + liveAmp * 0.65)) : shape.open;

        tile.dataset.viseme = code;
        const mouth = tile.querySelector('ellipse');
        if (mouth) {
          mouth.setAttribute('rx', String(Math.max(5, 10 * shape.width)));
          mouth.setAttribute('ry', String(Math.max(1.4, 7.5 * open)));
        }
        const label = tile.querySelector('[data-stage-status]');
        if (label) label.textContent = ducked ? `Ducked · ${code}` : `Speaking · ${code}`;
      });
      visemeRaf = setTimeout(tick, 65);
    };
    visemeRaf = setTimeout(tick, 65);
  }

  function applyStageBg() {
    const overlay = document.getElementById('stage-overlay');
    const fileLabel = document.getElementById('stage-bg-file-label');
    if (!overlay) return;
    overlay.setAttribute('data-stage-bg', stageBg);
    if (fileLabel) fileLabel.hidden = stageBg !== 'custom';
    if (stageBg === 'custom' && stageCustomBg) {
      overlay.style.backgroundImage = `linear-gradient(rgba(5,7,13,0.42), rgba(5,7,13,0.62)), url("${stageCustomBg}")`;
    } else {
      overlay.style.backgroundImage = '';
    }
  }

  function syncViewModeUI() {
    const overlay = document.getElementById('stage-overlay');
    const winLayer = document.getElementById('windows-layer');
    const toggleBtn = document.getElementById('stage-mode-btn');
    const controls = document.getElementById('stage-mode-controls');
    const inStage = viewMode === 'stage';

    if (overlay) overlay.hidden = !inStage;
    if (winLayer) winLayer.hidden = inStage;
    if (controls) controls.hidden = !inStage;
    if (toggleBtn) {
      toggleBtn.textContent = inStage ? 'Text View' : 'Stage View';
      toggleBtn.setAttribute('aria-pressed', String(inStage));
    }

    if (inStage) {
      applyStageBg();
      renderStageTiles();
      ensureVisemeLoop();
    } else {
      renderWindows();
    }
  }

  function renderStageTiles() {
    if (viewMode !== 'stage') return;
    const layer = document.getElementById('stage-tiles-layer');
    if (!layer) return;
    layer.innerHTML = '';

    const overlay = document.getElementById('stage-overlay');
    const viewport = overlay ? overlay.getBoundingClientRect() : { width: 1280, height: 720 };
    const directorSpeaking =
      duckingEnabled &&
      windows.some((w) => {
        const c = findChar(w.characterId);
        return c && c.role === 'director' && !w.muted && speakingState.has(w.windowId);
      });

    windows.forEach((win) => {
      const char = findChar(win.characterId);
      if (!char) return;
      const app = char.appearance || {};
      const habitat = app.habitat || {
        label: 'Stage',
        accentHex: app.accentColor || '#60a5fa',
        backgroundCss: 'radial-gradient(circle at 50% 25%, rgba(96,165,250,0.2), transparent 60%), #11161d',
      };
      const idle = app.idleAnimation || 'breathing';
      const speaking = !win.muted && speakingState.has(win.windowId);
      const ducked = Boolean(speaking && directorSpeaking && char.role !== 'director');
      const mix = window.FriendBotAudioMixer
        ? window.FriendBotAudioMixer.computeSpatialMix({ x: win.x, y: win.y, w: win.w, h: win.h }, viewport)
        : { pan: 0, gain: 1 };
      const panLabel =
        spatialEnabled && window.FriendBotAudioMixer ? window.FriendBotAudioMixer.formatPanLabel(mix.pan) : '';
      const latestAgentMsg = [...win.messages].reverse().find((m) => m.role === 'agent');
      const speechSample = (latestAgentMsg && latestAgentMsg.text) || app.idleMood || `${char.name} ready.`;

      const tile = document.createElement('section');
      tile.className = 'stage-tile';
      tile.dataset.stageWin = win.windowId;
      tile.dataset.speaking = speaking ? 'true' : 'false';
      tile.dataset.ducked = ducked ? 'true' : 'false';
      tile.dataset.pan = String(mix.pan);
      tile.dataset.gain = String(mix.gain);
      tile.dataset.viseme = 'REST';
      tile.setAttribute('aria-label', `${char.name} stage tile`);
      tile.style.left = `${win.x}px`;
      tile.style.top = `${win.y}px`;
      tile.style.width = `${win.w}px`;
      tile.style.height = `${win.h}px`;
      tile.style.zIndex = String(win.z);
      tile.style.background = habitat.backgroundCss;
      tile.style.setProperty('--tile-accent', habitat.accentHex);
      tile.style.borderColor = speaking ? habitat.accentHex : `${habitat.accentHex}77`;
      tile.style.boxShadow = speaking
        ? `0 0 0 1px ${habitat.accentHex}, 0 0 28px ${habitat.accentHex}${ducked ? '33' : '55'}`
        : `0 10px 30px rgba(0,0,0,0.45), 0 0 16px ${habitat.accentHex}22`;

      const earHtml =
        app.earStyle === 'antenna'
          ? `<div class="stage-ears ${idle === 'ear-twitch' ? 'idle-ear-twitch' : ''}"><span style="display:block;width:2px;height:18px;background:${escapeHtml(habitat.accentHex)}"></span><span style="display:block;width:2px;height:22px;background:${escapeHtml(habitat.accentHex)}"></span></div>`
          : app.earStyle === 'bot-fin'
            ? `<div class="stage-ears ${idle === 'ear-twitch' ? 'idle-ear-twitch' : ''}"><span style="display:block;width:12px;height:14px;border-radius:8px 8px 0 0;border:1px solid ${escapeHtml(habitat.accentHex)};border-bottom:none;background:${escapeHtml(habitat.accentHex)}33"></span><span style="display:block;width:12px;height:14px;border-radius:8px 8px 0 0;border:1px solid ${escapeHtml(habitat.accentHex)};border-bottom:none;background:${escapeHtml(habitat.accentHex)}33"></span></div>`
            : '';

      const tailHtml =
        app.tailStyle === 'cable'
          ? `<svg class="stage-tail ${idle === 'tail-flick' ? 'idle-tail-flick' : ''}" viewBox="0 0 64 40" aria-hidden="true"><path d="M2 24 C20 6, 38 36, 58 14" fill="none" stroke="${escapeHtml(habitat.accentHex)}" stroke-width="2.5" stroke-linecap="round"/></svg>`
          : app.tailStyle === 'pointer'
            ? `<svg class="stage-tail ${idle === 'tail-flick' ? 'idle-tail-flick' : ''}" viewBox="0 0 64 40" aria-hidden="true"><path d="M2 20 Q28 4 56 18 Q36 28 2 20 Z" fill="${escapeHtml(habitat.accentHex)}88" stroke="${escapeHtml(habitat.accentHex)}" stroke-width="1.5"/></svg>`
            : '';

      const bodyIdle = idle === 'head-tilt' ? 'idle-head-tilt' : 'idle-breathing';
      tile.innerHTML = `
        <div class="stage-tile-header">
          <span data-stage-habitat>${escapeHtml(habitat.label)}${panLabel ? ` · ${escapeHtml(panLabel)}` : ''}</span>
          <span data-stage-status>${speaking ? (ducked ? 'Ducked' : 'Speaking') : escapeHtml(idle)}</span>
        </div>
        <div class="stage-tile-body">
          <div class="stage-avatar-rig ${bodyIdle}">
            ${tailHtml}
            ${earHtml}
            <div class="stage-portrait-ring">
              <img src="${escapeHtml(app.avatarUrl || '')}" alt="${escapeHtml(char.name)} live avatar" />
            </div>
            <div class="stage-viseme-pill" aria-hidden="true">
              <svg viewBox="0 0 40 20" width="34" height="16">
                <ellipse cx="20" cy="10" rx="8.5" ry="1.4" fill="${speaking ? escapeHtml(habitat.accentHex) : '#64748b'}" />
              </svg>
            </div>
          </div>
        </div>
        <div class="stage-tile-footer">
          <div>
            <p class="stage-tile-name">${escapeHtml(char.name)}</p>
            <p class="stage-tile-sub">${escapeHtml(char.role === 'director' ? 'Director' : 'FriendBot')} · ${escapeHtml(char.model.modelClass)}</p>
          </div>
          <div class="stage-tile-actions">
            <button type="button" class="mini-btn" data-st-act="speak" ${win.muted ? 'disabled' : ''}>Speak</button>
            <button type="button" class="mini-btn" data-st-act="mute" aria-label="${win.muted ? 'Unmute' : 'Mute'} ${escapeHtml(char.name)}">${win.muted ? 'Muted' : 'Mute'}</button>
          </div>
        </div>
        <div class="resize-handle"></div>
      `;

      tile.querySelector('[data-st-act="speak"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        startAgentSpeech(win, char, speechSample);
      });

      tile.querySelector('[data-st-act="mute"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        win.muted = !win.muted;
        if (win.muted) stopAgentSpeech(win.windowId);
        persist();
        renderStageTiles();
      });

      window.FriendBotWM.attachWindowInteractions({
        el: tile,
        handleEl: tile.querySelector('.stage-tile-header'),
        resizeEl: tile.querySelector('.resize-handle'),
        state: win,
        getSnap: () => Boolean(theme.snapGrid),
        onChange: () => {
          persist();
          if (window.FriendBotAudioMixer) {
            const vp = overlay ? overlay.getBoundingClientRect() : { width: 1280, height: 720 };
            const nextMix = window.FriendBotAudioMixer.computeSpatialMix(
              { x: win.x, y: win.y, w: win.w, h: win.h },
              vp,
            );
            window.FriendBotAudioMixer.updateSpatial(win.windowId, nextMix.pan, nextMix.gain);
            tile.dataset.pan = String(nextMix.pan);
            tile.dataset.gain = String(nextMix.gain);
            const hSpan = tile.querySelector('[data-stage-habitat]');
            if (hSpan) {
              const pLabel = spatialEnabled ? window.FriendBotAudioMixer.formatPanLabel(nextMix.pan) : '';
              hSpan.textContent = `${habitat.label}${pLabel ? ` · ${pLabel}` : ''}`;
            }
          }
        },
        onFocus: (id) => {
          focusedWindowId = id;
          renderTaskbar();
        },
      });

      layer.appendChild(tile);
    });
  }

  function loadPersisted() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (Array.isArray(saved.characters) && saved.characters.length) {
        characters = saved.characters;
      }
      if (Array.isArray(saved.windows)) {
        windows = saved.windows;
      }
      if (typeof saved.activeBroadcast === 'string') {
        activeBroadcast = saved.activeBroadcast;
      }
      if (typeof saved.mcpEndpoint === 'string') {
        mcpEndpoint = saved.mcpEndpoint;
      }
      if (typeof saved.totalTokens === 'number') {
        totalTokens = saved.totalTokens;
      }
    } catch {
      // ignore corrupted state
    }
  }

  function persist() {
    try {
      localStorage.setItem(
        STATE_KEY,
        JSON.stringify({ characters, windows, activeBroadcast, mcpEndpoint, totalTokens }),
      );
    } catch {
      // ignore quota errors
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function findChar(id) {
    return characters.find((c) => c.id === id) || null;
  }

  function seedDefaultWindows() {
    const desktop = document.getElementById('desktop-surface');
    const rect = desktop ? desktop.getBoundingClientRect() : { width: 1280, height: 720 };
    const slots = window.FriendBotWM.computeTiledLayout(characters.length, rect);
    windows = characters.map((char, idx) => ({
      windowId: `win-${char.id}`,
      characterId: char.id,
      x: slots[idx].x,
      y: slots[idx].y,
      w: slots[idx].w,
      h: slots[idx].h,
      z: 10 + idx,
      minimized: false,
      maximized: false,
      muted: false,
      ragOpen: false,
      settingsOpen: false,
      messages: [
        {
          role: 'system',
          sender: 'Stage',
          text: `${char.appearance.idleMood}. Ready for local MCP or direct prompts.`,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ],
    }));
    focusedWindowId = windows[0] ? windows[0].windowId : null;
  }

  function speakText(text, char, muted) {
    if (muted || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.pitch = (char.voice && char.voice.pitch) || 1;
    u.rate = (char.voice && char.voice.speed) || 1;
    window.speechSynthesis.speak(u);
  }

  function updateTray() {
    const botsEl = document.getElementById('tray-bots');
    const tokEl = document.getElementById('tray-tokens');
    const statusEl = document.getElementById('tray-status');
    const clockEl = document.getElementById('tray-clock');

    const activeBots = windows.filter((w) => !w.minimized).length;
    if (botsEl) botsEl.textContent = `Bots: ${activeBots}/${windows.length}`;
    if (tokEl) tokEl.textContent = `${totalTokens} tok`;
    if (statusEl) statusEl.textContent = stageBusy ? 'Running' : 'Ready';
    if (clockEl) {
      clockEl.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
  }

  async function refreshHostMetrics() {
    const cpuEl = document.getElementById('tray-cpu');
    if (!cpuEl) return;
    try {
      const res = await fetch('/api/launch-status');
      if (!res.ok) throw new Error();
      const data = await res.json();
      cpuEl.textContent = `MEM ${data.memoryMb}MB`;
    } catch {
      cpuEl.textContent = 'LOCAL';
    }
  }

  function renderBroadcast() {
    const banner = document.getElementById('broadcast-banner');
    const textEl = document.getElementById('broadcast-text');
    if (!banner || !textEl) return;
    banner.hidden = !activeBroadcast;
    textEl.textContent = activeBroadcast;
  }

  function renderTaskbar() {
    const bar = document.getElementById('taskbar-windows');
    if (!bar) return;
    bar.innerHTML = '';
    windows.forEach((win) => {
      const char = findChar(win.characterId);
      if (!char) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'task-item';
      if (win.minimized) btn.classList.add('minimized');
      if (win.windowId === focusedWindowId && !win.minimized) btn.classList.add('active');
      btn.textContent = char.name;
      btn.addEventListener('click', () => {
        if (win.minimized) {
          win.minimized = false;
        }
        focusedWindowId = win.windowId;
        win.z = window.FriendBotWM.nextZ();
        persist();
        renderWindows();
        renderTaskbar();
      });
      bar.appendChild(btn);
    });
  }

  async function sendMessageToWindow(win, promptText, isBroadcast) {
    const char = findChar(win.characterId);
    if (!char) return;

    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    win.messages.push({
      role: isBroadcast ? 'system' : 'user',
      sender: isBroadcast ? 'Director Broadcast' : 'You',
      text: promptText,
      time,
    });
    persist();
    renderWindows();

    stageBusy = true;
    updateTray();
    const res = await window.FriendBotMCP.runInference({
      character: char,
      prompt: promptText,
      broadcast: activeBroadcast,
    });
    totalTokens += res.tokens;
    win.messages.push({
      role: 'agent',
      sender: `${char.name} (${res.backend} · ${res.latencyMs}ms)`,
      text: res.text,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
    stageBusy = false;
    persist();
    renderWindows();
    updateTray();
    speakText(res.text, char, win.muted);
  }

  function renderWindows() {
    if (viewMode === 'stage') {
      renderStageTiles();
      renderTaskbar();
      updateTray();
      return;
    }
    const layer = document.getElementById('windows-layer');
    if (!layer) return;
    layer.innerHTML = '';

    windows.forEach((win) => {
      const char = findChar(win.characterId);
      if (!char) return;

      const el = document.createElement('section');
      el.className = 'os-window';
      el.setAttribute('aria-label', `${char.name} window`);
      el.dataset.windowId = win.windowId;
      if (win.minimized) el.classList.add('minimized');
      if (win.maximized) el.classList.add('maximized');
      if (win.windowId === focusedWindowId) el.classList.add('focused');

      el.style.left = `${win.x}px`;
      el.style.top = `${win.y}px`;
      el.style.width = `${win.w}px`;
      el.style.height = `${win.h}px`;
      el.style.zIndex = String(win.z);
      el.style.setProperty('--win-accent', char.appearance.accentColor || theme.accent);

      const header = document.createElement('div');
      header.className = 'win-header';
      header.innerHTML = `
        <div class="win-title-group">
          <img class="win-avatar-mini" src="${escapeHtml(char.appearance.avatarUrl || '')}" alt="${escapeHtml(char.name)} avatar" onerror="this.style.display='none'" />
          <span class="win-title">${escapeHtml(char.name)}</span>
          <span class="win-role">${escapeHtml(char.role === 'director' ? 'Director' : char.model.modelClass)}</span>
        </div>
        <div class="win-controls">
          <button type="button" class="win-ctrl-btn" data-act="mute" title="${win.muted ? 'Unmute' : 'Mute'}" aria-label="${win.muted ? 'Unmute' : 'Mute'} ${escapeHtml(char.name)}">${win.muted ? '🔇' : '🔊'}</button>
          <button type="button" class="win-ctrl-btn" data-act="settings" title="Window settings" aria-label="Settings for ${escapeHtml(char.name)}">⚙</button>
          <button type="button" class="win-ctrl-btn" data-act="min" title="Minimize" aria-label="Minimize ${escapeHtml(char.name)}">_</button>
          <button type="button" class="win-ctrl-btn" data-act="max" title="${win.maximized ? 'Restore' : 'Maximize'}" aria-label="${win.maximized ? 'Restore' : 'Maximize'} ${escapeHtml(char.name)}">□</button>
          <button type="button" class="win-ctrl-btn close" data-act="close" title="Close" aria-label="Close ${escapeHtml(char.name)}">✕</button>
        </div>
      `;

      el.appendChild(header);

      if (win.settingsOpen) {
        const drawer = document.createElement('div');
        drawer.className = 'win-settings-drawer';
        drawer.innerHTML = `
          <div class="win-settings-row">
            <label>Backend</label>
            <select data-set="engine">
              <option value="local-sim" ${char.model.engine === 'local-sim' ? 'selected' : ''}>local-sim</option>
              <option value="llama.cpp" ${char.model.engine === 'llama.cpp' ? 'selected' : ''}>llama.cpp</option>
            </select>
          </div>
          <div class="win-settings-row">
            <label>Endpoint</label>
            <input type="url" data-set="endpoint" value="${escapeHtml(char.model.endpointUrl)}" />
          </div>
          <div class="win-settings-row">
            <label>Model</label>
            <input type="text" data-set="modelId" value="${escapeHtml(char.model.modelId)}" />
          </div>
        `;
        drawer.querySelector('[data-set="engine"]').addEventListener('change', (e) => {
          char.model.engine = e.target.value;
          persist();
          renderWindows();
          renderModelsMatrix();
        });
        drawer.querySelector('[data-set="endpoint"]').addEventListener('change', (e) => {
          char.model.endpointUrl = e.target.value;
          persist();
          renderLaunchScript();
        });
        drawer.querySelector('[data-set="modelId"]').addEventListener('change', (e) => {
          char.model.modelId = e.target.value;
          persist();
          renderLaunchScript();
        });
        el.appendChild(drawer);
      }

      const meta = document.createElement('div');
      meta.className = 'win-meta-strip';
      meta.innerHTML = `
        <span class="mono">${escapeHtml(char.model.engine)} · ${escapeHtml(char.title)}</span>
        <button type="button" class="rag-toggle-btn" data-act="rag">${win.ragOpen ? 'Hide RAG' : `RAG (${char.knowledgeBase.length})`}</button>
      `;
      el.appendChild(meta);

      if (win.ragOpen) {
        const rag = document.createElement('div');
        rag.className = 'win-rag-panel';
        if (!char.knowledgeBase.length) {
          rag.innerHTML = '<span class="muted">No local RAG notes attached.</span>';
        } else {
          rag.innerHTML = char.knowledgeBase
            .map(
              (entry) =>
                `<div class="win-rag-item"><strong>${escapeHtml(entry.title)}</strong><div>${escapeHtml(entry.content)}</div></div>`,
            )
            .join('');
        }
        el.appendChild(rag);
      }

      const chat = document.createElement('div');
      chat.className = 'win-chat';
      chat.style.fontFamily = char.appearance.fontFamily || 'inherit';
      chat.innerHTML = win.messages
        .map(
          (m) => `
          <div class="chat-msg ${escapeHtml(m.role)}" style="${m.role === 'agent' ? `border-color:${escapeHtml(char.appearance.accentColor || '#3b82f6')}55` : ''}">
            <div class="chat-msg-head">
              <strong>${escapeHtml(m.sender)}</strong>
              <span class="mono">${escapeHtml(m.time || '')}</span>
            </div>
            <div>${escapeHtml(m.text)}</div>
          </div>
        `,
        )
        .join('');
      el.appendChild(chat);
      requestAnimationFrame(() => {
        chat.scrollTop = chat.scrollHeight;
      });

      const inputBar = document.createElement('form');
      inputBar.className = 'win-input-bar';
      inputBar.innerHTML = `
        <input class="win-input" type="text" placeholder="Message ${escapeHtml(char.name)}..." aria-label="Message ${escapeHtml(char.name)}" />
        <button type="button" class="win-voice-btn" title="Voice input (local STT)" aria-label="Dictate to ${escapeHtml(char.name)}">Mic</button>
        <button type="submit" class="win-send-btn">Send</button>
      `;
      const inputEl = inputBar.querySelector('.win-input');
      const voiceBtn = inputBar.querySelector('.win-voice-btn');

      inputBar.addEventListener('submit', (e) => {
        e.preventDefault();
        const text = inputEl.value.trim();
        if (!text) return;
        inputEl.value = '';
        void sendMessageToWindow(win, text, false);
      });

      voiceBtn.addEventListener('click', () => {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) {
          win.messages.push({
            role: 'system',
            sender: 'Audio Bridge',
            text: 'Browser speech recognition unavailable here. Connect Whisper.cpp on port 9000 or type directly.',
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          });
          renderWindows();
          return;
        }
        const rec = new SR();
        voiceBtn.classList.add('active');
        rec.onresult = (ev) => {
          const transcript = ev.results?.[0]?.[0]?.transcript || '';
          inputEl.value = transcript;
        };
        rec.onend = () => voiceBtn.classList.remove('active');
        rec.onerror = () => voiceBtn.classList.remove('active');
        rec.start();
      });

      el.appendChild(inputBar);

      const resize = document.createElement('div');
      resize.className = 'resize-handle';
      el.appendChild(resize);

      el.querySelectorAll('[data-act]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const act = btn.getAttribute('data-act');
          if (act === 'mute') {
            win.muted = !win.muted;
          } else if (act === 'settings') {
            win.settingsOpen = !win.settingsOpen;
          } else if (act === 'rag') {
            win.ragOpen = !win.ragOpen;
          } else if (act === 'min') {
            win.minimized = true;
          } else if (act === 'max') {
            win.maximized = !win.maximized;
          } else if (act === 'close') {
            windows = windows.filter((item) => item.windowId !== win.windowId);
          }
          persist();
          renderWindows();
          renderTaskbar();
          updateTray();
        });
      });

      window.FriendBotWM.attachWindowInteractions({
        el,
        handleEl: header,
        resizeEl: resize,
        state: win,
        getSnap: () => Boolean(theme.snapGrid),
        onChange: persist,
        onFocus: (id) => {
          focusedWindowId = id;
          renderTaskbar();
        },
      });

      layer.appendChild(el);
    });

    renderTaskbar();
    updateTray();
  }

  function renderCommandLists() {
    // RigForge character loader list
    const list = document.getElementById('rigforge-list');
    if (list) {
      list.innerHTML = '';
      characters.forEach((char) => {
        const card = document.createElement('div');
        card.className = 'list-card';
        card.innerHTML = `
          <div class="list-card-meta">
            <img class="win-avatar-mini" src="${escapeHtml(char.appearance.avatarUrl || '')}" alt="${escapeHtml(char.name)}" onerror="this.style.display='none'" />
            <div>
              <strong>${escapeHtml(char.name)}</strong>
              <div class="muted" style="font-size:11px">${escapeHtml(char.role)} · ${escapeHtml(char.model.modelClass)}</div>
            </div>
          </div>
          <button type="button" class="secondary-btn">Mount</button>
        `;
        card.querySelector('button').addEventListener('click', () => {
          const offset = (windows.length % 5) * 26;
          const newWin = {
            windowId: `win-${char.id}-${Date.now().toString(36).slice(-4)}`,
            characterId: char.id,
            x: 110 + offset,
            y: 40 + offset,
            w: 440,
            h: 340,
            z: window.FriendBotWM.nextZ(),
            minimized: false,
            maximized: false,
            muted: false,
            ragOpen: false,
            settingsOpen: false,
            messages: [
              {
                role: 'system',
                sender: 'Stage',
                text: `Mounted ${char.name} (.rigforge) into standalone window.`,
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              },
            ],
          };
          windows.push(newWin);
          focusedWindowId = newWin.windowId;
          persist();
          renderWindows();
          toggleCommandMenu(false);
        });
        list.appendChild(card);
      });
    }

    // Director swap selector
    const dirSelect = document.getElementById('director-swap-select');
    if (dirSelect) {
      dirSelect.innerHTML = characters
        .map(
          (c) =>
            `<option value="${escapeHtml(c.id)}" ${c.role === 'director' ? 'selected' : ''}>${escapeHtml(c.name)} (${escapeHtml(c.model.modelClass)})</option>`,
        )
        .join('');
    }

    renderModelsMatrix();
    renderLaunchScript();
  }

  function renderModelsMatrix() {
    const matrix = document.getElementById('models-matrix');
    if (!matrix) return;
    matrix.innerHTML = '';
    characters.forEach((char) => {
      const card = document.createElement('div');
      card.className = 'list-card';
      card.innerHTML = `
        <div style="min-width:0">
          <strong>${escapeHtml(char.name)}</strong>
          <div class="muted mono" style="font-size:10.5px">${escapeHtml(char.model.modelId)}</div>
        </div>
        <select class="field-input mono" style="width:112px;padding:4px 6px;font-size:11px">
          <option value="local-sim" ${char.model.engine === 'local-sim' ? 'selected' : ''}>local-sim</option>
          <option value="llama.cpp" ${char.model.engine === 'llama.cpp' ? 'selected' : ''}>llama.cpp</option>
        </select>
      `;
      card.querySelector('select').addEventListener('change', (e) => {
        char.model.engine = e.target.value;
        persist();
        renderWindows();
      });
      matrix.appendChild(card);
    });
  }

  function renderLaunchScript() {
    const box = document.getElementById('launch-script-preview');
    if (box) {
      box.value = window.FriendBotMCP.buildLaunchScript(characters);
    }
  }

  function toggleCommandMenu(force) {
    const menu = document.getElementById('command-menu');
    const btn = document.getElementById('start-btn');
    if (!menu || !btn) return;
    const nextOpen = typeof force === 'boolean' ? force : menu.hidden;
    menu.hidden = !nextOpen;
    btn.setAttribute('aria-expanded', String(nextOpen));
    if (nextOpen) renderCommandLists();
  }

  function openMenuTab(tabId) {
    toggleCommandMenu(true);
    document.querySelectorAll('[data-menu-tab]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-menu-tab') === tabId);
    });
    document.querySelectorAll('[data-menu-panel]').forEach((p) => {
      p.classList.toggle('active', p.getAttribute('data-menu-panel') === tabId);
    });
  }

  function tileAllWindows() {
    const desktop = document.getElementById('desktop-surface');
    const rect = desktop ? desktop.getBoundingClientRect() : { width: 1280, height: 720 };
    const visible = windows.filter((w) => !w.minimized);
    const slots = window.FriendBotWM.computeTiledLayout(visible.length, rect);
    visible.forEach((win, i) => {
      win.maximized = false;
      win.x = slots[i].x;
      win.y = slots[i].y;
      win.w = slots[i].w;
      win.h = slots[i].h;
    });
    persist();
    renderWindows();
  }

  async function probeAllServers() {
    const list = document.getElementById('server-status-list');
    if (!list) return;
    list.innerHTML = '<div class="muted small">Checking local endpoints...</div>';
    const items = [];

    try {
      const rpc = await window.FriendBotMCP.jsonRpc(mcpEndpoint, 'tools/list');
      const count = rpc?.result?.tools?.length ?? 0;
      items.push({ label: 'MCP Backbone', detail: `Online (${count} tools)` });
    } catch {
      items.push({ label: 'MCP Backbone', detail: 'Offline (standalone mode)' });
    }

    for (const c of characters) {
      const p = await window.FriendBotMCP.probeEndpoint(c.model.endpointUrl);
      items.push({ label: `${c.name} (llama.cpp)`, detail: p.detail });
    }

    list.innerHTML = items
      .map(
        (it) =>
          `<div class="list-card"><strong>${escapeHtml(it.label)}</strong><span class="mono" style="font-size:11px">${escapeHtml(it.detail)}</span></div>`,
      )
      .join('');
  }

  function bindGlobalEvents() {
    document.getElementById('start-btn')?.addEventListener('click', () => toggleCommandMenu());
    document.getElementById('command-close-btn')?.addEventListener('click', () => toggleCommandMenu(false));

    document.querySelectorAll('[data-menu-tab]').forEach((btn) => {
      btn.addEventListener('click', () => openMenuTab(btn.getAttribute('data-menu-tab')));
    });

    document.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.getAttribute('data-action');
        if (act === 'open-menu') openMenuTab('stage');
        else if (act === 'open-add') openMenuTab('add');
        else if (act === 'open-themes') openMenuTab('themes');
        else if (act === 'tile-windows') tileAllWindows();
        else if (act === 'probe-mcp') {
          openMenuTab('servers');
          void probeAllServers();
        }
      });
    });

    document.getElementById('tile-windows-btn')?.addEventListener('click', tileAllWindows);

    document.getElementById('send-broadcast-btn')?.addEventListener('click', () => {
      const input = document.getElementById('stage-broadcast-input');
      const text = input ? input.value.trim() : '';
      if (!text) return;
      activeBroadcast = text;
      input.value = '';
      renderBroadcast();
      persist();
      windows.filter((w) => !w.minimized).forEach((win) => void sendMessageToWindow(win, text, true));
      toggleCommandMenu(false);
    });

    document.getElementById('broadcast-clear-btn')?.addEventListener('click', () => {
      activeBroadcast = '';
      renderBroadcast();
      persist();
    });

    document.getElementById('swap-director-btn')?.addEventListener('click', () => {
      const sel = document.getElementById('director-swap-select');
      const targetId = sel ? sel.value : '';
      characters.forEach((c) => {
        c.role = c.id === targetId ? 'director' : 'friendbot';
      });
      persist();
      renderWindows();
      renderCommandLists();
    });

    document.getElementById('snap-grid-toggle')?.addEventListener('change', (e) => {
      theme.snapGrid = e.target.checked;
      window.FriendBotTheme.applyTheme(theme);
    });

    document.getElementById('reset-stage-btn')?.addEventListener('click', () => {
      characters = structuredClone(window.RIGFORGE_DEFAULTS);
      activeBroadcast = '';
      totalTokens = 0;
      seedDefaultWindows();
      persist();
      renderBroadcast();
      renderWindows();
      renderCommandLists();
      toggleCommandMenu(false);
    });

    document.getElementById('rigforge-file-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      const status = document.getElementById('rigforge-import-status');
      if (!file || !status) return;
      try {
        const parsed = JSON.parse(await file.text());
        if (!parsed.name || !parsed.systemPrompt) {
          throw new Error('Missing required "name" or "systemPrompt" fields.');
        }
        parsed.id = parsed.id || `imported-${Date.now().toString(36)}`;
        parsed.role = parsed.role === 'director' ? 'director' : 'friendbot';
        parsed.model = parsed.model || {
          engine: 'local-sim',
          modelClass: '1B-3B',
          modelId: 'local.gguf',
          endpointUrl: 'http://127.0.0.1:8084/v1/chat/completions',
          contextSize: 4096,
          temperature: 0.6,
          maxTokens: 200,
        };
        parsed.appearance = parsed.appearance || {
          avatarUrl: './avatars/pip.jpg',
          accentColor: theme.accent,
          fontFamily: 'inherit',
          idleMood: 'Imported from .rigforge',
        };
        parsed.knowledgeBase = Array.isArray(parsed.knowledgeBase) ? parsed.knowledgeBase : [];
        characters.push(parsed);
        persist();
        renderCommandLists();
        status.hidden = false;
        status.textContent = `Imported "${parsed.name}". Click Mount above to open window.`;
      } catch (err) {
        status.hidden = false;
        status.textContent = `Import error: ${err.message}`;
      }
      e.target.value = '';
    });

    // Theme controls
    document.querySelectorAll('[data-mode-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        theme.mode = btn.getAttribute('data-mode-pick');
        window.FriendBotTheme.applyTheme(theme);
      });
    });

    document.querySelectorAll('[data-style-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        theme.style = btn.getAttribute('data-style-pick');
        window.FriendBotTheme.applyTheme(theme);
      });
    });

    document.querySelectorAll('[data-accent-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        theme.accent = btn.getAttribute('data-accent-pick');
        window.FriendBotTheme.applyTheme(theme);
      });
    });

    document.getElementById('bg-image-input')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        theme.bgImage = String(reader.result || '');
        window.FriendBotTheme.applyTheme(theme);
      };
      reader.readAsDataURL(file);
    });

    document.getElementById('bg-clear-btn')?.addEventListener('click', () => {
      theme.bgImage = '';
      window.FriendBotTheme.applyTheme(theme);
    });

    document.getElementById('custom-css-apply')?.addEventListener('click', () => {
      const input = document.getElementById('custom-css-input');
      theme.customCss = input ? input.value : '';
      window.FriendBotTheme.applyTheme(theme);
    });

    document.getElementById('custom-css-clear')?.addEventListener('click', () => {
      theme.customCss = '';
      const input = document.getElementById('custom-css-input');
      if (input) input.value = '';
      window.FriendBotTheme.applyTheme(theme);
    });

    document.getElementById('custom-css-file')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      theme.customCss = await file.text();
      window.FriendBotTheme.applyTheme(theme);
    });

    document.getElementById('mcp-endpoint-input')?.addEventListener('change', (e) => {
      mcpEndpoint = e.target.value.trim() || '/api/mcp';
      persist();
    });

    document.getElementById('probe-servers-btn')?.addEventListener('click', () => void probeAllServers());

    document.getElementById('download-launch-btn')?.addEventListener('click', () => {
      const script = window.FriendBotMCP.buildLaunchScript(characters);
      const blob = new Blob([script], { type: 'text/x-shellscript' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'launch-stage-local.sh';
      a.click();
      URL.revokeObjectURL(url);
    });

    // Stage View controls
    document.getElementById('stage-mode-btn')?.addEventListener('click', () => {
      toggleCommandMenu(false);
      viewMode = viewMode === 'text' ? 'stage' : 'text';
      syncViewModeUI();
    });

    document.getElementById('stage-bg-select')?.addEventListener('change', (e) => {
      stageBg = e.target.value;
      applyStageBg();
    });

    document.getElementById('stage-bg-file')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        stageCustomBg = String(reader.result || '');
        stageBg = 'custom';
        applyStageBg();
      };
      reader.readAsDataURL(file);
    });

    document.getElementById('stage-spatial-btn')?.addEventListener('click', (e) => {
      spatialEnabled = !spatialEnabled;
      e.currentTarget.classList.toggle('active', spatialEnabled);
      e.currentTarget.setAttribute('aria-pressed', String(spatialEnabled));
      if (window.FriendBotAudioMixer) window.FriendBotAudioMixer.setSpatialEnabled(spatialEnabled);
      renderStageTiles();
    });

    document.getElementById('stage-ducking-btn')?.addEventListener('click', (e) => {
      duckingEnabled = !duckingEnabled;
      e.currentTarget.classList.toggle('active', duckingEnabled);
      e.currentTarget.setAttribute('aria-pressed', String(duckingEnabled));
      if (window.FriendBotAudioMixer) window.FriendBotAudioMixer.setDuckingEnabled(duckingEnabled);
      renderStageTiles();
    });

    document.getElementById('stage-speak-all-btn')?.addEventListener('click', () => {
      windows.forEach((win) => {
        if (win.muted) return;
        const char = findChar(win.characterId);
        if (!char) return;
        const latestAgentMsg = [...win.messages].reverse().find((m) => m.role === 'agent');
        const line = (latestAgentMsg && latestAgentMsg.text) || char.appearance.idleMood;
        startAgentSpeech(win, char, line);
      });
    });

    // Close Command Center on desktop click outside
    document.getElementById('desktop-surface')?.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('#command-menu') && !e.target.closest('[data-action]')) {
        toggleCommandMenu(false);
      }
    });
  }

  // Boot sequence
  loadPersisted();
  if (windows.length === 0) {
    seedDefaultWindows();
  }
  window.FriendBotTheme.applyTheme(theme);
  renderBroadcast();
  renderWindows();
  renderCommandLists();
  bindGlobalEvents();
  void refreshHostMetrics();
  setInterval(updateTray, 10000);
  setInterval(() => void refreshHostMetrics(), 15000);
})();
