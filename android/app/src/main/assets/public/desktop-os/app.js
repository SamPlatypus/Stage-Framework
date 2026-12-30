// FriendBot OS — Standalone Desktop Environment Runtime (zero node_modules)
(function () {
  const STATE_KEY = 'friendbot-os-state-v1';
  const ROOM_PREFS_KEY = 'friendbot-os-room-prefs-v1';
  const theme = window.FriendBotTheme.loadTheme();

  let characters = structuredClone(window.RIGFORGE_DEFAULTS);
  let windows = [];
  let activeBroadcast = '';
  let privateBroadcast = '';
  let privateEvents = [];
  let roomLayout = 'stage'; // 'stage' | 'split' | 'private'
  let splitRatio = 0.65;
  let stageBusMuted = false;
  let privateBusMuted = false;
  let ambientEnabled = false;
  const preferSnapshotByChar = new Set();
  const lastReactionByWin = new Map();
  let reactionTriggerSeq = 0;
  let privateTranscriptOpen = false;
  let privateDensityMode = 'auto'; // 'auto' | 'compact' | 'standard'
  let lastSpeechRoom = null;
  let webmMode = 'canvas';
  let isRecordingWebm = false;
  let webmRecorder = null;
  let webmStream = null;
  let webmChunks = [];
  let webmStartedAt = 0;
  let webmTimerId = null;
  let webmRunning = false;
  let webmFeedbackText = '';
  let webmErrorText = '';
  const webmImgCache = new Map();
  let mcpEndpoint = '/api/mcp';
  let totalTokens = 0;
  let stageBusy = false;
  let focusedWindowId = null;
  let viewMode = 'text';
  let stageBg = 'dim-studio';
  let stageCustomBg = '';
  let spatialEnabled = true;
  let turnMode = 'ducking';
  let duckingEnabled = true;
  let captionsEnabled = true;
  let stageBroadcastOpen = false;
  let pttActive = false;
  let pttRec = null;
  let speechQueue = [];
  let queueRunning = false;
  let queueGen = 0;
  const BLOCKING_KEY = 'friendbot-os-blocking-v1';
  const MEMORY_KEY = 'friendbot-os-memory-v1';
  const SCENES_KEY = 'friendbot-os-scenes-v1';
  let activeBlocking = 'gallery';
  let blockingMenuOpen = false;
  let spotlightEnabled = false;
  let pinnedSpotlightId = null;
  let customBlockingPresets = [];
  let memories = [];
  let memoryRoomScope = 'stage';
  let memoryRoomFilter = 'all';
  let expandedMemoryId = null;
  let memoryFeedbackText = '';
  let scenes = [];
  let scenesRoomScope = 'stage';
  let scenesRoomFilter = 'all';
  let sceneFeedbackText = '';
  let isRecordingScene = false;
  let recDraft = null;
  let recEvents = [];
  let recStartedAt = 0;
  let recTimerId = null;
  let replayScene = null;
  let replayPlaying = false;
  let replaySpeed = 1;
  let replayTimeMs = 0;
  let replayLastMs = -1;
  let replayTimerId = null;
  let liveCaption = null; // { speakerName, accentHex, text, isInterim }
  const speakingState = new Map(); // windowId -> { startedAt, durationMs, timerId, text, roomId }
  let visemeRaf = null;

  const MEM_STOP_WORDS = new Set([
    'the','and','for','that','this','with','from','your','about','into','have','will','what','when',
    'where','which','would','could','should','they','them','their','there','here','were','been',
    'being','more','some','such','than','then','also','just','like','keep','make','need','next',
    'each','only','over','back','very','good','well','does','did','done','last','session','stage',
    'cue','director','friendbot','ready','window','windows','local','mode','agent','agents','using',
    'before','after','still','both',
  ]);

  function loadMemories() {
    try {
      const raw = localStorage.getItem(MEMORY_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) memories = parsed;
    } catch {
      // ignore corrupted memory state
    }
  }

  function saveMemories() {
    try {
      localStorage.setItem(MEMORY_KEY, JSON.stringify(memories.slice(0, 30)));
    } catch {
      // ignore quota errors
    }
  }

  function truncateMem(text, maxLen) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (clean.length <= maxLen) return clean;
    return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
  }

  function buildSessionDigestStandalone(customTitle, roomId) {
    const scopedRoom = roomId === 'private' ? 'private' : 'stage';
    const nowIso = new Date().toISOString();
    const dialogue = [];
    windows
      .filter((w) => getRoomId(w) === scopedRoom)
      .forEach((w) => {
        const c = findChar(w.characterId);
        w.messages.forEach((m) => {
          if (m.role === 'user' || m.role === 'agent' || (m.role === 'system' && m.sender === 'Director Broadcast')) {
            dialogue.push({ winId: w.windowId, charId: w.characterId, name: c ? c.name : m.sender, role: m.role, text: m.text });
          }
        });
      });

    const userPrompts = dialogue.filter((d) => d.role === 'user' || d.role === 'system');
    const firstPrompt = userPrompts[0] ? userPrompts[0].text : '';
    const latestPrompt = userPrompts.length ? userPrompts[userPrompts.length - 1].text : '';
    const bClean = (scopedRoom === 'private' ? privateBroadcast : activeBroadcast || '').trim();
    const title =
      (customTitle && customTitle.trim()) ||
      (bClean ? truncateMem(bClean, 48) : '') ||
      (firstPrompt ? truncateMem(firstPrompt, 48) : '') ||
      `${scopedRoom === 'private' ? 'Private Crew' : 'Stage Session'} ${nowIso.slice(0, 10)}`;

    const counts = new Map();
    [bClean, ...dialogue.slice(-24).map((d) => d.text)].forEach((raw) => {
      String(raw || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !MEM_STOP_WORDS.has(w) && !/^\d+$/.test(w))
        .forEach((w) => counts.set(w, (counts.get(w) || 0) + 1));
    });
    const topics = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 6)
      .map(([w]) => w);

    const cast = characters
      .map((c) => {
        const last = [...dialogue].reverse().find((d) => d.role === 'agent' && d.charId === c.id);
        if (!last) return null;
        return { characterId: c.id, name: c.name, role: c.role, lastUtterance: truncateMem(last.text, 160) };
      })
      .filter(Boolean);

    const parts = [];
    if (bClean) parts.push(`Broadcast cue: "${truncateMem(bClean, 90)}".`);
    if (latestPrompt && latestPrompt !== bClean) parts.push(`Latest topic: "${truncateMem(latestPrompt, 90)}".`);
    if (cast.length) parts.push(`Cast (${cast.map((c) => c.name).join(', ')}) wrapped with ${dialogue.length} turns.`);
    else parts.push(`Captured ${dialogue.length} ${scopedRoom} turns.`);
    if (topics.length) parts.push(`Key terms: ${topics.join(', ')}.`);

    return {
      id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      createdAt: nowIso,
      summary: truncateMem(parts.join(' '), 340),
      activeBroadcast: bClean ? truncateMem(bClean, 180) : '',
      topics,
      cast,
      eventCount: dialogue.length,
      enabled: true,
      roomId: scopedRoom,
    };
  }

  function buildMemoryContextBlockStandalone(characterId, roomId) {
    const targetRoom = roomId === 'private' ? 'private' : roomId === 'stage' ? 'stage' : null;
    const active = memories
      .filter((m) => m.enabled && (!targetRoom || (m.roomId === 'private' ? 'private' : 'stage') === targetRoom))
      .slice(0, 3);
    if (!active.length) return { block: '', title: '' };
    const lines = active.map((d) => {
      const dateLabel = String(d.createdAt || '').slice(0, 10);
      const own = characterId ? (d.cast || []).find((c) => c.characterId === characterId) : null;
      const base = `[${dateLabel} — ${d.title}] ${d.summary}`;
      return own ? `${base} (Your prior note: "${truncateMem(own.lastUtterance, 110)}")` : base;
    });
    const joined = lines.join('\n');
    return {
      block: joined.length > 900 ? `${joined.slice(0, 899)}…` : joined,
      title: active[0].title,
    };
  }

  function renderMemoryPanel() {
    const tabBtn = document.getElementById('command-tab-memory');
    const summaryEl = document.getElementById('stage-memory-summary');
    const countLabel = document.getElementById('memory-count-label');
    const exportBtn = document.getElementById('memory-export-btn');
    const clearAllBtn = document.getElementById('memory-clear-all-btn');
    const fb = document.getElementById('memory-feedback');
    const list = document.getElementById('memory-list');
    const scopeStageBtn = document.getElementById('memory-scope-stage');
    const scopePrivateBtn = document.getElementById('memory-scope-private');
    const activeCount = memories.filter((m) => m.enabled).length;
    const filtered = memories.filter(
      (m) => memoryRoomFilter === 'all' || (m.roomId === 'private' ? 'private' : 'stage') === memoryRoomFilter,
    );

    if (scopeStageBtn) {
      scopeStageBtn.classList.toggle('active', memoryRoomScope === 'stage');
      scopeStageBtn.setAttribute('aria-pressed', String(memoryRoomScope === 'stage'));
    }
    if (scopePrivateBtn) {
      scopePrivateBtn.classList.toggle('active', memoryRoomScope === 'private');
      scopePrivateBtn.setAttribute('aria-pressed', String(memoryRoomScope === 'private'));
    }
    document.querySelectorAll('[data-mem-filter]').forEach((btn) => {
      const f = btn.getAttribute('data-mem-filter');
      btn.classList.toggle('active', f === memoryRoomFilter);
      btn.setAttribute('aria-pressed', String(f === memoryRoomFilter));
    });

    if (tabBtn) tabBtn.textContent = memories.length ? `Memory (${memories.length})` : 'Memory';
    if (summaryEl) summaryEl.textContent = `${activeCount} active digest${activeCount === 1 ? '' : 's'} injected on next turn`;
    if (countLabel) countLabel.textContent = `Saved (${filtered.length})`;
    if (exportBtn) exportBtn.disabled = memories.length === 0;
    if (clearAllBtn) clearAllBtn.hidden = memories.length === 0;
    if (fb) {
      fb.hidden = !memoryFeedbackText;
      fb.textContent = memoryFeedbackText;
    }
    if (!list) return;
    if (!filtered.length) {
      list.innerHTML = `<div class="muted small" style="text-align:center;padding:14px;border:1px dashed var(--border);border-radius:8px;margin:0">No saved ${memoryRoomFilter === 'all' ? 'stage' : memoryRoomFilter} memories yet. Click End &amp; Save Session after a run.</div>`;
      return;
    }
    list.innerHTML = filtered
      .map((mem) => {
        const exp = expandedMemoryId === mem.id;
        const mRoom = mem.roomId === 'private' ? 'private' : 'stage';
        const details = exp
          ? `<div class="memory-card-details">
              ${mem.topics && mem.topics.length ? `<div class="mono" style="font-size:10px">Topics: ${escapeHtml(mem.topics.join(' · '))}</div>` : ''}
              ${(mem.cast || []).map((c) => `<div><strong>${escapeHtml(c.name)}:</strong> ${escapeHtml(c.lastUtterance)}</div>`).join('')}
            </div>`
          : '';
        return `
          <div class="memory-card ${mem.enabled ? '' : 'off'}" data-memory-card="${escapeHtml(mem.id)}" data-room="${mRoom}">
            <div class="memory-card-head">
              <div>
                <button type="button" class="memory-card-title" data-mem-expand="${escapeHtml(mem.id)}"><span class="room-badge ${mRoom === 'private' ? 'private' : ''}">${mRoom}</span>${escapeHtml(mem.title)}</button>
                <div class="memory-card-meta mono">${escapeHtml(String(mem.createdAt || '').slice(0, 10))} · ${mem.eventCount || 0} turns · ${(mem.cast || []).length} agents</div>
              </div>
              <div class="row" style="gap:4px">
                <button type="button" class="mini-btn stage-toggle-btn ${mem.enabled ? 'active-emerald' : ''}" data-mem-toggle="${escapeHtml(mem.id)}">${mem.enabled ? 'Active' : 'Off'}</button>
                <button type="button" class="icon-btn" data-mem-del="${escapeHtml(mem.id)}" aria-label="Delete memory ${escapeHtml(mem.title)}">✕</button>
              </div>
            </div>
            <p class="memory-card-summary">${escapeHtml(mem.summary)}</p>
            ${details}
          </div>
        `;
      })
      .join('');

    list.querySelectorAll('[data-mem-expand]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-mem-expand');
        expandedMemoryId = expandedMemoryId === id ? null : id;
        renderMemoryPanel();
      });
    });
    list.querySelectorAll('[data-mem-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-mem-toggle');
        memories = memories.map((m) => (m.id === id ? { ...m, enabled: !m.enabled } : m));
        saveMemories();
        renderMemoryPanel();
      });
    });
    list.querySelectorAll('[data-mem-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-mem-del');
        memories = memories.filter((m) => m.id !== id);
        saveMemories();
        renderMemoryPanel();
      });
    });
  }

  function formatSceneTime(ms) {
    const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function loadScenes() {
    try {
      const raw = localStorage.getItem(SCENES_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) scenes = parsed.filter((s) => s && s.version === 1 && Array.isArray(s.events));
    } catch {
      // ignore corrupted scenes state
    }
  }

  function saveScenes() {
    try {
      localStorage.setItem(SCENES_KEY, JSON.stringify(scenes.slice(0, 20)));
    } catch {
      // ignore quota errors
    }
  }

  function recordSceneEvent(ev) {
    if (!isRecordingScene || !recDraft) return;
    const lastOffset = recEvents.length ? recEvents[recEvents.length - 1].tMs : 0;
    const rawOffset = Math.max(0, Date.now() - recStartedAt);
    const tMs = Math.max(lastOffset, rawOffset);
    recEvents.push({ ...ev, tMs });
    renderSceneBar();
    renderScenesPanel();
  }

  function computeSceneSnapshot(scene, atMs) {
    let bg = scene.initialStageBg || 'dim-studio';
    let blocking = scene.initialBlocking || 'gallery';
    let spotlightWindowId = null;
    let broadcast = '';
    let caption = null;
    for (const ev of scene.events || []) {
      if (ev.tMs > atMs) break;
      if (ev.type === 'stage_bg') bg = ev.preset;
      else if (ev.type === 'blocking_change') blocking = ev.preset;
      else if (ev.type === 'spotlight_change') spotlightWindowId = ev.spotlightWindowId || null;
      else if (ev.type === 'broadcast') broadcast = ev.text || '';
      else if (ev.type === 'caption') caption = { speakerName: ev.speakerName, accentHex: ev.accentHex, text: ev.text };
      else if (ev.type === 'speech') {
        caption = {
          speakerName: ev.speakerName,
          accentHex: ev.role === 'director' ? '#60a5fa' : '#34d399',
          text: ev.text,
        };
      }
    }
    return { stageBg: bg, blocking, spotlightWindowId, broadcast, caption };
  }

  function applyReplaySnapshot(scene, atMs) {
    const snap = computeSceneSnapshot(scene, atMs);
    if (['dim-studio', 'neon-void', 'pure-black', 'custom'].includes(snap.stageBg)) {
      stageBg = snap.stageBg;
      const bgSel = document.getElementById('stage-bg-select');
      if (bgSel) bgSel.value = stageBg;
      applyStageBg();
    }
    if (['gallery', 'panel', 'director-center', 'one-on-one'].includes(snap.blocking)) {
      activeBlocking = snap.blocking;
      const tiles = windows.map((w) => {
        const c = findChar(w.characterId);
        return { windowId: w.windowId, role: c ? c.role : 'friendbot', name: c ? c.name : w.windowId };
      });
      applyRectMapWithSpatial(computeBlockingLayout(snap.blocking, tiles, getStageViewport(), focusedWindowId));
    }
    pinnedSpotlightId = snap.spotlightWindowId;
    if (snap.caption) {
      liveCaption = {
        speakerName: snap.caption.speakerName,
        accentHex: snap.caption.accentHex,
        text: snap.caption.text,
        isInterim: false,
      };
    } else if (snap.broadcast) {
      liveCaption = {
        speakerName: 'Director Cue',
        accentHex: theme.accent,
        text: snap.broadcast,
        isInterim: false,
      };
    } else {
      liveCaption = null;
    }
    renderStageTiles();
    renderBlockingPopover();
    renderCaptions();
  }

  function stopReplayTimer() {
    if (replayTimerId !== null) {
      clearInterval(replayTimerId);
      replayTimerId = null;
    }
  }

  function startReplayTimer() {
    stopReplayTimer();
    if (!replayPlaying || !replayScene) return;
    const tickMs = 100;
    replayTimerId = setInterval(() => {
      if (!replayScene || !replayPlaying) {
        stopReplayTimer();
        return;
      }
      const next = Math.min(replayScene.durationMs, replayTimeMs + tickMs * replaySpeed);
      const fromMs = replayLastMs + 1;
      replayLastMs = next;
      replayTimeMs = next;
      const slice = (replayScene.events || []).filter((e) => e.tMs >= fromMs && e.tMs <= next);
      slice.forEach((ev) => {
        if (ev.type === 'stage_bg' && ['dim-studio', 'neon-void', 'pure-black', 'custom'].includes(ev.preset)) {
          stageBg = ev.preset;
          const bgSel = document.getElementById('stage-bg-select');
          if (bgSel) bgSel.value = stageBg;
          applyStageBg();
        } else if (ev.type === 'blocking_change' && ['gallery', 'panel', 'director-center', 'one-on-one'].includes(ev.preset)) {
          activeBlocking = ev.preset;
          const tiles = windows.map((w) => {
            const c = findChar(w.characterId);
            return { windowId: w.windowId, role: c ? c.role : 'friendbot', name: c ? c.name : w.windowId };
          });
          applyRectMapWithSpatial(computeBlockingLayout(ev.preset, tiles, getStageViewport(), focusedWindowId));
          renderBlockingPopover();
        } else if (ev.type === 'spotlight_change') {
          pinnedSpotlightId = ev.spotlightWindowId || null;
          renderStageTiles();
          renderBlockingPopover();
        } else if (ev.type === 'broadcast') {
          liveCaption = { speakerName: 'Director Cue', accentHex: theme.accent, text: ev.text, isInterim: false };
          renderCaptions();
        } else if (ev.type === 'caption') {
          liveCaption = { speakerName: ev.speakerName, accentHex: ev.accentHex, text: ev.text, isInterim: false };
          renderCaptions();
        } else if (ev.type === 'speech') {
          const win = windows.find((w) => w.windowId === ev.windowId);
          const char = win ? findChar(win.characterId) : null;
          liveCaption = {
            speakerName: ev.speakerName,
            accentHex: ev.role === 'director' ? '#60a5fa' : '#34d399',
            text: ev.text,
            isInterim: false,
          };
          renderCaptions();
          if (win && char && !win.muted) {
            startAgentSpeech(win, char, ev.text, null, true);
          }
        }
      });
      if (next >= replayScene.durationMs) {
        replayPlaying = false;
        stopReplayTimer();
      }
      renderSceneBar();
    }, tickMs);
  }

  function startSceneRecording() {
    clearQueueAndStop();
    stopSceneReplay();
    const titleInp = document.getElementById('scene-title-input');
    const customTitle = titleInp ? titleInp.value.trim() : '';
    const title = customTitle || `Stage Take ${new Date().toISOString().slice(11, 19)}`;
    recDraft = {
      version: 1,
      id: `scene-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      createdAt: new Date().toISOString(),
      initialStageBg: stageBg,
      initialBlocking: ['gallery', 'panel', 'director-center', 'one-on-one'].includes(activeBlocking) ? activeBlocking : 'gallery',
      roomId: scenesRoomScope,
    };
    recEvents = [];
    recStartedAt = Date.now();
    isRecordingScene = true;
    if (titleInp) titleInp.value = '';
    sceneFeedbackText = `Recording ${scenesRoomScope === 'private' ? 'Private' : 'Stage'} take "${title}"…`;
    if (recTimerId !== null) clearInterval(recTimerId);
    recTimerId = setInterval(() => {
      if (!isRecordingScene) return;
      renderSceneBar();
      const statusEl = document.getElementById('scene-panel-rec-status');
      if (statusEl) {
        statusEl.textContent = `● REC ${formatSceneTime(Date.now() - recStartedAt)} · ${recEvents.length} ev`;
      }
    }, 250);
    toggleCommandMenu(false);
    viewMode = 'stage';
    syncViewModeUI();
    renderScenesPanel();
    renderSceneBar();
  }

  function stopSceneRecording() {
    if (!isRecordingScene || !recDraft) return;
    if (recTimerId !== null) {
      clearInterval(recTimerId);
      recTimerId = null;
    }
    const elapsed = Math.max(0, Date.now() - recStartedAt);
    const lastEv = recEvents.length ? recEvents[recEvents.length - 1].tMs : 0;
    const saved = {
      ...recDraft,
      durationMs: Math.max(elapsed, lastEv, 1000),
      events: recEvents.slice(),
    };
    scenes = [saved, ...scenes].slice(0, 20);
    saveScenes();
    recDraft = null;
    recEvents = [];
    isRecordingScene = false;
    sceneFeedbackText = `Saved "${saved.title}" (${saved.events.length} events · ${formatSceneTime(saved.durationMs)})`;
    renderSceneBar();
    renderScenesPanel();
  }

  function startSceneReplay(scene) {
    if (isRecordingScene) stopSceneRecording();
    clearQueueAndStop();
    toggleCommandMenu(false);
    replayScene = scene;
    replayTimeMs = 0;
    replayLastMs = -1;
    replayPlaying = true;
    viewMode = 'stage';
    syncViewModeUI();
    applyReplaySnapshot(scene, 0);
    renderSceneBar();
    startReplayTimer();
  }

  function stopSceneReplay() {
    replayPlaying = false;
    stopReplayTimer();
    replayScene = null;
    replayTimeMs = 0;
    replayLastMs = -1;
    renderSceneBar();
  }

  function scrubSceneReplay(nextMs) {
    if (!replayScene) return;
    const clamped = Math.max(0, Math.min(replayScene.durationMs, Number(nextMs) || 0));
    replayTimeMs = clamped;
    replayLastMs = clamped;
    applyReplaySnapshot(replayScene, clamped);
    renderSceneBar();
  }

  function getRoomId(win) {
    return win && win.roomId === 'private' ? 'private' : 'stage';
  }

  function getStageWindows() {
    return windows.filter((w) => getRoomId(w) === 'stage');
  }

  function getPrivateWindows() {
    return windows.filter((w) => getRoomId(w) === 'private');
  }

  function clampSplit(r) {
    return Math.min(0.8, Math.max(0.35, Number.isFinite(r) ? r : 0.65));
  }

  function loadRoomPrefs() {
    try {
      const raw = localStorage.getItem(ROOM_PREFS_KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (p && (p.layout === 'stage' || p.layout === 'split' || p.layout === 'private')) {
        roomLayout = p.layout;
      }
      if (p && typeof p.ratio === 'number') {
        splitRatio = clampSplit(p.ratio);
      }
    } catch {
      // ignore
    }
  }

  function saveRoomPrefs() {
    try {
      localStorage.setItem(ROOM_PREFS_KEY, JSON.stringify({ layout: roomLayout, ratio: splitRatio }));
    } catch {
      // ignore
    }
  }

  function moveWindowToRoom(windowId, targetRoom) {
    const win = windows.find((w) => w.windowId === windowId);
    if (!win) return;
    const room = targetRoom === 'private' ? 'private' : 'stage';
    win.roomId = room;
    win.minimized = false;
    if (window.FriendBotAudioMixer) window.FriendBotAudioMixer.stopChannel(windowId);
    persist();
    renderRoomLayout();
    renderWindows();
    if (viewMode === 'stage') {
      syncStageBroadcastTargets();
      renderStageTiles();
    }
    renderPrivateCrew();
    updateTray();
  }

  function renderRoomLayout() {
    const desktop = document.getElementById('desktop-surface');
    const handle = document.getElementById('room-split-handle');
    const priv = document.getElementById('private-crew-panel');
    const readout = document.getElementById('room-split-readout');
    const stageBusBtn = document.getElementById('stage-bus-mute-btn');
    const stageCount = getStageWindows().length;
    const privCount = getPrivateWindows().length;

    document.querySelectorAll('[data-room-mode]').forEach((btn) => {
      const mode = btn.getAttribute('data-room-mode');
      const active = mode === roomLayout;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
      if (mode === 'stage') btn.textContent = `Main Stage (${stageCount})`;
      else if (mode === 'private') btn.textContent = `Private (${privCount})`;
    });

    if (readout) {
      readout.hidden = roomLayout !== 'split';
      readout.textContent = `${Math.round(splitRatio * 100)}/${Math.round((1 - splitRatio) * 100)}`;
    }
    if (stageBusBtn) {
      stageBusBtn.hidden = !(roomLayout === 'split' || privCount > 0);
      stageBusBtn.classList.toggle('muted', stageBusMuted);
      stageBusBtn.setAttribute('aria-pressed', String(stageBusMuted));
      stageBusBtn.textContent = stageBusMuted ? 'Stage Muted' : 'Stage Bus';
    }
    if (desktop) {
      if (roomLayout === 'private') {
        desktop.style.display = 'none';
      } else if (roomLayout === 'split') {
        desktop.style.display = '';
        desktop.style.width = `${splitRatio * 100}%`;
        desktop.style.flex = 'none';
      } else {
        desktop.style.display = '';
        desktop.style.width = '';
        desktop.style.flex = '1';
      }
    }
    if (handle) handle.hidden = roomLayout !== 'split';
    if (priv) priv.hidden = !(roomLayout === 'split' || roomLayout === 'private');
    if (desktop && roomLayout !== 'private') {
      desktop.scrollLeft = 0;
    }
    if (viewMode === 'stage' && roomLayout !== 'private') {
      requestAnimationFrame(fitStageTilesToLayer);
    }
  }

  function toggleStageBroadcast(force) {
    stageBroadcastOpen = typeof force === 'boolean' ? force : !stageBroadcastOpen;
    const bar = document.getElementById('stage-broadcast-bar');
    const btn = document.getElementById('stage-broadcast-btn');
    if (bar) bar.hidden = !stageBroadcastOpen;
    if (btn) {
      btn.classList.toggle('active', stageBroadcastOpen);
      btn.setAttribute('aria-pressed', String(stageBroadcastOpen));
    }
    if (stageBroadcastOpen) {
      syncStageBroadcastTargets();
      document.getElementById('stage-broadcast-text')?.focus();
    }
    requestAnimationFrame(fitStageTilesToLayer);
  }

  async function broadcastToMainStageImmediate(rawText, mode, target) {
    const text = String(rawText || '').trim();
    if (!text) return;
    if (roomLayout === 'private') {
      roomLayout = 'split';
      saveRoomPrefs();
      renderRoomLayout();
    }
    if (mode === 'broadcast') {
      activeBroadcast = text;
      renderBroadcast();
      persist();
    }
    toggleStageBroadcast(false);
    liveCaption = {
      speakerName: mode === 'broadcast' ? 'Director Cue' : 'You',
      accentHex: theme.accent,
      text,
      isInterim: false,
    };
    recordSceneEvent({ type: 'broadcast', text });
    renderCaptions();

    const targets = getStageWindows().filter((w) => target === 'all' || w.windowId === target);
    const replies = [];
    for (const win of targets) {
      const char = findChar(win.characterId);
      if (!char) continue;
      await sendMessageToWindow(win, text, mode === 'broadcast', 'stage');
      const last = [...win.messages].reverse().find((m) => m.role === 'agent');
      if (last) {
        replies.push({ windowId: win.windowId, role: char.role, text: last.text });
      }
    }
    if (viewMode === 'stage' && replies.length > 0) {
      triggerBatchStageSpeech(replies);
    }
  }

  function renderPrivateCrew() {
    const sub = document.getElementById('private-subtitle');
    const densityBtn = document.getElementById('private-density-btn');
    const busBtn = document.getElementById('private-bus-mute-btn');
    const banner = document.getElementById('private-broadcast-banner');
    const bannerText = document.getElementById('private-broadcast-text');
    const stageEl = document.getElementById('private-avatars-stage');
    const mountSel = document.getElementById('private-mount-select');
    const targetSel = document.getElementById('private-target-select');
    const eventsEl = document.getElementById('private-events-list');
    const toggleBtn = document.getElementById('private-transcript-toggle');
    const quickPitchBtn = document.getElementById('private-quick-pitch-btn');
    const previewEl = document.getElementById('private-transcript-preview');
    const caretEl = document.getElementById('private-transcript-caret');

    const pWins = getPrivateWindows();
    const stageWidth = stageEl ? stageEl.getBoundingClientRect().width : 420;
    const isCompact =
      privateDensityMode === 'compact' ||
      (privateDensityMode === 'auto' && pWins.length >= 2 && (stageWidth || 420) < 500);

    if (sub) sub.textContent = `Isolated live avatars · ${pWins.length} bot${pWins.length === 1 ? '' : 's'}`;
    if (densityBtn) {
      densityBtn.hidden = pWins.length < 2;
      densityBtn.textContent = isCompact ? 'Fit' : 'Std';
      densityBtn.classList.toggle('muted', isCompact);
    }
    if (busBtn) {
      busBtn.classList.toggle('muted', privateBusMuted);
      busBtn.setAttribute('aria-pressed', String(privateBusMuted));
      busBtn.textContent = privateBusMuted ? 'Muted' : 'Bus On';
    }
    if (banner && bannerText) {
      banner.hidden = !privateBroadcast;
      bannerText.textContent = privateBroadcast ? `Cue: ${privateBroadcast}` : '';
    }
    if (mountSel) {
      const prev = mountSel.value;
      mountSel.innerHTML = characters
        .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)} (${escapeHtml(c.role)})</option>`)
        .join('');
      if (prev && characters.some((c) => c.id === prev)) mountSel.value = prev;
      else if (characters.length) mountSel.value = characters[characters.length - 1].id;
    }
    if (targetSel) {
      const prev = targetSel.value || 'all';
      targetSel.innerHTML =
        '<option value="all">All Private</option>' +
        pWins
          .map((w) => {
            const c = findChar(w.characterId);
            return c ? `<option value="${escapeHtml(w.windowId)}">${escapeHtml(c.name)}</option>` : '';
          })
          .join('');
      targetSel.value = [...targetSel.options].some((o) => o.value === prev) ? prev : 'all';
    }
    if (stageEl) {
      stageEl.classList.toggle('compact', isCompact);
      stageEl.dataset.compactGrid = String(isCompact);
      if (window.RigForgeLive) window.RigForgeLive.unmountDetached();
      stageEl.innerHTML = '';
      if (!pWins.length) {
        stageEl.innerHTML =
          '<div class="private-empty-stage"><strong>No avatars backstage yet</strong><p>Move a character from Main Stage or pick a .rigforge bot above to load their live animated window here.</p></div>';
      } else {
        pWins.forEach((w) => {
          const c = findChar(w.characterId);
          if (!c) return;
          const app = c.appearance || {};
          const habitat = app.habitat || {
            label: 'Backstage',
            accentHex: app.accentColor || '#f59e0b',
            backgroundCss: 'radial-gradient(circle at 50% 25%, rgba(245,158,11,0.18), transparent 60%), #11161d',
          };
          const idle = app.idleAnimation || 'breathing';
          const bodyIdle = idle === 'head-tilt' ? 'idle-head-tilt' : 'idle-breathing';
          const speaking = !w.muted && speakingState.has(w.windowId);
          const latestAgentMsg = [...w.messages].reverse().find((m) => m.role === 'agent');
          const speechSample = (latestAgentMsg && latestAgentMsg.text) || app.idleMood || `${c.name} ready.`;
          const hasLiveRig = Boolean(window.RigForgeLive && window.RigForgeLive.isValidProfile(c.rigProfile));
          const showLiveRig = hasLiveRig && !preferSnapshotByChar.has(c.id);
          const lastRx = lastReactionByWin.get(w.windowId);
          const liveEmotion = showLiveRig
            ? (lastRx && lastRx.emotion) || (c.rigProfile.personality && c.rigProfile.personality.defaultEmotion) || 'neutral'
            : 'neutral';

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

          const tile = document.createElement('section');
          tile.className = `stage-tile private-avatar-tile${showLiveRig ? ' live-rig-tile' : ''}`;
          tile.dataset.stageWin = w.windowId;
          tile.dataset.privateTile = c.name.toLowerCase();
          tile.dataset.idle = idle;
          tile.dataset.speaking = speaking ? 'true' : 'false';
          tile.dataset.renderMode = showLiveRig ? 'live-rig' : 'snapshot';
          tile.dataset.viseme = 'REST';
          tile.setAttribute('aria-label', `${c.name} private crew tile`);
          tile.style.background = habitat.backgroundCss;
          tile.style.setProperty('--tile-accent', habitat.accentHex);
          tile.style.borderColor = speaking ? habitat.accentHex : `${habitat.accentHex}77`;
          tile.style.boxShadow = speaking
            ? `0 0 0 1px ${habitat.accentHex}, 0 0 26px ${habitat.accentHex}55`
            : `0 10px 28px rgba(0,0,0,0.45), 0 0 14px ${habitat.accentHex}22`;

          const liveToggleBtn = hasLiveRig
            ? `<button type="button" class="stage-spot-btn live-toggle ${showLiveRig ? 'active' : ''}" data-p-live="${escapeHtml(c.id)}" title="${showLiveRig ? 'Switch to snapshot portrait' : 'Switch to live Rig Forge rig'}" aria-label="Toggle live rig for ${escapeHtml(c.name)}">✦</button>`
            : '';

          tile.innerHTML = `
            ${showLiveRig ? '<div class="rf-live-mount"></div>' : ''}
            <div class="stage-tile-header">
              <span>${escapeHtml(habitat.label)}</span>
              <span class="stage-tile-header-right">
                <span data-stage-status>${speaking ? 'Speaking' : escapeHtml(showLiveRig ? liveEmotion : idle)}</span>
                ${liveToggleBtn}
                <button type="button" class="stage-spot-btn promote" data-p-promote="${escapeHtml(w.windowId)}" title="Promote ${escapeHtml(c.name)} to Main Stage" aria-label="Promote ${escapeHtml(c.name)} to Main Stage">←</button>
                <button type="button" class="stage-spot-btn close" data-p-close="${escapeHtml(w.windowId)}" title="Close ${escapeHtml(c.name)}" aria-label="Close ${escapeHtml(c.name)}">✕</button>
              </span>
            </div>
            ${showLiveRig ? '' : `
            <div class="stage-tile-body">
              <div class="stage-avatar-rig ${bodyIdle}">
                ${tailHtml}
                ${earHtml}
                <div class="stage-portrait-ring">
                  <img src="${escapeHtml(app.avatarUrl || '')}" alt="${escapeHtml(c.name)} live avatar" />
                </div>
                <div class="stage-viseme-pill" aria-hidden="true">
                  <svg viewBox="0 0 40 20" width="34" height="16">
                    <ellipse cx="20" cy="10" rx="8.5" ry="1.4" fill="${speaking ? escapeHtml(habitat.accentHex) : '#64748b'}" />
                  </svg>
                </div>
              </div>
            </div>`}
            <div class="stage-tile-footer">
              <div style="min-width:0">
                <p class="stage-tile-name">${escapeHtml(c.name)}</p>
                <p class="stage-tile-sub">${escapeHtml(c.role === 'director' ? 'Director' : 'FriendBot')} · ${escapeHtml(c.model.modelClass)}</p>
              </div>
              <div class="stage-tile-actions">
                <button type="button" class="mini-btn" data-p-speak="${escapeHtml(w.windowId)}" ${w.muted ? 'disabled' : ''}>Speak</button>
                <button type="button" class="mini-btn" data-p-mute="${escapeHtml(w.windowId)}" aria-label="${w.muted ? 'Unmute' : 'Mute'} ${escapeHtml(c.name)}">${w.muted ? 'Muted' : 'Mute'}</button>
              </div>
            </div>
          `;

          if (showLiveRig) {
            const mountEl = tile.querySelector('.rf-live-mount');
            if (mountEl) {
              window.RigForgeLive.mount(mountEl, {
                profile: c.rigProfile,
                emotion: liveEmotion,
                gestureId: (lastRx && lastRx.gesture) || (speaking ? 'nod' : 'none'),
                gestureTriggerKey: (lastRx && lastRx.seq) || 0,
                speaking,
                viseme: 'REST',
                audioOpenness: 0,
                paused: Boolean(w.minimized),
                muted: Boolean(w.muted),
                compact: isCompact,
                ambientKey: w.windowId,
                roomId: 'private',
              });
            }
          }

          tile.querySelector('[data-p-live]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (preferSnapshotByChar.has(c.id)) preferSnapshotByChar.delete(c.id);
            else preferSnapshotByChar.add(c.id);
            renderPrivateCrew();
          });

          tile.querySelector('[data-p-speak]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (!privateBusMuted && !w.muted) startAgentSpeech(w, c, speechSample);
          });
          tile.querySelector('[data-p-mute]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            w.muted = !w.muted;
            if (w.muted) stopAgentSpeech(w.windowId);
            persist();
            renderPrivateCrew();
          });
          tile.querySelector('[data-p-promote]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            moveWindowToRoom(w.windowId, 'stage');
          });
          tile.querySelector('[data-p-close]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            windows = windows.filter((item) => item.windowId !== w.windowId);
            persist();
            renderRoomLayout();
            renderPrivateCrew();
            renderWindows();
          });

          stageEl.appendChild(tile);
        });
      }
    }
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(privateTranscriptOpen));
    if (caretEl) caretEl.textContent = privateTranscriptOpen ? '▼' : '▲';
    if (previewEl) {
      const latest = privateEvents.length ? privateEvents[privateEvents.length - 1] : null;
      previewEl.innerHTML = `<strong>Chat (${privateEvents.length})</strong> <span>${
        latest
          ? `${escapeHtml(latest.sender)}: ${escapeHtml(latest.text)}`
          : 'Private scratchpad — isolated from Main Stage & WebM'
      }</span>`;
    }
    const latestAgent = [...privateEvents].reverse().find((e) => e.kind === 'agent') || null;
    if (quickPitchBtn) {
      quickPitchBtn.hidden = !latestAgent || privateTranscriptOpen;
      quickPitchBtn.dataset.pitchText = latestAgent ? latestAgent.text : '';
    }
    if (eventsEl) {
      eventsEl.hidden = !privateTranscriptOpen;
      if (!privateEvents.length) {
        eventsEl.innerHTML =
          '<div class="muted" style="text-align:center;padding:8px;font-size:10.5px">No private messages yet.</div>';
      } else {
        eventsEl.innerHTML = privateEvents
          .map(
            (ev) => `
            <div class="private-event-card ${ev.kind === 'user' ? 'user' : ''}" data-private-event="true">
              <div class="private-event-meta">
                <strong>${escapeHtml(ev.sender)}</strong>
                <span class="row" style="gap:6px;align-items:center">
                  ${ev.kind === 'agent' ? `<button type="button" class="private-pitch-btn" data-p-pitch="${escapeHtml(ev.id)}" title="Immediately broadcast to Main Stage">Pitch to Stage</button>` : ''}
                  <span class="mono">${escapeHtml(ev.time || '')}</span>
                </span>
              </div>
              <div>${escapeHtml(ev.text)}</div>
            </div>
          `,
          )
          .join('');
        eventsEl.querySelectorAll('[data-p-pitch]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const evId = btn.getAttribute('data-p-pitch');
            const found = privateEvents.find((item) => item.id === evId);
            if (found && found.text) {
              btn.textContent = 'Pitched';
              void broadcastToMainStageImmediate(found.text, 'broadcast', 'all');
            }
          });
        });
        eventsEl.scrollTop = eventsEl.scrollHeight;
      }
    }
  }

  function pickWebmMime() {
    if (typeof MediaRecorder === 'undefined') return '';
    const list = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    for (const m of list) {
      if (MediaRecorder.isTypeSupported(m)) return m;
    }
    return '';
  }

  function getCachedImg(url) {
    if (!url) return null;
    const hit = webmImgCache.get(url);
    if (hit) return hit.complete && hit.naturalWidth > 0 ? hit : null;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    webmImgCache.set(url, img);
    return null;
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function hexToRgbaCanvas(hex, alpha) {
    const clean = String(hex || '#60a5fa').trim().replace(/^#/, '');
    const a = Math.max(0, Math.min(1, alpha));
    if (clean.length === 3) {
      const r = parseInt(clean[0] + clean[0], 16);
      const g = parseInt(clean[1] + clean[1], 16);
      const b = parseInt(clean[2] + clean[2], 16);
      return Number.isNaN(r) ? `rgba(96,165,250,${a})` : `rgba(${r},${g},${b},${a})`;
    }
    if (clean.length >= 6) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      return Number.isNaN(r) ? `rgba(96,165,250,${a})` : `rgba(${r},${g},${b},${a})`;
    }
    return `rgba(96,165,250,${a})`;
  }

  function sampleCanvasAnim(phase, stops) {
    const p = ((phase % 1) + 1) % 1;
    for (let i = 0; i < stops.length - 1; i += 1) {
      const a = stops[i];
      const b = stops[i + 1];
      if (p >= a[0] && p <= b[0]) {
        const u = Math.max(0, Math.min(1, (p - a[0]) / Math.max(0.0001, b[0] - a[0])));
        const eased = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
        return a[1] + (b[1] - a[1]) * eased;
      }
    }
    return stops[stops.length - 1][1];
  }

  function windowPhaseOffset(winId) {
    let h = 0;
    const s = String(winId || '');
    for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) | 0;
    return Math.abs(h) % 3200;
  }

  function paintCanvasFrame(ctx, W, H) {
    const customImg = stageBg === 'custom' && stageCustomBg ? getCachedImg(stageCustomBg) : null;
    if (stageBg === 'custom' && customImg) {
      const ir = customImg.naturalWidth / Math.max(1, customImg.naturalHeight);
      const cr = W / Math.max(1, H);
      let dw = W; let dh = H; let dx = 0; let dy = 0;
      if (ir > cr) { dw = H * ir; dx = (W - dw) / 2; }
      else { dh = W / ir; dy = (H - dh) / 2; }
      ctx.drawImage(customImg, dx, dy, dw, dh);
      const scrim = ctx.createLinearGradient(0, 0, 0, H);
      scrim.addColorStop(0, 'rgba(5,7,13,0.42)');
      scrim.addColorStop(1, 'rgba(5,7,13,0.65)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, 0, W, H);
    } else if (stageBg === 'pure-black') {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, W, H);
    } else if (stageBg === 'neon-void') {
      ctx.fillStyle = '#05070d';
      ctx.fillRect(0, 0, W, H);
      const glow = ctx.createRadialGradient(W * 0.5, 0, 20, W * 0.5, 0, W * 0.6);
      glow.addColorStop(0, 'rgba(56,189,248,0.22)');
      glow.addColorStop(1, 'transparent');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);
    } else {
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, '#11161f');
      grad.addColorStop(1, '#090c11');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
    }

    const nowMs = performance.now();
    const captionH = captionsEnabled && liveCaption ? 46 : 0;
    const stageH = H - captionH;
    const vp = getStageViewport();
    const sx = W / Math.max(1, vp.width || 1020);
    const sy = stageH / Math.max(1, vp.height || 640);
    const spotId = resolveSpotlightWindowId();

    const ordered = getStageWindows().slice().sort((a, b) => {
      const ra = spotId === a.windowId ? 2 : spotId ? 0 : 1;
      const rb = spotId === b.windowId ? 2 : spotId ? 0 : 1;
      return ra - rb;
    });

    ordered.forEach((win) => {
      const char = findChar(win.characterId);
      if (!char) return;
      const app = char.appearance || {};
      const habitat = app.habitat || {};
      const accent = habitat.accentHex || app.accentColor || '#60a5fa';
      const idle = app.idleAnimation || 'breathing';
      const tx = win.x * sx;
      const ty = win.y * sy;
      const tw = Math.max(80, win.w * sx);
      const th = Math.max(70, win.h * sy);
      const isSpot = spotId && spotId === win.windowId;
      const isDim = spotId && spotId !== win.windowId;
      const isSpeaking = !win.muted && speakingState.has(win.windowId);

      ctx.save();
      ctx.globalAlpha = isDim ? 0.44 : 1;
      drawRoundedRect(ctx, tx, ty, tw, th, 14);
      ctx.save();
      ctx.clip();
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(tx, ty, tw, th);
      const habGrad = ctx.createRadialGradient(
        tx + tw * 0.5, ty + th * 0.25, 6,
        tx + tw * 0.5, ty + th * 0.25, Math.max(tw, th) * 0.72,
      );
      habGrad.addColorStop(0, hexToRgbaCanvas(accent, 0.26));
      habGrad.addColorStop(0.6, hexToRgbaCanvas(accent, 0.06));
      habGrad.addColorStop(1, 'rgba(9,12,18,0.45)');
      ctx.fillStyle = habGrad;
      ctx.fillRect(tx, ty, tw, th);
      ctx.restore();

      drawRoundedRect(ctx, tx, ty, tw, th, 14);
      ctx.lineWidth = isSpot || isSpeaking ? 3 : 1.5;
      ctx.strokeStyle = accent;
      ctx.stroke();

      if (habitat.label) {
        ctx.fillStyle = 'rgba(203,213,225,0.78)';
        ctx.font = '10px ui-monospace, monospace';
        ctx.fillText(String(habitat.label).slice(0, 26), tx + 14, ty + 18);
      }

      const t = nowMs + windowPhaseOffset(win.windowId);
      const isTilt = idle === 'head-tilt';
      const bodyPhase = isTilt ? (t % 5600) / 5600 : (t % 4200) / 4200;
      const bScale = isTilt ? 1 : sampleCanvasAnim(bodyPhase, [[0, 1], [0.5, 1.022], [1, 1]]);
      const bY = isTilt
        ? sampleCanvasAnim(bodyPhase, [[0, 0], [0.35, -1], [0.7, -2], [1, 0]])
        : sampleCanvasAnim(bodyPhase, [[0, 0], [0.5, -2], [1, 0]]);
      const bRot = isTilt ? sampleCanvasAnim(bodyPhase, [[0, 0], [0.35, -1.6], [0.7, 1.4], [1, 0]]) : 0;
      const ring = Math.min(tw * 0.44, th * 0.46, 165);

      ctx.save();
      ctx.translate(tx + tw / 2, ty + th * 0.45 + bY);
      ctx.rotate((bRot * Math.PI) / 180);
      ctx.scale(bScale, bScale);

      if (app.tailStyle && app.tailStyle !== 'none') {
        const tailPhase = (t % 4400) / 4400;
        const tailRot = idle === 'tail-flick' ? sampleCanvasAnim(tailPhase, [[0, 0], [0.6, 0], [0.68, 12], [0.78, -9], [0.88, 4], [1, 0]]) : 0;
        const tailX = idle === 'tail-flick' ? sampleCanvasAnim(tailPhase, [[0, 0], [0.6, 0], [0.68, 2], [0.78, -2], [0.88, 0], [1, 0]]) : 0;
        ctx.save();
        ctx.translate(ring * 0.42 + tailX, ring * 0.14);
        ctx.rotate((tailRot * Math.PI) / 180);
        if (app.tailStyle === 'cable') {
          ctx.beginPath();
          ctx.moveTo(0, 6);
          ctx.bezierCurveTo(16, -10, 30, 18, 46, -2);
          ctx.strokeStyle = accent;
          ctx.lineWidth = 2.5;
          ctx.lineCap = 'round';
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.moveTo(0, 4);
          ctx.quadraticCurveTo(22, -10, 46, 2);
          ctx.quadraticCurveTo(28, 10, 0, 4);
          ctx.fillStyle = hexToRgbaCanvas(accent, 0.52);
          ctx.fill();
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.restore();
      }

      if (app.earStyle && app.earStyle !== 'none') {
        const earPhase = (t % 3800) / 3800;
        const earRot = idle === 'ear-twitch' ? sampleCanvasAnim(earPhase, [[0, 0], [0.72, 0], [0.78, -8], [0.84, 5], [0.9, -2], [1, 0]]) : 0;
        ctx.save();
        ctx.translate(0, -ring / 2 + 2);
        ctx.rotate((earRot * Math.PI) / 180);
        if (app.earStyle === 'antenna') {
          ctx.fillStyle = accent;
          ctx.fillRect(-18, -16, 2.5, 16);
          ctx.fillRect(15.5, -20, 2.5, 20);
        } else {
          ctx.fillStyle = hexToRgbaCanvas(accent, 0.24);
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.5;
          drawRoundedRect(ctx, -22, -14, 12, 14, 6);
          ctx.fill();
          ctx.stroke();
          drawRoundedRect(ctx, 10, -14, 12, 14, 6);
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      }

      const img = getCachedImg(app.avatarUrl);
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, ring / 2, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      if (img) ctx.drawImage(img, -ring / 2, -ring / 2, ring, ring);
      ctx.restore();
      ctx.beginPath();
      ctx.arc(0, 0, ring / 2, 0, Math.PI * 2);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = accent;
      ctx.stroke();

      const pillW = Math.max(36, Math.min(58, ring * 0.42));
      drawRoundedRect(ctx, -pillW / 2, ring / 2 - 10, pillW, 20, 10);
      ctx.fillStyle = 'rgba(2,6,23,0.9)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148,163,184,0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      const open = isSpeaking ? 0.35 + 0.45 * Math.abs(Math.sin(nowMs / 110)) : 0.1;
      ctx.ellipse(0, ring / 2, pillW * 0.22, Math.max(1.5, 6.5 * open), 0, 0, Math.PI * 2);
      ctx.fillStyle = isSpeaking ? accent : '#64748b';
      ctx.fill();
      ctx.restore();

      ctx.fillStyle = '#ffffff';
      ctx.font = '600 16px system-ui, sans-serif';
      ctx.fillText(char.name, tx + 16, ty + th - 26);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px system-ui, sans-serif';
      ctx.fillText(`${char.role === 'director' ? 'Director' : 'Friendbot'} · ${char.model.modelClass}`, tx + 16, ty + th - 10);
      ctx.restore();
    });

    if (captionH && liveCaption) {
      ctx.fillStyle = 'rgba(2, 6, 23, 0.95)';
      ctx.fillRect(0, stageH, W, captionH);
      ctx.font = '700 14px system-ui, sans-serif';
      ctx.fillStyle = liveCaption.accentHex || '#60a5fa';
      const prefix = `${liveCaption.speakerName}: `;
      ctx.fillText(prefix, 18, stageH + 28);
      const pw = ctx.measureText(prefix).width;
      ctx.font = '400 14px system-ui, sans-serif';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(String(liveCaption.text || '').slice(0, 120), 18 + pw, stageH + 28);
    }
  }

  function renderWebmUi() {
    const cBtn = document.getElementById('webm-mode-canvas');
    const tBtn = document.getElementById('webm-mode-tab');
    const note = document.getElementById('webm-mode-note');
    const recBtn = document.getElementById('webm-record-btn');
    const stopBtn = document.getElementById('webm-stop-btn');
    const status = document.getElementById('webm-panel-status');
    const fb = document.getElementById('webm-feedback');
    const err = document.getElementById('webm-error');
    const barStop = document.getElementById('room-bar-webm-stop');

    if (cBtn) {
      cBtn.classList.toggle('active', webmMode === 'canvas');
      cBtn.setAttribute('aria-pressed', String(webmMode === 'canvas'));
      cBtn.disabled = isRecordingWebm;
    }
    if (tBtn) {
      tBtn.classList.toggle('active', webmMode === 'tab');
      tBtn.setAttribute('aria-pressed', String(webmMode === 'tab'));
      tBtn.disabled = isRecordingWebm;
    }
    if (note) {
      note.textContent =
        webmMode === 'canvas'
          ? 'Records Main Stage only at 1280×720, even while chatting in Private Crew. Kokoro Web Audio is captured; browser fallback TTS is excluded.'
          : 'Uses browser tab sharing (getDisplayMedia) if permitted by your browser. Kokoro Web Audio is captured; browser fallback TTS is excluded.';
    }
    if (recBtn) recBtn.hidden = isRecordingWebm;
    if (stopBtn) stopBtn.hidden = !isRecordingWebm;
    const elapsed = formatSceneTime(Date.now() - webmStartedAt);
    if (status) {
      status.hidden = !isRecordingWebm;
      if (isRecordingWebm) status.textContent = `● ${elapsed}`;
    }
    if (barStop) {
      barStop.hidden = !isRecordingWebm;
      if (isRecordingWebm) barStop.textContent = `● WEBM ${elapsed} · Stop`;
    }
    if (fb) {
      fb.hidden = !webmFeedbackText || Boolean(webmErrorText);
      fb.textContent = webmFeedbackText;
    }
    if (err) {
      err.hidden = !webmErrorText;
      err.textContent = webmErrorText;
    }
  }

  async function startWebmRecording() {
    if (isRecordingWebm) return;
    webmErrorText = '';
    webmFeedbackText = '';
    const mime = pickWebmMime();
    if (!mime) {
      webmErrorText = 'WebM video recording is not supported in this browser.';
      renderWebmUi();
      return;
    }
    try {
      webmChunks = [];
      let stream;
      if (webmMode === 'tab') {
        if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
          throw new Error('Tab capture is unavailable in this browser context. Use Canvas mode instead.');
        }
        stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true });
      } else {
        const canvas = document.createElement('canvas');
        canvas.width = 1280;
        canvas.height = 720;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Could not initialize canvas compositor.');
        webmRunning = true;
        const loop = () => {
          if (!webmRunning) return;
          paintCanvasFrame(ctx, 1280, 720);
          requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
        const cStream = canvas.captureStream(30);
        const tracks = [...cStream.getVideoTracks()];
        const aStream = window.FriendBotAudioMixer ? window.FriendBotAudioMixer.getStageRecordStream() : null;
        if (aStream) aStream.getAudioTracks().forEach((t) => tracks.push(t));
        stream = new MediaStream(tracks);
        if (viewMode !== 'stage') {
          viewMode = 'stage';
          syncViewModeUI();
        }
      }
      webmStream = stream;
      const recorder = new MediaRecorder(stream, { mimeType: mime });
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) webmChunks.push(ev.data);
      };
      recorder.onstop = () => {
        webmRunning = false;
        const dur = Math.max(0, Date.now() - webmStartedAt);
        const blob = new Blob(webmChunks, { type: mime });
        webmChunks = [];
        if (webmStream) {
          webmStream.getTracks().forEach((t) => t.stop());
          webmStream = null;
        }
        isRecordingWebm = false;
        clearInterval(webmTimerId);
        webmTimerId = null;
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const filename = `stage-${webmMode}-${stamp}.webm`;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        webmFeedbackText = `Saved ${filename} (${formatSceneTime(dur)})`;
        renderWebmUi();
        renderSceneBar();
      };
      webmRecorder = recorder;
      webmStartedAt = Date.now();
      isRecordingWebm = true;
      recorder.start(250);
      webmTimerId = setInterval(() => {
        renderWebmUi();
        renderSceneBar();
      }, 250);
      webmFeedbackText = webmMode === 'canvas' ? 'Recording Main Stage canvas (.webm)…' : 'Recording selected tab (.webm)…';
      renderWebmUi();
      renderSceneBar();
    } catch (err) {
      webmRunning = false;
      webmErrorText = (err && err.message) || 'Could not start WebM recording.';
      renderWebmUi();
    }
  }

  function stopWebmRecording() {
    if (!webmRecorder || webmRecorder.state === 'inactive') return;
    webmRecorder.stop();
  }

  function renderSceneBar() {
    const bar = document.getElementById('stage-scene-bar');
    const recView = document.getElementById('stage-scene-rec-view');
    const webmView = document.getElementById('stage-scene-webm-view');
    const repView = document.getElementById('stage-scene-replay-view');
    if (!bar || !recView || !repView) return;
    const show = viewMode === 'stage' && (isRecordingScene || isRecordingWebm || Boolean(replayScene));
    bar.hidden = !show;
    if (show) {
      if (isRecordingScene) {
        recView.hidden = false;
        if (webmView) webmView.hidden = true;
        repView.hidden = true;
        const tEl = document.getElementById('stage-scene-rec-time');
        const eEl = document.getElementById('stage-scene-rec-events');
        if (tEl) tEl.textContent = formatSceneTime(Date.now() - recStartedAt);
        if (eEl) eEl.textContent = `· ${recEvents.length} events`;
      } else if (isRecordingWebm && !replayScene) {
        recView.hidden = true;
        if (webmView) webmView.hidden = false;
        repView.hidden = true;
        const wt = document.getElementById('stage-scene-webm-time');
        const wm = document.getElementById('stage-scene-webm-mode');
        if (wt) wt.textContent = formatSceneTime(Date.now() - webmStartedAt);
        if (wm) wm.textContent = `· ${webmMode === 'canvas' ? 'Canvas' : 'Tab'}`;
      } else if (replayScene) {
        recView.hidden = true;
        if (webmView) webmView.hidden = true;
        repView.hidden = false;
        const playBtn = document.getElementById('replay-play-toggle');
        const titleEl = document.getElementById('replay-scene-title');
        const speedBtn = document.getElementById('replay-speed-toggle');
        const scrub = document.getElementById('replay-scrubber');
        const readout = document.getElementById('replay-time-readout');
        if (playBtn) {
          playBtn.textContent = replayPlaying ? '❚❚' : '▶';
          playBtn.setAttribute('aria-label', replayPlaying ? 'Pause replay' : 'Play replay');
        }
        if (titleEl) titleEl.textContent = replayScene.title;
        if (speedBtn) speedBtn.textContent = `${replaySpeed}×`;
        if (scrub) {
          scrub.max = String(Math.max(100, replayScene.durationMs));
          scrub.value = String(replayTimeMs);
        }
        if (readout) readout.textContent = `${formatSceneTime(replayTimeMs)} / ${formatSceneTime(replayScene.durationMs)}`;
      }
    }
    requestAnimationFrame(fitStageTilesToLayer);
  }

  function renderScenesPanel() {
    const tabBtn = document.getElementById('command-tab-scenes');
    const recBtn = document.getElementById('scene-record-btn');
    const stopBtn = document.getElementById('scene-stop-btn');
    const titleInp = document.getElementById('scene-title-input');
    const statusEl = document.getElementById('scene-panel-rec-status');
    const fb = document.getElementById('scene-feedback');
    const countLabel = document.getElementById('scene-count-label');
    const clearBtn = document.getElementById('scene-clear-all-btn');
    const list = document.getElementById('scene-list');

    const scopeStageBtn = document.getElementById('scenes-scope-stage');
    const scopePrivateBtn = document.getElementById('scenes-scope-private');
    const filtered = scenes.filter(
      (s) => scenesRoomFilter === 'all' || (s.roomId === 'private' ? 'private' : 'stage') === scenesRoomFilter,
    );

    if (scopeStageBtn) {
      scopeStageBtn.classList.toggle('active', scenesRoomScope === 'stage');
      scopeStageBtn.setAttribute('aria-pressed', String(scenesRoomScope === 'stage'));
      scopeStageBtn.disabled = isRecordingScene;
    }
    if (scopePrivateBtn) {
      scopePrivateBtn.classList.toggle('active', scenesRoomScope === 'private');
      scopePrivateBtn.setAttribute('aria-pressed', String(scenesRoomScope === 'private'));
      scopePrivateBtn.disabled = isRecordingScene;
    }
    document.querySelectorAll('[data-scene-filter]').forEach((btn) => {
      const f = btn.getAttribute('data-scene-filter');
      btn.classList.toggle('active', f === scenesRoomFilter);
      btn.setAttribute('aria-pressed', String(f === scenesRoomFilter));
    });

    if (tabBtn) tabBtn.textContent = scenes.length ? `Scenes (${scenes.length})` : 'Scenes';
    if (recBtn) recBtn.hidden = isRecordingScene;
    if (stopBtn) stopBtn.hidden = !isRecordingScene;
    if (titleInp) titleInp.disabled = isRecordingScene;
    if (statusEl) {
      statusEl.hidden = !isRecordingScene;
      if (isRecordingScene) statusEl.textContent = `● REC ${formatSceneTime(Date.now() - recStartedAt)} · ${recEvents.length} ev`;
    }
    if (fb) {
      fb.hidden = !sceneFeedbackText;
      fb.textContent = sceneFeedbackText;
    }
    if (countLabel) countLabel.textContent = `Scenes (${filtered.length})`;
    if (clearBtn) clearBtn.hidden = scenes.length === 0;
    if (!list) return;
    if (!filtered.length) {
      list.innerHTML = `<div class="muted small" style="text-align:center;padding:14px;border:1px dashed var(--border);border-radius:8px;margin:0">No recorded ${scenesRoomFilter === 'all' ? '' : `${scenesRoomFilter} `}scenes yet. Click Record Scene to capture a live take.</div>`;
      return;
    }
    list.innerHTML = filtered
      .map((sc) => {
        const sRoom = sc.roomId === 'private' ? 'private' : 'stage';
        return `
        <div class="scene-card" data-scene-card="${escapeHtml(sc.id)}" data-room="${sRoom}">
          <div class="memory-card-head">
            <div style="min-width:0;flex:1">
              <div class="memory-card-title" style="cursor:default;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><span class="room-badge ${sRoom === 'private' ? 'private' : ''}">${sRoom}</span>${escapeHtml(sc.title)}</div>
              <div class="memory-card-meta mono">${formatSceneTime(sc.durationMs)} · ${(sc.events || []).length} events · ${escapeHtml(sc.initialBlocking || 'gallery')}</div>
            </div>
            <div class="row" style="gap:4px;flex-shrink:0">
              <button type="button" class="scene-play-btn" data-sc-play="${escapeHtml(sc.id)}">▶ Play</button>
              <button type="button" class="icon-btn" data-sc-export="${escapeHtml(sc.id)}" aria-label="Export ${escapeHtml(sc.title)}" title="Export .scene.json">↓</button>
              <button type="button" class="icon-btn" data-sc-del="${escapeHtml(sc.id)}" aria-label="Delete scene ${escapeHtml(sc.title)}">✕</button>
            </div>
          </div>
        </div>
      `;
      })
      .join('');

    list.querySelectorAll('[data-sc-play]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sc = scenes.find((s) => s.id === btn.getAttribute('data-sc-play'));
        if (sc) startSceneReplay(sc);
      });
    });
    list.querySelectorAll('[data-sc-export]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sc = scenes.find((s) => s.id === btn.getAttribute('data-sc-export'));
        if (!sc) return;
        const blob = new Blob([JSON.stringify(sc, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${sc.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'stage-take'}.scene.json`;
        a.click();
        URL.revokeObjectURL(url);
      });
    });
    list.querySelectorAll('[data-sc-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-sc-del');
        scenes = scenes.filter((s) => s.id !== id);
        if (replayScene && replayScene.id === id) stopSceneReplay();
        saveScenes();
        renderScenesPanel();
      });
    });
  }

  function loadBlockingState() {
    try {
      const raw = localStorage.getItem(BLOCKING_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (typeof saved.spotlightEnabled === 'boolean') spotlightEnabled = saved.spotlightEnabled;
      if (Array.isArray(saved.customPresets)) customBlockingPresets = saved.customPresets;
    } catch {
      // ignore corrupted blocking state
    }
  }

  function saveBlockingState() {
    try {
      localStorage.setItem(
        BLOCKING_KEY,
        JSON.stringify({ spotlightEnabled, customPresets: customBlockingPresets }),
      );
    } catch {
      // ignore quota errors
    }
  }

  function clampNum(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function getDirectorWindowId() {
    const dir = getStageWindows().find((w) => {
      const c = findChar(w.characterId);
      return c && c.role === 'director';
    });
    return dir ? dir.windowId : null;
  }

  function resolveSpotlightWindowId() {
    if (!spotlightEnabled) return pinnedSpotlightId;
    if (pinnedSpotlightId) return pinnedSpotlightId;
    const speakingIds = getStageWindows()
      .filter((w) => !w.muted && speakingState.has(w.windowId))
      .map((w) => w.windowId);
    if (speakingIds.length === 0) return null;
    const dirId = getDirectorWindowId();
    if (dirId && speakingIds.includes(dirId)) return dirId;
    return speakingIds[0];
  }

  function getTileCameraState(windowId, spotId) {
    if (!spotId) return 'normal';
    return windowId === spotId ? 'spotlight' : 'dimmed';
  }

  function pickPrimaryDirectorIdx(tiles, focusWinId) {
    const dirIdx = tiles.findIndex((t) => t.role === 'director');
    if (dirIdx >= 0) return dirIdx;
    if (focusWinId) {
      const fIdx = tiles.findIndex((t) => t.windowId === focusWinId);
      if (fIdx >= 0) return fIdx;
    }
    return 0;
  }

  function computeBlockingLayout(preset, tiles, viewport, focusWinId) {
    const result = {};
    if (!tiles.length) return result;
    const vw = Math.max(480, Math.round(viewport.width));
    const vh = Math.max(320, Math.round(viewport.height));
    const pad = 16;
    const gap = 14;
    const availW = vw - pad * 2;
    const availH = vh - pad * 2;

    if (preset === 'gallery') {
      const cols = tiles.length <= 1 ? 1 : tiles.length <= 4 ? 2 : 3;
      const rows = Math.max(1, Math.ceil(tiles.length / cols));
      const w = Math.floor((availW - gap * (cols - 1)) / cols);
      const h = Math.floor((availH - gap * (rows - 1)) / rows);
      tiles.forEach((tile, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        result[tile.windowId] = { x: pad + col * (w + gap), y: pad + row * (h + gap), w, h, z: 10 + idx };
      });
      return result;
    }

    if (preset === 'panel') {
      if (tiles.length <= 4) {
        const w = Math.floor((availW - gap * (tiles.length - 1)) / tiles.length);
        tiles.forEach((tile, idx) => {
          result[tile.windowId] = { x: pad + idx * (w + gap), y: pad, w, h: availH, z: 10 + idx };
        });
        return result;
      }
      const cols = Math.min(4, Math.ceil(tiles.length / 2));
      const rows = Math.ceil(tiles.length / cols);
      const w = Math.floor((availW - gap * (cols - 1)) / cols);
      const h = Math.floor((availH - gap * (rows - 1)) / rows);
      tiles.forEach((tile, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        result[tile.windowId] = { x: pad + col * (w + gap), y: pad + row * (h + gap), w, h, z: 10 + idx };
      });
      return result;
    }

    if (preset === 'director-center') {
      if (tiles.length === 1) {
        result[tiles[0].windowId] = { x: pad, y: pad, w: availW, h: availH, z: 20 };
        return result;
      }
      const heroIdx = pickPrimaryDirectorIdx(tiles, focusWinId);
      const hero = tiles[heroIdx];
      const others = tiles.filter((_, i) => i !== heroIdx);
      const heroW = Math.round(clampNum(availW * 0.44, 320, 560));
      const sideW = Math.floor((availW - heroW - gap * 2) / 2);
      const heroX = pad + sideW + gap;
      result[hero.windowId] = { x: heroX, y: pad, w: heroW, h: availH, z: 30 };

      const leftWing = others.filter((_, i) => i % 2 === 0);
      const rightWing = others.filter((_, i) => i % 2 === 1);
      const placeWing = (wing, x, baseZ) => {
        if (!wing.length) return;
        const h = Math.floor((availH - gap * (wing.length - 1)) / wing.length);
        wing.forEach((tile, i) => {
          result[tile.windowId] = { x, y: pad + i * (h + gap), w: sideW, h, z: baseZ + i };
        });
      };
      placeWing(leftWing, pad, 12);
      placeWing(rightWing, heroX + heroW + gap, 15);
      return result;
    }

    // one-on-one: primary two-shot + compact standby dock
    const primaryAIdx = pickPrimaryDirectorIdx(tiles, focusWinId);
    const primaryA = tiles[primaryAIdx];
    const rest = tiles.filter((_, i) => i !== primaryAIdx);
    const partnerIdx =
      focusWinId && focusWinId !== primaryA.windowId
        ? Math.max(0, rest.findIndex((t) => t.windowId === focusWinId))
        : 0;
    const primaryB = rest[partnerIdx];
    const standby = rest.filter((_, i) => i !== partnerIdx);

    const hasStandby = standby.length > 0;
    const dockH = hasStandby ? Math.round(clampNum(availH * 0.3, 150, 210)) : 0;
    const mainH = hasStandby ? availH - dockH - gap : availH;

    if (!primaryB) {
      result[primaryA.windowId] = { x: pad, y: pad, w: availW, h: mainH, z: 25 };
      return result;
    }
    const pairW = Math.floor((availW - gap) / 2);
    result[primaryA.windowId] = { x: pad, y: pad, w: pairW, h: mainH, z: 25 };
    result[primaryB.windowId] = { x: pad + pairW + gap, y: pad, w: pairW, h: mainH, z: 24 };
    if (hasStandby) {
      const sbW = Math.floor((availW - gap * (standby.length - 1)) / standby.length);
      const sbY = pad + mainH + gap;
      standby.forEach((tile, idx) => {
        result[tile.windowId] = { x: pad + idx * (sbW + gap), y: sbY, w: sbW, h: dockH, z: 12 + idx };
      });
    }
    return result;
  }

  function normalizeTileBounds(viewport) {
    const vw = Math.max(1, viewport.width);
    const vh = Math.max(1, viewport.height);
    const slots = {};
    windows.forEach((w) => {
      slots[w.windowId] = {
        rx: Number(clampNum(w.x / vw, 0, 0.92).toFixed(4)),
        ry: Number(clampNum(w.y / vh, 0, 0.92).toFixed(4)),
        rw: Number(clampNum(w.w / vw, 0.14, 1).toFixed(4)),
        rh: Number(clampNum(w.h / vh, 0.18, 1).toFixed(4)),
      };
    });
    return slots;
  }

  function denormalizeCustomPreset(preset, tiles, viewport) {
    const vw = Math.max(480, viewport.width);
    const vh = Math.max(320, viewport.height);
    const fallback = computeBlockingLayout('gallery', tiles, viewport, null);
    const result = {};
    tiles.forEach((tile, idx) => {
      const norm = preset.slots && preset.slots[tile.windowId];
      if (!norm) {
        result[tile.windowId] = fallback[tile.windowId];
        return;
      }
      const w = Math.max(200, Math.round(norm.rw * vw));
      const h = Math.max(150, Math.round(norm.rh * vh));
      const x = Math.round(clampNum(norm.rx * vw, 0, Math.max(0, vw - w)));
      const y = Math.round(clampNum(norm.ry * vh, 0, Math.max(0, vh - h)));
      result[tile.windowId] = { x, y, w, h, z: 10 + idx };
    });
    return result;
  }

  function getStageViewport() {
    const layer = document.getElementById('stage-tiles-layer');
    if (layer && layer.clientWidth > 0 && layer.clientHeight > 0) {
      return { width: layer.clientWidth, height: layer.clientHeight };
    }
    const overlay = document.getElementById('stage-overlay');
    if (overlay && overlay.clientWidth > 0 && overlay.clientHeight > 0) {
      return { width: overlay.clientWidth, height: overlay.clientHeight };
    }
    return { width: window.innerWidth || 1280, height: (window.innerHeight || 800) - 44 };
  }

  function applyRectMapWithSpatial(rectMap) {
    const vp = getStageViewport();
    windows.forEach((win) => {
      const r = rectMap[win.windowId];
      if (!r) return;
      win.maximized = false;
      win.x = r.x;
      win.y = r.y;
      win.w = r.w;
      win.h = r.h;
      win.z = r.z;
      if (window.FriendBotAudioMixer) {
        const mix = window.FriendBotAudioMixer.computeSpatialMix(r, vp);
        window.FriendBotAudioMixer.updateSpatial(win.windowId, mix.pan, mix.gain);
      }
    });
    persist();
    renderStageTiles();
  }

  function applyBlockingPreset(presetId) {
    activeBlocking = presetId;
    const tiles = getStageWindows().map((w) => {
      const c = findChar(w.characterId);
      return { windowId: w.windowId, role: c ? c.role : 'friendbot', name: c ? c.name : w.windowId };
    });
    const rectMap = computeBlockingLayout(presetId, tiles, getStageViewport(), pinnedSpotlightId || focusedWindowId);
    applyRectMapWithSpatial(rectMap);
    recordSceneEvent({ type: 'blocking_change', preset: presetId });
    renderBlockingPopover();
  }

  function fitStageTilesToLayer() {
    if (viewMode !== 'stage' || window.innerWidth <= 768) return;
    const layer = document.getElementById('stage-tiles-layer');
    if (!layer) return;
    const availH = layer.clientHeight;
    if (availH <= 80) return;

    const sWins = getStageWindows();
    let maxBottom = 0;
    sWins.forEach((w) => {
      maxBottom = Math.max(maxBottom, w.y + w.h);
    });
    const targetBottom = availH - 8;
    const scaleY = maxBottom > targetBottom && maxBottom > 0 ? targetBottom / maxBottom : 1;

    sWins.forEach((win) => {
      const tile = layer.querySelector(`[data-stage-win="${win.windowId}"]`);
      if (!tile) return;
      const drawY = scaleY < 1 ? Math.max(4, Math.floor(win.y * scaleY)) : win.y;
      const drawH =
        scaleY < 1 ? Math.max(120, Math.min(targetBottom - drawY, Math.floor(win.h * scaleY))) : win.h;
      tile.style.top = `${drawY}px`;
      tile.style.height = `${drawH}px`;
      tile.classList.toggle('compact-w', win.w < 275);
      tile.classList.toggle('compact-h', drawH < 215);
    });
  }

  function renderBlockingPopover() {
    const pop = document.getElementById('stage-blocking-popover');
    const btn = document.getElementById('stage-blocking-btn');
    const spotBtn = document.getElementById('stage-spotlight-toggle');
    const pinRow = document.getElementById('stage-spotlight-pin-row');
    const pinLabel = document.getElementById('stage-spotlight-pin-label');
    const customList = document.getElementById('blocking-custom-list');

    if (pop) pop.hidden = !blockingMenuOpen;
    if (btn) {
      btn.setAttribute('aria-expanded', String(blockingMenuOpen));
      btn.classList.toggle('active', blockingMenuOpen || spotlightEnabled || Boolean(pinnedSpotlightId));
    }
    if (spotBtn) {
      spotBtn.classList.toggle('active', spotlightEnabled);
      spotBtn.setAttribute('aria-pressed', String(spotlightEnabled));
      spotBtn.textContent = spotlightEnabled ? 'On' : 'Off';
    }
    if (pinRow && pinLabel) {
      pinRow.hidden = !pinnedSpotlightId;
      if (pinnedSpotlightId) {
        const w = windows.find((item) => item.windowId === pinnedSpotlightId);
        const c = w ? findChar(w.characterId) : null;
        pinLabel.textContent = `Pinned: ${c ? c.name : pinnedSpotlightId}`;
      }
    }
    document.querySelectorAll('[data-blocking-preset]').forEach((pBtn) => {
      pBtn.classList.toggle('active', pBtn.getAttribute('data-blocking-preset') === activeBlocking);
    });
    if (customList) {
      if (!customBlockingPresets.length) {
        customList.innerHTML = '<span class="muted small" style="margin:0">No saved layouts yet.</span>';
      } else {
        customList.innerHTML = customBlockingPresets
          .map(
            (preset) => `
            <div class="blocking-custom-item">
              <button type="button" class="seg-btn ${activeBlocking === preset.id ? 'active' : ''}" data-custom-apply="${escapeHtml(preset.id)}">${escapeHtml(preset.name)}</button>
              <button type="button" class="icon-btn" data-custom-del="${escapeHtml(preset.id)}" aria-label="Delete ${escapeHtml(preset.name)}">✕</button>
            </div>
          `,
          )
          .join('');
        customList.querySelectorAll('[data-custom-apply]').forEach((applyBtn) => {
          applyBtn.addEventListener('click', () => {
            const id = applyBtn.getAttribute('data-custom-apply');
            const preset = customBlockingPresets.find((p) => p.id === id);
            if (!preset) return;
            activeBlocking = preset.id;
            const tiles = windows.map((w) => {
              const c = findChar(w.characterId);
              return { windowId: w.windowId, role: c ? c.role : 'friendbot', name: c ? c.name : w.windowId };
            });
            applyRectMapWithSpatial(denormalizeCustomPreset(preset, tiles, getStageViewport()));
            renderBlockingPopover();
          });
        });
        customList.querySelectorAll('[data-custom-del]').forEach((delBtn) => {
          delBtn.addEventListener('click', () => {
            const id = delBtn.getAttribute('data-custom-del');
            customBlockingPresets = customBlockingPresets.filter((p) => p.id !== id);
            if (activeBlocking === id) activeBlocking = 'gallery';
            saveBlockingState();
            renderBlockingPopover();
          });
        });
      }
    }
  }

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

  function renderCaptions() {
    const bar = document.getElementById('stage-captions-bar');
    const body = document.getElementById('stage-captions-body');
    const qCount = document.getElementById('stage-queue-count');
    const stopBtn = document.getElementById('stage-stop-btn');
    if (!bar || !body) return;
    const show = viewMode === 'stage' && captionsEnabled && (liveCaption || pttActive || speechQueue.length > 0);
    bar.hidden = !show;
    if (show) {
      if (liveCaption) {
        const clean = String(liveCaption.text || '').replace(/\s+/g, ' ').trim();
        const snippet = clean.length > 190 ? `…${clean.slice(clean.length - 188)}` : clean;
        const speakerLabel = liveCaption.isInterim ? `${liveCaption.speakerName} (listening)` : liveCaption.speakerName;
        body.innerHTML = `<strong style="color:${escapeHtml(liveCaption.accentHex || '#60a5fa')};margin-right:8px">${escapeHtml(speakerLabel)}</strong><span>${escapeHtml(snippet)}</span>`;
      } else if (pttActive) {
        body.textContent = 'Listening for voice cue…';
      } else {
        body.textContent = `${speechQueue.length} speakers queued`;
      }
      if (qCount) qCount.textContent = speechQueue.length > 0 ? `${speechQueue.length} queued` : '';
      if (stopBtn) stopBtn.hidden = !(speechQueue.length > 0 || speakingState.size > 0);
    }
    requestAnimationFrame(fitStageTilesToLayer);
  }

  function getQueuePos(windowId) {
    const idx = speechQueue.findIndex((q) => q.windowId === windowId);
    return idx >= 0 ? idx + 1 : 0;
  }

  function clearQueueAndStop() {
    queueGen += 1;
    queueRunning = false;
    speechQueue = [];
    speakingState.forEach((st, winId) => {
      if (st && st.timerId) clearTimeout(st.timerId);
      if (window.FriendBotAudioMixer) window.FriendBotAudioMixer.stopChannel(winId);
    });
    speakingState.clear();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    liveCaption = null;
    renderStageTiles();
    renderCaptions();
  }

  function startAgentSpeech(win, char, text, onDone, isReplay) {
    const roomId = getRoomId(win);
    const isPrivate = roomId === 'private';
    if (win.muted || (isPrivate ? privateBusMuted : stageBusMuted)) {
      if (onDone) onDone();
      return;
    }
    const prev = speakingState.get(win.windowId);
    if (prev && prev.timerId) clearTimeout(prev.timerId);
    const line = String(text || char.appearance.idleMood || `${char.name} ready.`);
    const durationMs = Math.min(6000, Math.max(2200, line.length * 72));
    const startedAt = performance.now();
    const habitat = (char.appearance && char.appearance.habitat) || {};
    if (!isPrivate) {
      liveCaption = {
        speakerName: char.name,
        accentHex: habitat.accentHex || (char.appearance && char.appearance.accentColor) || '#60a5fa',
        text: line,
        isInterim: false,
      };
      if (!isReplay) {
        recordSceneEvent({
          type: 'speech',
          windowId: win.windowId,
          speakerName: char.name,
          role: char.role,
          text: line,
        });
      }
    }
    const timerId = setTimeout(() => {
      speakingState.delete(win.windowId);
      if (isPrivate) renderPrivateCrew();
      else {
        renderStageTiles();
        renderCaptions();
      }
      if (onDone) onDone();
    }, durationMs);
    speakingState.set(win.windowId, { startedAt, durationMs, timerId, text: line, roomId });

    // Best-effort browser TTS (do not cancel other simultaneous agents)
    if ('speechSynthesis' in window) {
      lastSpeechRoom = roomId;
      const u = new SpeechSynthesisUtterance(line);
      u.pitch = (char.voice && char.voice.pitch) || 1;
      u.rate = (char.voice && char.voice.speed) || 1;
      window.speechSynthesis.speak(u);
    }

    ensureVisemeLoop();
    if (isPrivate) renderPrivateCrew();
    else {
      renderStageTiles();
      renderCaptions();
    }
  }

  function pumpSpeechQueue(gen) {
    if (queueRunning) return;
    queueRunning = true;
    const step = () => {
      if (gen !== queueGen || speechQueue.length === 0) {
        if (gen === queueGen) queueRunning = false;
        renderStageTiles();
        renderCaptions();
        return;
      }
      const next = speechQueue.shift();
      renderStageTiles();
      renderCaptions();
      const win = windows.find((w) => w.windowId === next.windowId);
      const char = win ? findChar(win.characterId) : null;
      if (!win || !char || win.muted) {
        step();
        return;
      }
      startAgentSpeech(win, char, next.text, () => {
        if (gen === queueGen) step();
      });
    };
    step();
  }

  function triggerBatchStageSpeech(items) {
    const sWins = getStageWindows();
    const candidates = (items || sWins.map((w) => {
      const c = findChar(w.characterId);
      const latest = [...w.messages].reverse().find((m) => m.role === 'agent');
      return {
        windowId: w.windowId,
        role: c ? c.role : 'friendbot',
        text: (latest && latest.text) || (c && c.appearance && c.appearance.idleMood) || 'Ready.',
      };
    })).filter((entry) => {
      const win = sWins.find((w) => w.windowId === entry.windowId);
      return win && !win.muted;
    });
    if (candidates.length === 0) return;

    if (turnMode === 'queue') {
      const directors = candidates.filter((c) => c.role === 'director');
      const others = candidates.filter((c) => c.role !== 'director');
      clearQueueAndStop();
      speechQueue = [...directors, ...others];
      pumpSpeechQueue(queueGen);
      return;
    }

    candidates.forEach((entry) => {
      const win = sWins.find((w) => w.windowId === entry.windowId);
      const char = win ? findChar(win.characterId) : null;
      if (win && char) startAgentSpeech(win, char, entry.text);
    });
  }

  function stopAgentSpeech(windowId) {
    if (window.FriendBotAudioMixer) window.FriendBotAudioMixer.stopChannel(windowId);
    const st = speakingState.get(windowId);
    if (st && st.timerId) clearTimeout(st.timerId);
    speakingState.delete(windowId);
    speechQueue = speechQueue.filter((q) => q.windowId !== windowId);
    const win = windows.find((w) => w.windowId === windowId);
    if (getRoomId(win) === 'private') renderPrivateCrew();
    else {
      renderStageTiles();
      renderCaptions();
    }
  }

  function ensureVisemeLoop() {
    if (visemeRaf !== null) return;
    const tick = () => {
      const hasPrivateOpen = roomLayout === 'split' || roomLayout === 'private';
      if (speakingState.size === 0 || (viewMode !== 'stage' && !hasPrivateOpen)) {
        visemeRaf = null;
        return;
      }
      const now = performance.now();
      const directorSpeaking =
        duckingEnabled &&
        getStageWindows().some((w) => {
          const c = charByIdOrFind(w.characterId);
          return c && c.role === 'director' && !w.muted && speakingState.has(w.windowId);
        });
      speakingState.forEach((st, winId) => {
        const tile = document.querySelector(`[data-stage-win="${winId}"]`);
        if (!tile) return;
        const win = windows.find((w) => w.windowId === winId);
        const char = win ? findChar(win.characterId) : null;
        const isPrivate = getRoomId(win) === 'private';
        const ducked = !isPrivate && Boolean(directorSpeaking && char && char.role !== 'director');
        tile.dataset.ducked = ducked ? 'true' : 'false';

        const elapsed = (now - st.startedAt) % Math.max(600, st.text.length * 72);
        const idx = Math.floor(elapsed / 72) % Math.max(1, st.text.length);
        const code = charToViseme(st.text[idx] || ' ');
        const shape = VISEME_SHAPES[code] || VISEME_SHAPES.REST;
        const liveAmp = window.FriendBotAudioMixer ? window.FriendBotAudioMixer.getAmplitude(winId) : 0;
        const open = liveAmp > 0.01 ? Math.min(1, Math.max(0.06, shape.open * 0.45 + liveAmp * 0.65)) : shape.open;

        tile.dataset.viseme = code;
        const mountEl = tile.querySelector('.rf-live-mount');
        if (mountEl && window.RigForgeLive) {
          const wObj = windows.find((item) => item.windowId === winId);
          const cObj = wObj ? findChar(wObj.characterId) : null;
          if (cObj && cObj.rigProfile && window.RigForgeLive.isValidProfile(cObj.rigProfile)) {
            const rx = lastReactionByWin.get(winId);
            const emotion = (rx && rx.emotion) || (cObj.rigProfile.personality && cObj.rigProfile.personality.defaultEmotion) || 'neutral';
            window.RigForgeLive.update(mountEl, {
              profile: cObj.rigProfile,
              emotion,
              gestureId: (rx && rx.gesture) || 'nod',
              gestureTriggerKey: (rx && rx.seq) || 0,
              speaking: true,
              viseme: code,
              audioOpenness: open,
              paused: false,
              muted: Boolean(wObj && wObj.muted),
              compact: tile.classList.contains('compact-w') || tile.classList.contains('compact-h'),
              ambientKey: winId,
              roomId: wObj && getRoomId(wObj) === 'private' ? 'private' : 'stage',
            });
          }
        }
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

  function charByIdOrFind(id) {
    return findChar(id);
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
    const taskbar = document.querySelector('.taskbar');
    const inStage = viewMode === 'stage';

    if (overlay) overlay.hidden = !inStage;
    if (winLayer) winLayer.hidden = inStage;
    if (controls) controls.hidden = !inStage;
    if (taskbar) taskbar.setAttribute('data-view-mode', viewMode);
    if (toggleBtn) {
      toggleBtn.textContent = inStage ? 'Text View' : 'Stage View';
      toggleBtn.setAttribute('aria-pressed', String(inStage));
    }

    if (inStage) {
      applyStageBg();
      syncStageBroadcastTargets();
      renderStageTiles();
      renderSceneBar();
      renderCaptions();
      renderBlockingPopover();
      ensureVisemeLoop();
    } else {
      const bar = document.getElementById('stage-broadcast-bar');
      if (bar) bar.hidden = true;
      stageBroadcastOpen = false;
      blockingMenuOpen = false;
      renderSceneBar();
      renderBlockingPopover();
      renderWindows();
    }
  }

  function syncStageBroadcastTargets() {
    const sel = document.getElementById('stage-broadcast-target');
    if (!sel) return;
    const prev = sel.value || 'all';
    sel.innerHTML =
      '<option value="all">All Agents</option>' +
      getStageWindows()
        .map((w) => {
          const c = findChar(w.characterId);
          return c ? `<option value="${escapeHtml(w.windowId)}">${escapeHtml(c.name)}</option>` : '';
        })
        .join('');
    sel.value = prev;
  }

  function renderStageTiles() {
    if (viewMode !== 'stage') return;
    const layer = document.getElementById('stage-tiles-layer');
    if (!layer) return;
    layer.innerHTML = '';
    if (window.RigForgeLive) window.RigForgeLive.unmountDetached();

    const sWins = getStageWindows();
    const viewport = getStageViewport();
    const spotlightId = resolveSpotlightWindowId();
    const directorSpeaking =
      duckingEnabled &&
      sWins.some((w) => {
        const c = findChar(w.characterId);
        return c && c.role === 'director' && !w.muted && speakingState.has(w.windowId);
      });

    sWins.forEach((win) => {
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
      const qPos = getQueuePos(win.windowId);
      const cameraState = getTileCameraState(win.windowId, spotlightId);
      const isPinned = pinnedSpotlightId === win.windowId;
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
      tile.dataset.camera = cameraState;
      tile.dataset.queuePos = String(qPos);
      tile.dataset.pan = String(mix.pan);
      tile.dataset.gain = String(mix.gain);
      tile.dataset.viseme = 'REST';
      tile.setAttribute('aria-label', `${char.name} stage tile`);
      tile.style.left = `${win.x}px`;
      tile.style.top = `${win.y}px`;
      tile.style.width = `${win.w}px`;
      tile.style.height = `${win.h}px`;
      tile.style.zIndex = String(cameraState === 'spotlight' ? win.z + 40 : win.z);
      tile.style.background = habitat.backgroundCss;
      tile.style.setProperty('--tile-accent', habitat.accentHex);
      tile.style.borderColor =
        cameraState === 'spotlight' || speaking
          ? habitat.accentHex
          : qPos > 0
            ? `${habitat.accentHex}AA`
            : `${habitat.accentHex}77`;
      tile.style.boxShadow =
        cameraState === 'spotlight'
          ? `0 0 0 1px ${habitat.accentHex}, 0 0 38px ${habitat.accentHex}66`
          : speaking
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

      const hasLiveRig = Boolean(window.RigForgeLive && window.RigForgeLive.isValidProfile(char.rigProfile));
      const showLiveRig = hasLiveRig && !preferSnapshotByChar.has(char.id);
      const lastRx = lastReactionByWin.get(win.windowId);
      const liveEmotion = showLiveRig
        ? (lastRx && lastRx.emotion) || (char.rigProfile.personality && char.rigProfile.personality.defaultEmotion) || 'neutral'
        : 'neutral';
      if (showLiveRig) tile.classList.add('live-rig-tile');
      tile.dataset.renderMode = showLiveRig ? 'live-rig' : 'snapshot';

      const liveToggleBtn = hasLiveRig
        ? `<button type="button" class="stage-spot-btn live-toggle ${showLiveRig ? 'active' : ''}" data-st-act="live-toggle" title="${showLiveRig ? 'Switch to snapshot portrait' : 'Switch to live Rig Forge rig'}" aria-label="Toggle live rig for ${escapeHtml(char.name)}">✦</button>`
        : '';

      const bodyIdle = idle === 'head-tilt' ? 'idle-head-tilt' : 'idle-breathing';
      tile.innerHTML = `
        ${showLiveRig ? '<div class="rf-live-mount"></div>' : ''}
        <div class="stage-tile-header">
          <span data-stage-habitat>${escapeHtml(habitat.label)}${panLabel ? ` · ${escapeHtml(panLabel)}` : ''}</span>
          <span class="stage-tile-header-right">
            <span data-stage-status>${speaking ? (ducked ? 'Ducked' : 'Speaking') : qPos > 0 ? `Queued #${qPos}` : escapeHtml(showLiveRig ? liveEmotion : idle)}</span>
            ${liveToggleBtn}
            <button type="button" class="stage-spot-btn promote" data-st-act="to-private" title="Move ${escapeHtml(char.name)} to Private Crew" aria-label="Move ${escapeHtml(char.name)} to Private Crew">→</button>
            <button type="button" class="stage-spot-btn ${isPinned ? 'active' : ''}" data-st-act="spot" aria-label="${isPinned ? `Release spotlight on ${escapeHtml(char.name)}` : `Spotlight ${escapeHtml(char.name)}`}" aria-pressed="${isPinned}" title="${isPinned ? 'Release spotlight pin' : 'Pin spotlight camera'}">◎</button>
          </span>
        </div>
        ${showLiveRig ? '' : `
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
        </div>`}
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

      if (showLiveRig) {
        const mountEl = tile.querySelector('.rf-live-mount');
        if (mountEl) {
          window.RigForgeLive.mount(mountEl, {
            profile: char.rigProfile,
            emotion: liveEmotion,
            gestureId: (lastRx && lastRx.gesture) || (speaking ? 'nod' : 'none'),
            gestureTriggerKey: (lastRx && lastRx.seq) || 0,
            speaking,
            viseme: 'REST',
            audioOpenness: 0,
            paused: Boolean(win.minimized),
            muted: Boolean(win.muted),
            compact: win.w < 275 || win.h < 215,
            ambientKey: win.windowId,
            roomId: 'stage',
          });
        }
      }

      tile.querySelector('[data-st-act="live-toggle"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (preferSnapshotByChar.has(char.id)) preferSnapshotByChar.delete(char.id);
        else preferSnapshotByChar.add(char.id);
        renderStageTiles();
      });

      tile.querySelector('[data-st-act="to-private"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        moveWindowToRoom(win.windowId, 'private');
      });

      tile.querySelector('[data-st-act="spot"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        pinnedSpotlightId = pinnedSpotlightId === win.windowId ? null : win.windowId;
        recordSceneEvent({ type: 'spotlight_change', spotlightWindowId: pinnedSpotlightId });
        renderStageTiles();
        renderBlockingPopover();
      });

      tile.querySelector('[data-st-act="speak"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (turnMode === 'queue' && (queueRunning || speakingState.size > 0)) {
          speechQueue.push({ windowId: win.windowId, role: char.role, text: speechSample });
          renderStageTiles();
          renderCaptions();
          if (!queueRunning) pumpSpeechQueue(queueGen);
        } else {
          startAgentSpeech(win, char, speechSample);
        }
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
          const vp = getStageViewport();
          tile.classList.toggle('compact-w', win.w < 275);
          tile.classList.toggle('compact-h', win.h < 215);
          if (window.FriendBotAudioMixer) {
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
    fitStageTilesToLayer();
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
      if (typeof saved.privateBroadcast === 'string') {
        privateBroadcast = saved.privateBroadcast;
      }
      if (Array.isArray(saved.privateEvents)) {
        privateEvents = saved.privateEvents;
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
        JSON.stringify({ characters, windows, activeBroadcast, privateBroadcast, privateEvents, mcpEndpoint, totalTokens }),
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
    const shaped =
      window.RigForgeLive && char && char.rigProfile
        ? window.RigForgeLive.shapeSpeechForProfile(char.rigProfile, text, window.speechSynthesis.getVoices())
        : null;
    const u = new SpeechSynthesisUtterance((shaped && shaped.text) || text);
    u.pitch = (shaped && shaped.pitch) || (char.voice && char.voice.pitch) || 1;
    u.rate = (shaped && shaped.rate) || (char.voice && char.voice.speed) || 1;
    if (shaped && shaped.voice) u.voice = shaped.voice;
    window.speechSynthesis.speak(u);
  }

  function updateTray() {
    const botsEl = document.getElementById('tray-bots');
    const tokEl = document.getElementById('tray-tokens');
    const statusEl = document.getElementById('tray-status');
    const clockEl = document.getElementById('tray-clock');

    const sWins = getStageWindows();
    const activeBots = sWins.filter((w) => !w.minimized).length;
    if (botsEl) botsEl.textContent = `Bots: ${activeBots}/${sWins.length}`;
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
    getStageWindows().forEach((win) => {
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

  async function sendMessageToWindow(win, promptText, isBroadcast, roomOverride) {
    const char = findChar(win.characterId);
    if (!char) return;
    const room = roomOverride === 'private' || getRoomId(win) === 'private' ? 'private' : 'stage';
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    win.messages.push({
      role: isBroadcast ? 'system' : 'user',
      sender: isBroadcast ? (room === 'private' ? 'Private Cue' : 'Director Broadcast') : 'You',
      text: promptText,
      time,
    });
    if (room === 'private') {
      privateEvents.push({
        id: `pe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: 'user',
        sender: isBroadcast ? 'Private Cue' : 'You',
        text: promptText,
        time,
      });
      renderPrivateCrew();
    }
    persist();
    if (room === 'stage') renderWindows();

    stageBusy = true;
    updateTray();
    const memCtx = buildMemoryContextBlockStandalone(char.id, room);
    const rxEval =
      window.RigForgeLive && char.rigProfile
        ? window.RigForgeLive.evaluateReaction(char.rigProfile, promptText)
        : null;
    if (rxEval && rxEval.matched && rxEval.reaction) {
      reactionTriggerSeq += 1;
      lastReactionByWin.set(win.windowId, { ...rxEval.reaction, seq: reactionTriggerSeq });
    } else {
      lastReactionByWin.delete(win.windowId);
    }

    const res = await window.FriendBotMCP.runInference({
      character: char,
      prompt: promptText,
      broadcast: room === 'private' ? privateBroadcast : activeBroadcast,
      memoryBlock: memCtx.block,
      memoryTitle: memCtx.title,
    });
    const finalText =
      res.backend !== 'llama.cpp' && rxEval && rxEval.responseLine
        ? rxEval.responseLine
        : res.text;
    if (room === 'stage') totalTokens += res.tokens;
    const replyTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    win.messages.push({
      role: 'agent',
      sender: `${char.name} (${res.backend} · ${res.latencyMs}ms)`,
      text: finalText,
      time: replyTime,
    });
    if (room === 'private') {
      privateEvents.push({
        id: `pe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: 'agent',
        sender: char.name,
        text: finalText,
        time: replyTime,
      });
      renderPrivateCrew();
    }
    stageBusy = false;
    persist();
    if (room === 'stage') renderWindows();
    updateTray();
    const busMuted = room === 'private' ? privateBusMuted : stageBusMuted;
    if (!busMuted && !win.muted) {
      if (room === 'private') startAgentSpeech(win, char, finalText);
      else speakText(finalText, char, win.muted);
    }
  }

  function renderWindows() {
    renderRoomLayout();
    renderPrivateCrew();
    if (viewMode === 'stage') {
      renderStageTiles();
      renderTaskbar();
      updateTray();
      return;
    }
    const layer = document.getElementById('windows-layer');
    if (!layer) return;
    layer.innerHTML = '';

    getStageWindows().forEach((win) => {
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
          <button type="button" class="win-ctrl-btn to-private" data-act="to-private" data-move-private="${escapeHtml(char.name.toLowerCase())}" title="Move ${escapeHtml(char.name)} to Private Crew" aria-label="Move ${escapeHtml(char.name)} to Private Crew">→</button>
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
          if (act === 'to-private') {
            moveWindowToRoom(win.windowId, 'private');
            return;
          } else if (act === 'mute') {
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
            z: Math.max(
              window.FriendBotWM.nextZ(),
              ...windows.map((w) => (w.z || 0) + 1),
            ),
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
    renderMemoryPanel();
    renderScenesPanel();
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
    const visible = getStageWindows().filter((w) => !w.minimized);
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
        } else if (act === 'open-memory') {
          openMenuTab('memory');
        } else if (act === 'open-scenes') {
          openMenuTab('scenes');
        }
      });
    });

    const saveCurrentSessionMemory = (customTitle, clearAfter, roomId) => {
      const scopedRoom = roomId === 'private' ? 'private' : 'stage';
      const digest = buildSessionDigestStandalone(customTitle, scopedRoom);
      memories = [digest, ...memories].slice(0, 30);
      if (clearAfter) {
        if (scopedRoom === 'private') {
          privateBroadcast = '';
          privateEvents = [];
        } else {
          activeBroadcast = '';
        }
        windows
          .filter((w) => getRoomId(w) === scopedRoom)
          .forEach((w) => {
            const c = findChar(w.characterId);
            w.messages = [
              {
                role: 'system',
                sender: scopedRoom === 'private' ? 'Private Crew' : 'Stage',
                text: `${c ? c.appearance.idleMood : 'Ready.'} Prior session saved to memory.`,
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              },
            ];
          });
        persist();
        renderBroadcast();
        renderPrivateCrew();
        renderWindows();
      }
      saveMemories();
      expandedMemoryId = digest.id;
      memoryFeedbackText = `Saved ${scopedRoom === 'private' ? 'Private' : 'Stage'} digest "${digest.title}"`;
      renderMemoryPanel();
      return digest;
    };

    document.getElementById('stage-save-session-btn')?.addEventListener('click', () => {
      saveCurrentSessionMemory('', false, 'stage');
      openMenuTab('memory');
    });

    document.getElementById('memory-scope-stage')?.addEventListener('click', () => {
      memoryRoomScope = 'stage';
      renderMemoryPanel();
    });
    document.getElementById('memory-scope-private')?.addEventListener('click', () => {
      memoryRoomScope = 'private';
      renderMemoryPanel();
    });
    document.querySelectorAll('[data-mem-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const f = btn.getAttribute('data-mem-filter');
        if (f === 'all' || f === 'stage' || f === 'private') {
          memoryRoomFilter = f;
          renderMemoryPanel();
        }
      });
    });

    document.getElementById('scenes-scope-stage')?.addEventListener('click', () => {
      scenesRoomScope = 'stage';
      renderScenesPanel();
    });
    document.getElementById('scenes-scope-private')?.addEventListener('click', () => {
      scenesRoomScope = 'private';
      renderScenesPanel();
    });
    document.querySelectorAll('[data-scene-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const f = btn.getAttribute('data-scene-filter');
        if (f === 'all' || f === 'stage' || f === 'private') {
          scenesRoomFilter = f;
          renderScenesPanel();
        }
      });
    });

    document.getElementById('memory-save-btn')?.addEventListener('click', () => {
      const titleInput = document.getElementById('memory-title-input');
      const clearCheck = document.getElementById('memory-clear-toggle');
      const title = titleInput ? titleInput.value.trim() : '';
      saveCurrentSessionMemory(title, Boolean(clearCheck && clearCheck.checked), memoryRoomScope);
      if (titleInput) titleInput.value = '';
    });

    document.getElementById('memory-export-btn')?.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(memories, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'stage-memory.json';
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById('memory-import-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const raw = JSON.parse(await file.text());
        const arr = Array.isArray(raw) ? raw : [raw];
        const valid = arr.filter((d) => d && typeof d.id === 'string' && typeof d.title === 'string' && typeof d.summary === 'string');
        if (!valid.length) throw new Error('No valid memory digests found.');
        const existing = new Set(memories.map((m) => m.id));
        memories = [...valid.filter((d) => !existing.has(d.id)), ...memories].slice(0, 30);
        saveMemories();
        memoryFeedbackText = `Imported ${valid.length} memory digest(s).`;
      } catch (err) {
        memoryFeedbackText = `Import error: ${err.message}`;
      }
      renderMemoryPanel();
      e.target.value = '';
    });

    document.getElementById('memory-clear-all-btn')?.addEventListener('click', () => {
      memories = [];
      expandedMemoryId = null;
      memoryFeedbackText = 'Cleared all saved memories.';
      saveMemories();
      renderMemoryPanel();
    });

    document.getElementById('scene-record-btn')?.addEventListener('click', startSceneRecording);
    document.getElementById('scene-stop-btn')?.addEventListener('click', stopSceneRecording);
    document.getElementById('stage-scene-stop-btn')?.addEventListener('click', stopSceneRecording);
    document.getElementById('replay-play-toggle')?.addEventListener('click', () => {
      if (!replayScene) return;
      if (!replayPlaying && replayTimeMs >= replayScene.durationMs) {
        scrubSceneReplay(0);
      }
      replayPlaying = !replayPlaying;
      if (replayPlaying) startReplayTimer();
      else stopReplayTimer();
      renderSceneBar();
    });
    document.getElementById('replay-speed-toggle')?.addEventListener('click', () => {
      replaySpeed = replaySpeed === 1 ? 2 : 1;
      renderSceneBar();
    });
    document.getElementById('replay-scrubber')?.addEventListener('input', (e) => {
      scrubSceneReplay(Number(e.target.value));
    });
    document.getElementById('replay-close-btn')?.addEventListener('click', stopSceneReplay);
    document.getElementById('scene-clear-all-btn')?.addEventListener('click', () => {
      scenes = [];
      stopSceneReplay();
      saveScenes();
      sceneFeedbackText = 'Cleared all saved scenes.';
      renderScenesPanel();
    });
    document.getElementById('scene-import-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        const valid = arr.filter((s) => s && s.version === 1 && typeof s.id === 'string' && typeof s.title === 'string' && Array.isArray(s.events));
        if (!valid.length) throw new Error('No valid .scene.json recordings found.');
        const existing = new Set(scenes.map((s) => s.id));
        scenes = [...valid.filter((s) => !existing.has(s.id)), ...scenes].slice(0, 20);
        saveScenes();
        sceneFeedbackText = `Imported ${valid.length} scene recording(s).`;
      } catch (err) {
        sceneFeedbackText = `Import error: ${err.message}`;
      }
      renderScenesPanel();
      e.target.value = '';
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
        const existingIdx = characters.findIndex((c) => c.id === parsed.id);
        let msg;
        if (existingIdx >= 0) {
          characters[existingIdx] = parsed;
          msg = `Updated "${parsed.name}" in place${parsed.rigProfile ? ' (live Rig Forge rig)' : ''}.`;
        } else {
          characters.push(parsed);
          msg = `Imported "${parsed.name}"${parsed.rigProfile ? ' with live Rig Forge rig' : ''}. Click Mount above to open window.`;
        }
        persist();
        renderCommandLists();
        renderWindows();
        status.hidden = false;
        status.textContent = msg;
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
      recordSceneEvent({ type: 'stage_bg', preset: stageBg });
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

    document.getElementById('stage-turn-mode-select')?.addEventListener('change', (e) => {
      turnMode = e.target.value;
      duckingEnabled = turnMode === 'ducking';
      if (window.FriendBotAudioMixer) window.FriendBotAudioMixer.setDuckingEnabled(duckingEnabled);
      if (turnMode !== 'queue') speechQueue = [];
      renderStageTiles();
      renderCaptions();
    });

    document.getElementById('stage-spatial-btn')?.addEventListener('click', (e) => {
      spatialEnabled = !spatialEnabled;
      e.currentTarget.classList.toggle('active', spatialEnabled);
      e.currentTarget.setAttribute('aria-pressed', String(spatialEnabled));
      if (window.FriendBotAudioMixer) window.FriendBotAudioMixer.setSpatialEnabled(spatialEnabled);
      renderStageTiles();
    });

    document.getElementById('stage-ambient-btn')?.addEventListener('click', (e) => {
      ambientEnabled = !ambientEnabled;
      e.currentTarget.classList.toggle('active', ambientEnabled);
      e.currentTarget.setAttribute('aria-pressed', String(ambientEnabled));
      if (window.RigForgeLive) window.RigForgeLive.setAmbientEnabled(ambientEnabled);
    });

    document.getElementById('stage-cc-btn')?.addEventListener('click', (e) => {
      captionsEnabled = !captionsEnabled;
      e.currentTarget.classList.toggle('active-emerald', captionsEnabled);
      e.currentTarget.setAttribute('aria-pressed', String(captionsEnabled));
      renderCaptions();
    });

    document.getElementById('stage-blocking-btn')?.addEventListener('click', () => {
      blockingMenuOpen = !blockingMenuOpen;
      renderBlockingPopover();
    });
    document.getElementById('stage-blocking-close')?.addEventListener('click', () => {
      blockingMenuOpen = false;
      renderBlockingPopover();
    });
    document.getElementById('stage-spotlight-toggle')?.addEventListener('click', () => {
      spotlightEnabled = !spotlightEnabled;
      saveBlockingState();
      renderBlockingPopover();
      renderStageTiles();
    });
    document.getElementById('stage-spotlight-unpin')?.addEventListener('click', () => {
      pinnedSpotlightId = null;
      renderBlockingPopover();
      renderStageTiles();
    });
    document.querySelectorAll('[data-blocking-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const presetId = btn.getAttribute('data-blocking-preset');
        if (presetId) applyBlockingPreset(presetId);
      });
    });
    document.getElementById('blocking-save-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('blocking-custom-name');
      const name = input ? input.value.trim() : '';
      if (!name) return;
      const preset = {
        id: `custom-${Date.now().toString(36)}`,
        name,
        createdAt: Date.now(),
        slots: normalizeTileBounds(getStageViewport()),
      };
      customBlockingPresets.push(preset);
      activeBlocking = preset.id;
      if (input) input.value = '';
      saveBlockingState();
      renderBlockingPopover();
    });

    document.getElementById('stage-broadcast-btn')?.addEventListener('click', () => toggleStageBroadcast());
    document.getElementById('stage-broadcast-close')?.addEventListener('click', () => toggleStageBroadcast(false));

    const dispatchFromStageBar = async (mode) => {
      const input = document.getElementById('stage-broadcast-text');
      const targetSel = document.getElementById('stage-broadcast-target');
      const notice = document.getElementById('stage-ptt-notice');
      const text = input ? input.value.trim() : '';
      if (!text) return;
      input.value = '';
      if (notice) notice.hidden = true;
      const target = targetSel ? targetSel.value : 'all';
      await broadcastToMainStageImmediate(text, mode, target);
    };

    document.getElementById('stage-broadcast-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      void dispatchFromStageBar('broadcast');
    });
    document.getElementById('stage-ask-btn')?.addEventListener('click', () => {
      void dispatchFromStageBar('prompt');
    });
    document.getElementById('stage-stop-btn')?.addEventListener('click', () => clearQueueAndStop());

    const setPttUi = (on) => {
      pttActive = on;
      const btn = document.getElementById('stage-ptt-btn');
      if (btn) {
        btn.classList.toggle('active-danger', on);
        btn.setAttribute('aria-pressed', String(on));
        btn.textContent = on ? 'Listening' : 'Talk';
      }
      renderCaptions();
    };

    const stopStandalonePtt = () => {
      if (pttRec) {
        try { pttRec.stop(); } catch { /* ignore */ }
        pttRec = null;
      }
      setPttUi(false);
    };

    const startStandalonePtt = () => {
      if (pttActive || viewMode !== 'stage') return;
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      const notice = document.getElementById('stage-ptt-notice');
      if (!SR) {
        if (notice) {
          notice.hidden = false;
          notice.textContent = 'Browser speech recognition unavailable here. Type a cue below or connect Whisper.cpp.';
        }
        toggleStageBroadcast(true);
        return;
      }
      const rec = new SR();
      rec.interimResults = true;
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript || '';
        liveCaption = { speakerName: 'You', accentHex: '#ef4444', text: transcript, isInterim: true };
        renderCaptions();
        if (ev.results?.[0]?.isFinal && transcript.trim()) {
          const inp = document.getElementById('stage-broadcast-text');
          if (inp) inp.value = transcript.trim();
          void dispatchFromStageBar('prompt');
        }
      };
      rec.onerror = () => {
        stopStandalonePtt();
        toggleStageBroadcast(true);
      };
      rec.onend = () => stopStandalonePtt();
      pttRec = rec;
      liveCaption = { speakerName: 'You', accentHex: '#ef4444', text: 'Listening… release Space or click Talk.', isInterim: true };
      setPttUi(true);
      try { rec.start(); } catch { stopStandalonePtt(); }
    };

    document.getElementById('stage-ptt-btn')?.addEventListener('click', () => {
      if (pttActive) stopStandalonePtt();
      else startStandalonePtt();
    });

    window.addEventListener('keydown', (e) => {
      if (viewMode !== 'stage' || e.code !== 'Space' || e.repeat) return;
      const tag = (e.target && e.target.tagName ? e.target.tagName : '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const menu = document.getElementById('command-menu');
      if ((menu && !menu.hidden) || blockingMenuOpen) return;
      e.preventDefault();
      if (!pttActive) startStandalonePtt();
    });
    window.addEventListener('keyup', (e) => {
      if (viewMode === 'stage' && e.code === 'Space' && pttActive) {
        e.preventDefault();
        stopStandalonePtt();
      }
    });

    window.addEventListener('resize', () => {
      if (viewMode === 'stage') fitStageTilesToLayer();
    });

    document.getElementById('stage-speak-all-btn')?.addEventListener('click', () => {
      triggerBatchStageSpeech();
    });

    // Phase 3: Room Split & Dual Audio Buses
    document.querySelectorAll('[data-room-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-room-mode');
        if (mode === 'stage' || mode === 'split' || mode === 'private') {
          roomLayout = mode;
          saveRoomPrefs();
          renderRoomLayout();
          if (mode !== 'private') {
            requestAnimationFrame(() => {
              const d = document.getElementById('desktop-surface');
              if (d) d.scrollLeft = 0;
              if (viewMode === 'stage') applyBlockingPreset(activeBlocking || 'gallery');
              else tileAllWindows();
            });
          }
        }
      });
    });

    const muteRoomAudioImmediately = (roomId) => {
      if (window.FriendBotAudioMixer) window.FriendBotAudioMixer.setRoomMuted(roomId, true);
      windows
        .filter((w) => getRoomId(w) === roomId)
        .forEach((w) => {
          if (window.FriendBotAudioMixer) window.FriendBotAudioMixer.stopChannel(w.windowId);
          const st = speakingState.get(w.windowId);
          if (st && st.timerId) clearTimeout(st.timerId);
          speakingState.delete(w.windowId);
        });
      if ('speechSynthesis' in window && (lastSpeechRoom === roomId || speakingState.size === 0)) {
        window.speechSynthesis.cancel();
        if (lastSpeechRoom === roomId) lastSpeechRoom = null;
      }
    };

    document.getElementById('stage-bus-mute-btn')?.addEventListener('click', () => {
      stageBusMuted = !stageBusMuted;
      if (stageBusMuted) muteRoomAudioImmediately('stage');
      else if (window.FriendBotAudioMixer) window.FriendBotAudioMixer.setRoomMuted('stage', false);
      if (window.RigForgeLive) window.RigForgeLive.setRoomMuted('stage', stageBusMuted);
      renderRoomLayout();
      renderStageTiles();
      renderCaptions();
    });

    document.getElementById('private-bus-mute-btn')?.addEventListener('click', () => {
      privateBusMuted = !privateBusMuted;
      if (privateBusMuted) muteRoomAudioImmediately('private');
      else if (window.FriendBotAudioMixer) window.FriendBotAudioMixer.setRoomMuted('private', false);
      if (window.RigForgeLive) window.RigForgeLive.setRoomMuted('private', privateBusMuted);
      renderPrivateCrew();
    });

    document.getElementById('private-density-btn')?.addEventListener('click', () => {
      privateDensityMode =
        privateDensityMode === 'standard' ? 'compact' : privateDensityMode === 'compact' ? 'auto' : 'standard';
      renderPrivateCrew();
    });

    document.getElementById('private-quick-pitch-btn')?.addEventListener('click', (e) => {
      const text = e.currentTarget.dataset.pitchText || '';
      if (text) {
        e.currentTarget.textContent = 'Pitched';
        void broadcastToMainStageImmediate(text, 'broadcast', 'all');
      }
    });

    document.getElementById('private-broadcast-clear')?.addEventListener('click', () => {
      privateBroadcast = '';
      persist();
      renderPrivateCrew();
    });

    document.getElementById('private-mount-btn')?.addEventListener('click', () => {
      const sel = document.getElementById('private-mount-select');
      const char = sel ? findChar(sel.value) : null;
      if (!char) return;
      const newWin = {
        windowId: `win-${char.id}-${Date.now().toString(36).slice(-4)}`,
        characterId: char.id,
        roomId: 'private',
        x: 120,
        y: 60,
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
            sender: 'Private Crew',
            text: `Mounted ${char.name} backstage in Private Crew.`,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ],
      };
      windows.push(newWin);
      persist();
      renderRoomLayout();
      renderPrivateCrew();
      renderWindows();
    });

    const submitPrivate = (mode) => {
      const inp = document.getElementById('private-prompt-input');
      const tgt = document.getElementById('private-target-select');
      const text = inp ? inp.value.trim() : '';
      if (!text) return;
      const pWins = getPrivateWindows();
      if (!pWins.length) return;
      if (inp) inp.value = '';
      privateTranscriptOpen = true;
      if (mode === 'broadcast') {
        privateBroadcast = text;
        persist();
        renderPrivateCrew();
        pWins.forEach((w) => void sendMessageToWindow(w, text, true, 'private'));
        return;
      }
      const targetId = tgt ? tgt.value : 'all';
      const targets = targetId === 'all' ? pWins : pWins.filter((w) => w.windowId === targetId);
      targets.forEach((w) => void sendMessageToWindow(w, text, false, 'private'));
    };

    document.getElementById('private-transcript-toggle')?.addEventListener('click', () => {
      privateTranscriptOpen = !privateTranscriptOpen;
      renderPrivateCrew();
    });
    document.getElementById('private-composer-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      submitPrivate('prompt');
    });
    document.getElementById('private-cue-all-btn')?.addEventListener('click', () => {
      submitPrivate('broadcast');
    });

    const splitHandle = document.getElementById('room-split-handle');
    if (splitHandle) {
      splitHandle.addEventListener('dblclick', () => {
        splitRatio = 0.65;
        saveRoomPrefs();
        renderRoomLayout();
      });
      splitHandle.addEventListener('pointerdown', (e) => {
        const wrap = document.getElementById('dual-room-wrap');
        if (!wrap) return;
        e.preventDefault();
        const rect = wrap.getBoundingClientRect();
        const onMove = (ev) => {
          splitRatio = clampSplit((ev.clientX - rect.left) / Math.max(1, rect.width));
          renderRoomLayout();
        };
        const onUp = () => {
          saveRoomPrefs();
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          requestAnimationFrame(() => {
            const d = document.getElementById('desktop-surface');
            if (d) d.scrollLeft = 0;
            if (viewMode === 'stage') applyBlockingPreset(activeBlocking || 'gallery');
            else tileAllWindows();
          });
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });
    }

    // Phase 3: Tier 2 WebM Recorder controls
    document.getElementById('webm-mode-canvas')?.addEventListener('click', () => {
      if (isRecordingWebm) return;
      webmMode = 'canvas';
      renderWebmUi();
    });
    document.getElementById('webm-mode-tab')?.addEventListener('click', () => {
      if (isRecordingWebm) return;
      webmMode = 'tab';
      renderWebmUi();
    });
    document.getElementById('webm-record-btn')?.addEventListener('click', () => void startWebmRecording());
    document.getElementById('webm-stop-btn')?.addEventListener('click', stopWebmRecording);
    document.getElementById('room-bar-webm-stop')?.addEventListener('click', stopWebmRecording);
    document.getElementById('stage-scene-webm-stop-btn')?.addEventListener('click', stopWebmRecording);

    // Close Command Center & Blocking Popover on desktop click outside
    document.getElementById('desktop-surface')?.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('#command-menu') && !e.target.closest('[data-action]')) {
        toggleCommandMenu(false);
      }
      if (blockingMenuOpen && !e.target.closest('#stage-blocking-popover') && !e.target.closest('#stage-blocking-btn')) {
        blockingMenuOpen = false;
        renderBlockingPopover();
      }
    });
  }

  // Boot sequence
  loadPersisted();
  loadRoomPrefs();
  loadBlockingState();
  loadMemories();
  loadScenes();
  if (windows.length === 0) {
    seedDefaultWindows();
  }
  window.FriendBotTheme.applyTheme(theme);
  renderRoomLayout();
  renderWebmUi();
  renderBroadcast();
  renderWindows();
  renderCommandLists();
  bindGlobalEvents();
  void refreshHostMetrics();
  setInterval(updateTray, 10000);
  setInterval(() => void refreshHostMetrics(), 15000);
})();
