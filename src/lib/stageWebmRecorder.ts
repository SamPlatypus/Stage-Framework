import {
  computeIdleRigTransform,
  getWindowPhaseOffsetMs,
  hexToRgba,
} from './stageIdleAnim';

export type WebmCaptureMode = 'canvas' | 'tab';

export interface CanvasStageTileSnapshot {
  windowId: string;
  name: string;
  roleLabel: string;
  avatarUrl: string;
  accentHex: string;
  bgHex: string;
  x: number;
  y: number;
  w: number;
  h: number;
  speaking: boolean;
  camera: 'normal' | 'spotlight' | 'dimmed';
  mouthOpen: number; // 0..1
  idleAnimation?: string;
  earStyle?: string;
  tailStyle?: string;
  habitatLabel?: string;
}

export interface CanvasStageFrame {
  stageBg: string;
  stageCustomBg?: string;
  viewportW: number;
  viewportH: number;
  tiles: CanvasStageTileSnapshot[];
  caption: { speaker: string; text: string; accentHex: string } | null;
}

export interface WebmRecorderHandle {
  mode: WebmCaptureMode;
  mimeType: string;
  stop: () => Promise<{ blob: Blob; mimeType: string; durationMs: number; mode: WebmCaptureMode }>;
  cancel: () => void;
}

export function pickSupportedWebmMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function paintBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  preset: string,
  customImg: HTMLImageElement | null,
): void {
  if (preset === 'custom' && customImg) {
    // Cover-fit custom background image with subtle studio scrim
    const ir = customImg.naturalWidth / Math.max(1, customImg.naturalHeight);
    const cr = w / Math.max(1, h);
    let dw = w;
    let dh = h;
    let dx = 0;
    let dy = 0;
    if (ir > cr) {
      dw = h * ir;
      dx = (w - dw) / 2;
    } else {
      dh = w / ir;
      dy = (h - dh) / 2;
    }
    ctx.drawImage(customImg, dx, dy, dw, dh);
    const scrim = ctx.createLinearGradient(0, 0, 0, h);
    scrim.addColorStop(0, 'rgba(5, 7, 13, 0.42)');
    scrim.addColorStop(1, 'rgba(5, 7, 13, 0.65)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, w, h);
    return;
  }
  if (preset === 'pure-black') {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    return;
  }
  if (preset === 'neon-void') {
    ctx.fillStyle = '#05070d';
    ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(w * 0.5, 0, 20, w * 0.5, 0, w * 0.6);
    glow.addColorStop(0, 'rgba(56, 189, 248, 0.22)');
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    return;
  }
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#11161f');
  grad.addColorStop(1, '#090c11');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  const topSpot = ctx.createRadialGradient(w * 0.5, -20, 20, w * 0.5, -20, w * 0.55);
  topSpot.addColorStop(0, 'rgba(226, 232, 240, 0.2)');
  topSpot.addColorStop(1, 'transparent');
  ctx.fillStyle = topSpot;
  ctx.fillRect(0, 0, w, h);
}

export function startStageWebmRecording(params: {
  mode: WebmCaptureMode;
  getFrame: () => CanvasStageFrame;
  getAudioStream: () => MediaStream | null;
  onUnexpectedStop?: () => void;
}): Promise<WebmRecorderHandle> {
  if (typeof MediaRecorder === 'undefined') {
    return Promise.reject(new Error('MediaRecorder is not supported in this browser.'));
  }

  const mimeType = pickSupportedWebmMime();
  if (!mimeType) {
    return Promise.reject(new Error('WebM video recording is not supported in this browser.'));
  }

  if (params.mode === 'tab') {
    return startTabCapture(mimeType, params.onUnexpectedStop);
  }
  return Promise.resolve(startCanvasCapture(mimeType, params.getFrame, params.getAudioStream));
}

async function startTabCapture(
  mimeType: string,
  onUnexpectedStop?: () => void,
): Promise<WebmRecorderHandle> {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
    throw new Error('Tab capture is unavailable in this browser context. Use Canvas mode instead.');
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 30 },
      audio: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    throw new Error(
      msg && /denied|cancel|permission|disallowed/i.test(msg)
        ? 'Tab capture was cancelled or blocked here. Switch to Canvas mode to record Main Stage directly.'
        : 'Could not start Tab Capture. Try Canvas mode instead.',
    );
  }

  const chunks: BlobPart[] = [];
  const startedAt = Date.now();
  const recorder = new MediaRecorder(stream, { mimeType });
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  let stoppedByCaller = false;
  const cleanup = () => {
    stream.getTracks().forEach((t) => t.stop());
  };

  stream.getVideoTracks().forEach((track) => {
    track.onended = () => {
      if (!stoppedByCaller && recorder.state !== 'inactive') {
        recorder.stop();
        onUnexpectedStop?.();
      }
      cleanup();
    };
  });

  recorder.start(250);

  return {
    mode: 'tab',
    mimeType,
    stop: () =>
      new Promise((resolve) => {
        stoppedByCaller = true;
        if (recorder.state === 'inactive') {
          cleanup();
          resolve({
            blob: new Blob(chunks, { type: mimeType }),
            mimeType,
            durationMs: Math.max(0, Date.now() - startedAt),
            mode: 'tab',
          });
          return;
        }
        recorder.onstop = () => {
          cleanup();
          resolve({
            blob: new Blob(chunks, { type: mimeType }),
            mimeType,
            durationMs: Math.max(0, Date.now() - startedAt),
            mode: 'tab',
          });
        };
        recorder.stop();
      }),
    cancel: () => {
      stoppedByCaller = true;
      if (recorder.state !== 'inactive') recorder.stop();
      cleanup();
    },
  };
}

function startCanvasCapture(
  mimeType: string,
  getFrame: () => CanvasStageFrame,
  getAudioStream: () => MediaStream | null,
): WebmRecorderHandle {
  const width = 1280;
  const height = 720;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas compositor for WebM recording.');
  }

  const imageCache = new Map<string, HTMLImageElement>();
  const svgCache = new Map<string, { img: HTMLImageElement; updatedAt: number; url: string; pending: boolean }>();
  const serializer = typeof XMLSerializer !== 'undefined' ? new XMLSerializer() : null;

  const getImage = (url: string): HTMLImageElement | null => {
    if (!url) return null;
    const existing = imageCache.get(url);
    if (existing) return existing.complete && existing.naturalWidth > 0 ? existing : null;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    imageCache.set(url, img);
    return null;
  };

  const getLiveSvgImage = (key: string, svgEl: SVGSVGElement | null, nowMs: number): HTMLImageElement | null => {
    if (!svgEl || !serializer) return null;
    const entry = svgCache.get(key);
    if (!entry || (!entry.pending && nowMs - entry.updatedAt >= 120)) {
      const cloned = svgEl.cloneNode(true) as SVGSVGElement;
      cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      if (!cloned.getAttribute('width')) cloned.setAttribute('width', '400');
      if (!cloned.getAttribute('height')) cloned.setAttribute('height', '400');
      const markup = serializer.serializeToString(cloned);
      const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const nextImg = new Image();
      const prevUrl = entry?.url ?? '';
      const nextEntry = {
        img: entry?.img ?? nextImg,
        updatedAt: nowMs,
        url: blobUrl,
        pending: true,
      };
      nextImg.onload = () => {
        if (prevUrl) URL.revokeObjectURL(prevUrl);
        svgCache.set(key, { img: nextImg, updatedAt: performance.now(), url: blobUrl, pending: false });
      };
      nextImg.onerror = () => {
        URL.revokeObjectURL(blobUrl);
        svgCache.set(key, { img: nextEntry.img, updatedAt: performance.now(), url: prevUrl, pending: false });
      };
      nextImg.src = blobUrl;
      svgCache.set(key, nextEntry);
    }
    const latest = svgCache.get(key);
    return latest && latest.img.complete && latest.img.naturalWidth > 0 ? latest.img : null;
  };

  let running = true;
  const renderLoop = () => {
    if (!running) return;
    const nowMs = performance.now();
    const frame = getFrame();
    const captionH = frame.caption ? 48 : 0;
    const stageH = height - captionH;
    const customBgImg =
      frame.stageBg === 'custom' && frame.stageCustomBg ? getImage(frame.stageCustomBg) : null;
    paintBackground(ctx, width, height, frame.stageBg, customBgImg);

    const sx = width / Math.max(1, frame.viewportW);
    const sy = stageH / Math.max(1, frame.viewportH);

    // Draw dimmed/normal tiles first, spotlight last so it sits cleanly on top
    const ordered = [...frame.tiles].sort((a, b) => {
      const rank = (t: CanvasStageTileSnapshot) => (t.camera === 'spotlight' ? 2 : t.camera === 'dimmed' ? 0 : 1);
      return rank(a) - rank(b);
    });

    for (const tile of ordered) {
      const tx = tile.x * sx;
      const ty = tile.y * sy;
      const tw = Math.max(80, tile.w * sx);
      const th = Math.max(70, tile.h * sy);
      const accent = tile.accentHex || '#60a5fa';

      ctx.save();
      ctx.globalAlpha = tile.camera === 'dimmed' ? 0.44 : 1;

      // Tile backdrop with radial habitat gradient
      drawRoundedRect(ctx, tx, ty, tw, th, 14);
      ctx.save();
      ctx.clip();
      ctx.fillStyle = tile.bgHex || '#0f172a';
      ctx.fillRect(tx, ty, tw, th);
      const habGrad = ctx.createRadialGradient(
        tx + tw * 0.5,
        ty + th * 0.25,
        6,
        tx + tw * 0.5,
        ty + th * 0.25,
        Math.max(tw, th) * 0.72,
      );
      habGrad.addColorStop(0, hexToRgba(accent, 0.26));
      habGrad.addColorStop(0.6, hexToRgba(accent, 0.06));
      habGrad.addColorStop(1, 'rgba(9, 12, 18, 0.45)');
      ctx.fillStyle = habGrad;
      ctx.fillRect(tx, ty, tw, th);
      ctx.restore();

      drawRoundedRect(ctx, tx, ty, tw, th, 14);
      ctx.lineWidth = tile.camera === 'spotlight' || tile.speaking ? 3 : 1.5;
      ctx.strokeStyle = accent;
      ctx.stroke();

      const liveTileEl =
        typeof document !== 'undefined'
          ? (document.querySelector(`[data-window-id="${tile.windowId}"][data-render-mode="live-rig"]`) as HTMLElement | null)
          : null;
      const liveHabitatSvg = liveTileEl?.querySelector('[data-habitat-dna] svg') as SVGSVGElement | null;
      const liveAvatarSvg = liveTileEl?.querySelector('[data-testid="rigforge-live-stage"] svg[role="img"]') as SVGSVGElement | null;

      if (liveTileEl && liveAvatarSvg) {
        ctx.save();
        drawRoundedRect(ctx, tx, ty, tw, th, 14);
        ctx.clip();
        const habImg = getLiveSvgImage(`${tile.windowId}:hab`, liveHabitatSvg, nowMs);
        if (habImg) {
          ctx.drawImage(habImg, tx, ty, tw, th);
        }
        const avImg = getLiveSvgImage(`${tile.windowId}:av`, liveAvatarSvg, nowMs);
        if (avImg) {
          const avSize = Math.min(tw * 0.92, th * 0.84);
          ctx.drawImage(avImg, tx + (tw - avSize) / 2, ty + th - avSize - 26, avSize, avSize);
        }
        ctx.restore();

        drawRoundedRect(ctx, tx, ty, tw, th, 14);
        ctx.lineWidth = tile.camera === 'spotlight' || tile.speaking ? 3 : 1.5;
        ctx.strokeStyle = accent;
        ctx.stroke();

        if (tile.habitatLabel) {
          ctx.fillStyle = 'rgba(226, 232, 240, 0.86)';
          ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
          ctx.fillText(tile.habitatLabel.slice(0, 26), tx + 14, ty + 18);
        }

        // Bottom name bar overlay matching live rig tile
        const footerH = 40;
        ctx.save();
        drawRoundedRect(ctx, tx, ty + th - footerH, tw, footerH, 14);
        ctx.clip();
        ctx.fillStyle = 'rgba(9, 12, 18, 0.72)';
        ctx.fillRect(tx, ty + th - footerH, tw, footerH);
        ctx.restore();

        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 13px system-ui, sans-serif';
        ctx.fillText(tile.name.slice(0, 24), tx + 14, ty + th - 15);
        ctx.restore();
        continue;
      }

      // Subtle habitat label in top-left matching live tile header
      if (tile.habitatLabel) {
        ctx.fillStyle = 'rgba(203, 213, 225, 0.78)';
        ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
        ctx.fillText(tile.habitatLabel.slice(0, 26), tx + 14, ty + 18);
      }

      // Apply live idle rig transform synced with CSS keyframes
      const rig = computeIdleRigTransform({
        idleAnimation: tile.idleAnimation,
        earStyle: tile.earStyle,
        tailStyle: tile.tailStyle,
        timeMs: nowMs,
        phaseOffsetMs: getWindowPhaseOffsetMs(tile.windowId),
      });

      const ringSize = Math.min(tw * 0.46, th * 0.48, 170);
      const cx = tx + tw / 2;
      const cy = ty + th * 0.45;

      ctx.save();
      ctx.translate(cx, cy + rig.bodyTranslateY);
      ctx.rotate((rig.bodyRotateDeg * Math.PI) / 180);
      ctx.scale(rig.bodyScale, rig.bodyScale);

      // Optional tail/cable skeleton accessory
      if (tile.tailStyle && tile.tailStyle !== 'none') {
        ctx.save();
        ctx.translate(ringSize * 0.42 + rig.tailTranslateX, ringSize * 0.14);
        ctx.rotate((rig.tailRotateDeg * Math.PI) / 180);
        if (tile.tailStyle === 'cable') {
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
          ctx.fillStyle = hexToRgba(accent, 0.52);
          ctx.fill();
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.restore();
      }

      // Optional antenna / bot-fin ears (centered above ring, pivoting from bottom center)
      if (tile.earStyle && tile.earStyle !== 'none') {
        ctx.save();
        ctx.translate(0, -ringSize / 2 + 2);
        ctx.rotate((rig.earRotateDeg * Math.PI) / 180);
        if (tile.earStyle === 'antenna') {
          ctx.fillStyle = accent;
          ctx.fillRect(-18, -16, 2.5, 16);
          ctx.fillRect(15.5, -20, 2.5, 20);
        } else {
          ctx.fillStyle = hexToRgba(accent, 0.24);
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

      // Portrait circle
      const img = getImage(tile.avatarUrl);
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, ringSize / 2, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      if (img) {
        ctx.drawImage(img, -ringSize / 2, -ringSize / 2, ringSize, ringSize);
      }
      ctx.restore();

      ctx.beginPath();
      ctx.arc(0, 0, ringSize / 2, 0, Math.PI * 2);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = accent;
      ctx.stroke();

      // Viseme mouth pill
      const pillW = Math.max(36, Math.min(58, ringSize * 0.42));
      const pillH = 20;
      drawRoundedRect(ctx, -pillW / 2, ringSize / 2 - 10, pillW, pillH, 10);
      ctx.fillStyle = 'rgba(2, 6, 23, 0.9)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(
        0,
        ringSize / 2,
        pillW * 0.22,
        Math.max(1.5, 6.5 * Math.min(1, Math.max(0.08, tile.mouthOpen))),
        0,
        0,
        Math.PI * 2,
      );
      ctx.fillStyle = tile.speaking ? accent : '#64748b';
      ctx.fill();

      ctx.restore();

      // Name label
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 16px system-ui, -apple-system, sans-serif';
      ctx.fillText(tile.name, tx + 16, ty + th - 26);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px system-ui, -apple-system, sans-serif';
      ctx.fillText(tile.roleLabel, tx + 16, ty + th - 10);

      ctx.restore();
    }

    if (frame.caption) {
      ctx.fillStyle = 'rgba(2, 6, 23, 0.95)';
      ctx.fillRect(0, stageH, width, captionH);
      ctx.fillStyle = 'rgba(51, 65, 85, 0.8)';
      ctx.fillRect(0, stageH, width, 1);
      ctx.font = '700 14px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = frame.caption.accentHex || '#60a5fa';
      const prefix = `${frame.caption.speaker}: `;
      ctx.fillText(prefix, 20, stageH + 30);
      const pw = ctx.measureText(prefix).width;
      ctx.font = '400 14px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(frame.caption.text.slice(0, 120), 20 + pw, stageH + 30);
    }

    requestAnimationFrame(renderLoop);
  };
  requestAnimationFrame(renderLoop);

  const canvasStream = canvas.captureStream(30);
  const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
  const audioStream = getAudioStream();
  if (audioStream) {
    audioStream.getAudioTracks().forEach((t) => combinedTracks.push(t));
  }
  const combined = new MediaStream(combinedTracks);

  const chunks: BlobPart[] = [];
  const startedAt = Date.now();
  const recorder = new MediaRecorder(combined, { mimeType });
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };
  recorder.start(250);

  const cleanup = () => {
    running = false;
    canvasStream.getTracks().forEach((t) => t.stop());
  };

  return {
    mode: 'canvas',
    mimeType,
    stop: () =>
      new Promise((resolve) => {
        if (recorder.state === 'inactive') {
          cleanup();
          resolve({
            blob: new Blob(chunks, { type: mimeType }),
            mimeType,
            durationMs: Math.max(0, Date.now() - startedAt),
            mode: 'canvas',
          });
          return;
        }
        recorder.onstop = () => {
          cleanup();
          resolve({
            blob: new Blob(chunks, { type: mimeType }),
            mimeType,
            durationMs: Math.max(0, Date.now() - startedAt),
            mode: 'canvas',
          });
        };
        recorder.stop();
      }),
    cancel: () => {
      if (recorder.state !== 'inactive') recorder.stop();
      cleanup();
    },
  };
}
