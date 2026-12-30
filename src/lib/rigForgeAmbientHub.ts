import { AmbientAudioEngine } from '../vendor/rigforge/engine/ambientAudioEngine';
import type { EnvironmentLayer } from '../vendor/rigforge/engine/types';
import type { StageRoomId } from './types';

interface AmbientSlot {
  windowId: string;
  roomId: StageRoomId;
  environment: EnvironmentLayer;
  tileMuted: boolean;
  speaking: boolean;
  paused: boolean;
  engine: AmbientAudioEngine;
}

/**
 * Coordinates Rig Forge procedural habitat soundscapes across multiple live Stage tiles.
 * Scales volume softly by active count so simultaneous habitats blend cleanly instead of clipping,
 * and respects global enable state, room bus mute, per-tile mute, and pause state.
 */
class RigForgeAmbientHub {
  private slots = new Map<string, AmbientSlot>();
  private enabled = false;
  private roomMuted: Record<StageRoomId, boolean> = { stage: false, private: false };
  private masterVolume = 32;
  private listeners = new Set<() => void>();

  public isEnabled(): boolean {
    return this.enabled;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    this.listeners.forEach((fn) => fn());
  }

  public setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.reconcile();
    this.emit();
  }

  public setRoomMuted(roomId: StageRoomId, muted: boolean): void {
    if (this.roomMuted[roomId] === muted) return;
    this.roomMuted[roomId] = muted;
    this.reconcile();
  }

  public setMasterVolume(percent: number): void {
    this.masterVolume = Math.max(0, Math.min(100, Math.round(percent)));
    this.reconcile();
  }

  public registerSlot(params: {
    windowId: string;
    roomId: StageRoomId;
    environment: EnvironmentLayer;
    tileMuted: boolean;
    speaking: boolean;
    paused: boolean;
  }): void {
    const existing = this.slots.get(params.windowId);
    if (existing) {
      const envChanged =
        existing.environment.habitat?.type !== params.environment.habitat?.type ||
        existing.environment.habitat?.description !== params.environment.habitat?.description ||
        existing.environment.ambience?.base_layer !== params.environment.ambience?.base_layer;
      existing.roomId = params.roomId;
      existing.tileMuted = params.tileMuted;
      existing.speaking = params.speaking;
      existing.paused = params.paused;
      if (envChanged) {
        existing.environment = params.environment;
        existing.engine.setEnvironment(params.environment);
      }
    } else {
      this.slots.set(params.windowId, {
        ...params,
        engine: new AmbientAudioEngine(),
      });
    }
    this.reconcile();
  }

  public unregisterSlot(windowId: string): void {
    const slot = this.slots.get(windowId);
    if (!slot) return;
    this.slots.delete(windowId);
    try {
      slot.engine.dispose();
    } catch {
      // ignore teardown errors in restricted audio contexts
    }
    this.reconcile();
  }

  public triggerTap(windowId: string): void {
    if (!this.enabled) return;
    const slot = this.slots.get(windowId);
    if (!slot || slot.tileMuted || slot.paused || this.roomMuted[slot.roomId]) return;
    try {
      slot.engine.triggerPresenceTap();
    } catch {
      // ignore Web Audio blocks
    }
  }

  public getActiveCount(): number {
    if (!this.enabled) return 0;
    let count = 0;
    this.slots.forEach((slot) => {
      if (!slot.tileMuted && !slot.paused && !this.roomMuted[slot.roomId]) count += 1;
    });
    return count;
  }

  public disposeAll(): void {
    this.slots.forEach((slot) => {
      try {
        slot.engine.dispose();
      } catch {
        // ignore
      }
    });
    this.slots.clear();
  }

  private reconcile(): void {
    const activeSlots: AmbientSlot[] = [];
    this.slots.forEach((slot) => {
      const audible =
        this.enabled && !slot.tileMuted && !slot.paused && !this.roomMuted[slot.roomId];
      if (audible) activeSlots.push(slot);
    });

    const perSlotVolume =
      activeSlots.length > 0
        ? Math.max(6, Math.round(this.masterVolume / Math.sqrt(activeSlots.length)))
        : 0;

    this.slots.forEach((slot) => {
      const audible =
        this.enabled && !slot.tileMuted && !slot.paused && !this.roomMuted[slot.roomId];
      if (audible) {
        try {
          const snap = slot.engine.getSnapshot();
          if (!snap.enabled) {
            slot.engine.start(slot.environment);
          }
          const duckScale = slot.speaking ? 0.45 : 1;
          slot.engine.setMuted(false);
          slot.engine.setVolume(Math.round(perSlotVolume * duckScale));
          slot.engine.setPresenceActive(slot.speaking);
        } catch {
          // ignore Web Audio autoplay errors until user interacts
        }
      } else {
        try {
          slot.engine.setMuted(true);
          slot.engine.setPresenceActive(false);
          if (!this.enabled) {
            slot.engine.stop();
          }
        } catch {
          // ignore
        }
      }
    });
  }
}

export const rigForgeAmbientHub = new RigForgeAmbientHub();
