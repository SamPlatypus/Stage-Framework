// FriendBot OS — Standalone Unified Web Audio Stage Mixer (zero dependencies)
// Graph: MediaElementSource -> GainNode (distance + ducking) -> StereoPannerNode -> AnalyserNode -> Destination
(function () {
  const MAX_PAN = 0.85;
  const MIN_GAIN = 0.58;
  const DUCK_GAIN = 0.28;

  let ctx = null;
  let spatialEnabled = true;
  let duckingEnabled = true;
  const channels = new Map();

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function ensureContext() {
    if (!ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      try {
        ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function computeSpatialMix(bounds, viewport) {
    const safeW = Math.max(1, viewport.width || 1280);
    const safeH = Math.max(1, viewport.height || 720);
    const centerX = bounds.x + bounds.w / 2;
    const normalizedX = clamp((centerX / safeW) * 2 - 1, -1, 1);
    const pan = Number((normalizedX * MAX_PAN).toFixed(3));
    const areaRatio = clamp((bounds.w * bounds.h) / (safeW * safeH), 0.04, 0.65);
    const closeness = clamp((areaRatio - 0.04) / 0.41, 0, 1);
    const gain = Number((MIN_GAIN + closeness * (1 - MIN_GAIN)).toFixed(3));
    return { pan, gain, distanceFactor: Number((1 - closeness).toFixed(3)) };
  }

  function formatPanLabel(pan) {
    const pct = Math.round(Math.abs(clamp(pan, -1, 1)) * 100);
    if (pct < 8) return 'C';
    return pan < 0 ? `L ${pct}` : `R ${pct}`;
  }

  function recomputeDucking() {
    const directorSpeaking =
      duckingEnabled &&
      Array.from(channels.values()).some((ch) => ch.role === 'director');
    const now = ctx ? ctx.currentTime : 0;
    channels.forEach((ch) => {
      ch.duckMultiplier = directorSpeaking && ch.role !== 'director' ? DUCK_GAIN : 1;
      const targetGain = (spatialEnabled ? ch.baseGain : 1) * ch.duckMultiplier;
      if (ctx) {
        ch.gainNode.gain.setTargetAtTime(targetGain, now, 0.06);
      } else {
        ch.gainNode.gain.value = targetGain;
      }
    });
  }

  function setSpatialEnabled(next) {
    spatialEnabled = Boolean(next);
    const now = ctx ? ctx.currentTime : 0;
    channels.forEach((ch) => {
      const targetPan = spatialEnabled ? ch.pan : 0;
      const targetGain = (spatialEnabled ? ch.baseGain : 1) * ch.duckMultiplier;
      if (ctx) {
        ch.pannerNode.pan.setTargetAtTime(targetPan, now, 0.045);
        ch.gainNode.gain.setTargetAtTime(targetGain, now, 0.045);
      } else {
        ch.pannerNode.pan.value = targetPan;
        ch.gainNode.gain.value = targetGain;
      }
    });
  }

  function setDuckingEnabled(next) {
    duckingEnabled = Boolean(next);
    recomputeDucking();
  }

  function attachChannel({ agentKey, role, audio, objectUrl, pan = 0, gain = 1 }) {
    const audioCtx = ensureContext();
    if (!audioCtx) return false;
    stopChannel(agentKey);
    try {
      const source = audioCtx.createMediaElementSource(audio);
      const gainNode = audioCtx.createGain();
      const pannerNode = audioCtx.createStereoPanner();
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.65;

      const safePan = clamp(pan, -MAX_PAN, MAX_PAN);
      const safeGain = clamp(gain, 0.25, 1);
      pannerNode.pan.value = spatialEnabled ? safePan : 0;
      gainNode.gain.value = spatialEnabled ? safeGain : 1;

      source.connect(gainNode);
      gainNode.connect(pannerNode);
      pannerNode.connect(analyser);
      analyser.connect(audioCtx.destination);

      channels.set(agentKey, {
        agentKey,
        role: role === 'director' ? 'director' : 'friendbot',
        audio,
        objectUrl,
        source,
        gainNode,
        pannerNode,
        analyser,
        timeData: new Uint8Array(analyser.fftSize),
        pan: safePan,
        baseGain: safeGain,
        duckMultiplier: 1,
      });
      recomputeDucking();
      return true;
    } catch {
      return false;
    }
  }

  function updateSpatial(agentKey, pan, gain) {
    const ch = channels.get(agentKey);
    if (!ch) return;
    ch.pan = clamp(pan, -MAX_PAN, MAX_PAN);
    ch.baseGain = clamp(gain, 0.25, 1);
    const targetPan = spatialEnabled ? ch.pan : 0;
    const targetGain = (spatialEnabled ? ch.baseGain : 1) * ch.duckMultiplier;
    if (ctx) {
      const now = ctx.currentTime;
      ch.pannerNode.pan.setTargetAtTime(targetPan, now, 0.04);
      ch.gainNode.gain.setTargetAtTime(targetGain, now, 0.04);
    }
  }

  function getAmplitude(agentKey) {
    const ch = channels.get(agentKey);
    if (!ch) return 0;
    ch.analyser.getByteTimeDomainData(ch.timeData);
    let sumSq = 0;
    for (let i = 0; i < ch.timeData.length; i += 1) {
      const centered = (ch.timeData[i] - 128) / 128;
      sumSq += centered * centered;
    }
    return Number(clamp(Math.sqrt(sumSq / ch.timeData.length) * 3.1, 0, 1).toFixed(3));
  }

  function stopChannel(agentKey) {
    const ch = channels.get(agentKey);
    if (!ch) return;
    channels.delete(agentKey);
    try { ch.audio.pause(); } catch {}
    try {
      ch.source.disconnect();
      ch.gainNode.disconnect();
      ch.pannerNode.disconnect();
      ch.analyser.disconnect();
    } catch {}
    if (ch.objectUrl) URL.revokeObjectURL(ch.objectUrl);
    recomputeDucking();
  }

  window.FriendBotAudioMixer = {
    computeSpatialMix,
    formatPanLabel,
    setSpatialEnabled,
    setDuckingEnabled,
    attachChannel,
    updateSpatial,
    getAmplitude,
    stopChannel,
    isSpatialEnabled: () => spatialEnabled,
    isDuckingEnabled: () => duckingEnabled,
  };
})();
