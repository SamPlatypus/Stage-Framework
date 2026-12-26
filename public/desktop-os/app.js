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
