import {
  computeByteRmsAmplitude,
  computeDuckingMultipliers,
  DEFAULT_DUCK_GAIN,
} from './spatialAudio';

import type { StageRoomId } from './types';

export interface MixerChannelInfo {
  agentKey: string;
  role: 'director' | 'friendbot';
  roomId: StageRoomId;
  pan: number;
  baseGain: number;
  duckMultiplier: number;
  ducked: boolean;
  amplitude: number;
}

interface InternalChannel {
  agentKey: string;
  role: 'director' | 'friendbot';
  roomId: StageRoomId;
  audio: HTMLAudioElement;
  objectUrl: string;
  source: MediaElementAudioSourceNode;
  gainNode: GainNode;
  pannerNode: StereoPannerNode;
  analyser: AnalyserNode;
  timeData: Uint8Array<ArrayBuffer>;
  pan: number;
  baseGain: number;
  duckMultiplier: number;
}

function createAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Ctor = w.AudioContext || w.webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

/**
 * Shared Stage Web Audio graph:
 *   MediaElementSource -> GainNode (distance + ducking) -> StereoPannerNode -> AnalyserNode -> Destination
 */
class StageAudioMixer {
  private ctx: AudioContext | null = null;
  private stageBus: GainNode | null = null;
  private privateBus: GainNode | null = null;
  private stageRecordDest: MediaStreamAudioDestinationNode | null = null;
  private roomMuted: Record<StageRoomId, boolean> = { stage: false, private: false };
  private channels = new Map<string, InternalChannel>();
  private duckingEnabled = true;
  private spatialEnabled = true;
  private duckGain = DEFAULT_DUCK_GAIN;

  private ensureContext(): AudioContext | null {
    if (!this.ctx) {
      this.ctx = createAudioContext();
      if (this.ctx) {
        this.stageBus = this.ctx.createGain();
        this.privateBus = this.ctx.createGain();
        this.stageBus.gain.value = this.roomMuted.stage ? 0 : 1;
        this.privateBus.gain.value = this.roomMuted.private ? 0 : 1;
        this.stageBus.connect(this.ctx.destination);
        this.privateBus.connect(this.ctx.destination);
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {
        // Ignore autoplay resume blocks outside direct gesture
      });
    }
    return this.ctx;
  }

  public setRoomMuted(roomId: StageRoomId, muted: boolean): void {
    this.roomMuted[roomId] = muted;
    const bus = roomId === 'private' ? this.privateBus : this.stageBus;
    if (bus && this.ctx) {
      bus.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.03);
    } else if (bus) {
      bus.gain.value = muted ? 0 : 1;
    }
  }

  public isRoomMuted(roomId: StageRoomId): boolean {
    return this.roomMuted[roomId];
  }

  public getStageRecordStream(): MediaStream | null {
    const ctx = this.ensureContext();
    if (!ctx || !this.stageBus) return null;
    if (!this.stageRecordDest) {
      try {
        this.stageRecordDest = ctx.createMediaStreamDestination();
        this.stageBus.connect(this.stageRecordDest);
      } catch {
        return null;
      }
    }
    return this.stageRecordDest.stream;
  }

  public isSupported(): boolean {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    return Boolean(w.AudioContext || w.webkitAudioContext);
  }

  public setSpatialEnabled(enabled: boolean): void {
    this.spatialEnabled = enabled;
    const now = this.ctx?.currentTime ?? 0;
    this.channels.forEach((ch) => {
      const targetPan = enabled ? ch.pan : 0;
      const targetGain = (enabled ? ch.baseGain : 1) * ch.duckMultiplier;
      if (this.ctx) {
        ch.pannerNode.pan.setTargetAtTime(targetPan, now, 0.045);
        ch.gainNode.gain.setTargetAtTime(targetGain, now, 0.045);
      } else {
        ch.pannerNode.pan.value = targetPan;
        ch.gainNode.gain.value = targetGain;
      }
    });
  }

  public setDuckingEnabled(enabled: boolean): void {
    this.duckingEnabled = enabled;
    this.recomputeDucking();
  }

  public attachChannel(params: {
    agentKey: string;
    role: 'director' | 'friendbot';
    roomId?: StageRoomId;
    audio: HTMLAudioElement;
    objectUrl: string;
    pan?: number;
    gain?: number;
  }): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;

    this.stopChannel(params.agentKey);
    const roomId: StageRoomId = params.roomId === 'private' ? 'private' : 'stage';

    try {
      const source = ctx.createMediaElementSource(params.audio);
      const gainNode = ctx.createGain();
      const pannerNode = ctx.createStereoPanner();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.65;

      const pan = Math.min(0.85, Math.max(-0.85, params.pan ?? 0));
      const baseGain = Math.min(1, Math.max(0.25, params.gain ?? 1));

      pannerNode.pan.value = this.spatialEnabled ? pan : 0;
      gainNode.gain.value = this.spatialEnabled ? baseGain : 1;

      source.connect(gainNode);
      gainNode.connect(pannerNode);
      pannerNode.connect(analyser);
      const targetBus = roomId === 'private' ? this.privateBus : this.stageBus;
      analyser.connect(targetBus ?? ctx.destination);

      const channel: InternalChannel = {
        agentKey: params.agentKey,
        role: params.role,
        roomId,
        audio: params.audio,
        objectUrl: params.objectUrl,
        source,
        gainNode,
        pannerNode,
        analyser,
        timeData: new Uint8Array(new ArrayBuffer(analyser.fftSize)),
        pan,
        baseGain,
        duckMultiplier: 1,
      };

      this.channels.set(params.agentKey, channel);
      this.recomputeDucking();
      return true;
    } catch {
      return false;
    }
  }

  public updateSpatial(agentKey: string, pan: number, gain: number): void {
    const ch = this.channels.get(agentKey);
    if (!ch) return;
    ch.pan = Math.min(0.85, Math.max(-0.85, pan));
    ch.baseGain = Math.min(1, Math.max(0.25, gain));

    const targetPan = this.spatialEnabled ? ch.pan : 0;
    const targetGain = (this.spatialEnabled ? ch.baseGain : 1) * ch.duckMultiplier;

    if (this.ctx) {
      const now = this.ctx.currentTime;
      ch.pannerNode.pan.setTargetAtTime(targetPan, now, 0.04);
      ch.gainNode.gain.setTargetAtTime(targetGain, now, 0.04);
    }
  }

  public getAmplitude(agentKey: string): number {
    const ch = this.channels.get(agentKey);
    if (!ch) return 0;
    ch.analyser.getByteTimeDomainData(ch.timeData);
    return computeByteRmsAmplitude(ch.timeData);
  }

  public isDucked(agentKey: string): boolean {
    const ch = this.channels.get(agentKey);
    if (!ch) return false;
    return ch.duckMultiplier < 0.99;
  }

  public getSnapshot(): MixerChannelInfo[] {
    const list: MixerChannelInfo[] = [];
    this.channels.forEach((ch) => {
      list.push({
        agentKey: ch.agentKey,
        role: ch.role,
        roomId: ch.roomId,
        pan: ch.pan,
        baseGain: ch.baseGain,
        duckMultiplier: ch.duckMultiplier,
        ducked: ch.duckMultiplier < 0.99,
        amplitude: this.getAmplitude(ch.agentKey),
      });
    });
    return list;
  }

  public stopChannel(agentKey: string): void {
    const ch = this.channels.get(agentKey);
    if (!ch) return;
    this.channels.delete(agentKey);
    try {
      ch.audio.pause();
    } catch {
      // ignore
    }
    try {
      ch.source.disconnect();
      ch.gainNode.disconnect();
      ch.pannerNode.disconnect();
      ch.analyser.disconnect();
    } catch {
      // ignore
    }
    URL.revokeObjectURL(ch.objectUrl);
    this.recomputeDucking();
  }

  public stopAll(): void {
    const keys = Array.from(this.channels.keys());
    for (const key of keys) {
      this.stopChannel(key);
    }
  }

  private recomputeDucking(): void {
    const descriptors = Array.from(this.channels.values()).map((ch) => ({
      agentKey: ch.agentKey,
      role: ch.role,
      roomId: ch.roomId,
    }));
    const multipliers = computeDuckingMultipliers(descriptors, {
      enabled: this.duckingEnabled,
      duckGain: this.duckGain,
    });
    const now = this.ctx?.currentTime ?? 0;

    this.channels.forEach((ch) => {
      const nextMult = multipliers[ch.agentKey] ?? 1;
      ch.duckMultiplier = nextMult;
      const targetGain = (this.spatialEnabled ? ch.baseGain : 1) * nextMult;
      if (this.ctx) {
        ch.gainNode.gain.setTargetAtTime(targetGain, now, 0.06);
      } else {
        ch.gainNode.gain.value = targetGain;
      }
    });
  }
}

export const stageAudioMixer = new StageAudioMixer();
