import type { VoiceProfile } from './types';
import { stageAudioMixer } from './stageAudioMixer';
import { rigForgeAmbientHub } from './rigForgeAmbientHub';
import {
  formatTextForVoiceProfile,
  pickSystemVoice,
} from '../vendor/rigforge/engine/speechEngine';
import type { VoiceProfile as RigForgeVoiceProfile } from '../vendor/rigforge/engine/voiceProfiles';

export interface SpeakResult {
  used: 'kokoro' | 'browser-fallback' | 'none';
  error?: string;
}

export interface SpeakOptions {
  agentKey?: string;
  role?: 'director' | 'friendbot';
  roomId?: 'stage' | 'private';
  allowSimultaneous?: boolean;
  spatial?: { pan: number; gain: number };
  /** Optional Rig Forge species voice profile for cadence/pitch/voice selection in fallback TTS. */
  rigVoice?: RigForgeVoiceProfile;
}

let activeAudio: HTMLAudioElement | null = null;
const activeAgentAudio = new Map<string, HTMLAudioElement>();
const kokoroAvailability = new Map<string, boolean>();

export function resetKokoroAvailabilityCache(endpoint?: string): void {
  if (endpoint) kokoroAvailability.delete(endpoint.trim());
  else kokoroAvailability.clear();
}

export function getKokoroCachedStatus(endpoint: string): boolean | undefined {
  return kokoroAvailability.get(endpoint.trim());
}

export async function probeKokoroAvailability(endpoint: string): Promise<boolean> {
  const clean = endpoint.trim();
  if (!clean) return false;
  try {
    const res = await fetch('/api/audio/kokoro', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: clean,
        input: 'ok',
        voice: 'af_heart',
        speed: 1,
      }),
    });
    kokoroAvailability.set(clean, res.ok);
    return res.ok;
  } catch {
    kokoroAvailability.set(clean, false);
    return false;
  }
}

export function updateAgentSpatialMix(agentKey: string, pan: number, gain: number): void {
  stageAudioMixer.updateSpatial(agentKey, pan, gain);
}

export function setStageSpatialEnabled(enabled: boolean): void {
  stageAudioMixer.setSpatialEnabled(enabled);
}

export function setStageDuckingEnabled(enabled: boolean): void {
  stageAudioMixer.setDuckingEnabled(enabled);
}

export function setRoomAudioMuted(roomId: 'stage' | 'private', muted: boolean): void {
  stageAudioMixer.setRoomMuted(roomId, muted);
  rigForgeAmbientHub.setRoomMuted(roomId, muted);
}

export function getStageAudioRecordStream(): MediaStream | null {
  return stageAudioMixer.getStageRecordStream();
}

export function getAgentAmplitude(agentKey: string): number {
  return stageAudioMixer.getAmplitude(agentKey);
}

export function isAgentMixerDucked(agentKey: string): boolean {
  return stageAudioMixer.isDucked(agentKey);
}

export function stopAgentSpeech(agentKey: string): void {
  stageAudioMixer.stopChannel(agentKey);
  const existing = activeAgentAudio.get(agentKey);
  if (existing) {
    existing.pause();
    activeAgentAudio.delete(agentKey);
  }
}

export function stopAllSpeech(): void {
  stageAudioMixer.stopAll();
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  activeAgentAudio.forEach((audio) => audio.pause());
  activeAgentAudio.clear();
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export async function speakWithVoiceProfile(
  text: string,
  voice: VoiceProfile,
  kokoroEndpointOverride?: string,
  options?: SpeakOptions,
): Promise<SpeakResult> {
  const agentKey = options?.agentKey;
  const allowSimultaneous = Boolean(options?.allowSimultaneous);

  if (allowSimultaneous && agentKey) {
    stopAgentSpeech(agentKey);
  } else {
    stopAllSpeech();
  }

  const endpoint = (kokoroEndpointOverride || voice.kokoroEndpoint || '').trim();

  if (voice.engine === 'kokoro' && endpoint && kokoroAvailability.get(endpoint) !== false) {
    try {
      const res = await fetch('/api/audio/kokoro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: endpoint,
          input: text,
          voice: voice.voiceId,
          speed: voice.speed,
        }),
      });
      if (res.ok) {
        kokoroAvailability.set(endpoint, true);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        const channelKey = agentKey || `single-${Date.now()}`;
        const attachedToMixer = stageAudioMixer.attachChannel({
          agentKey: channelKey,
          role: options?.role ?? 'friendbot',
          roomId: options?.roomId ?? 'stage',
          audio,
          objectUrl: url,
          pan: options?.spatial?.pan ?? 0,
          gain: options?.spatial?.gain ?? 1,
        });

        if (!attachedToMixer) {
          if (allowSimultaneous && agentKey) {
            activeAgentAudio.set(agentKey, audio);
          } else {
            activeAudio = audio;
          }
        }

        await new Promise<void>((resolve, reject) => {
          const cleanup = () => {
            if (attachedToMixer) {
              stageAudioMixer.stopChannel(channelKey);
            } else {
              URL.revokeObjectURL(url);
              if (agentKey && activeAgentAudio.get(agentKey) === audio) {
                activeAgentAudio.delete(agentKey);
              }
              if (activeAudio === audio) activeAudio = null;
            }
          };
          audio.onended = () => {
            cleanup();
            resolve();
          };
          audio.onerror = () => {
            cleanup();
            reject(new Error('Audio playback failed.'));
          };
          void audio.play().catch(reject);
        });
        return { used: 'kokoro' };
      }
      kokoroAvailability.set(endpoint, false);
    } catch {
      kokoroAvailability.set(endpoint, false);
      // Fall through cleanly to local browser Web Speech API
    }
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    return await new Promise<SpeakResult>((resolve) => {
      const rigVoice = options?.rigVoice;
      const shapedText = rigVoice ? formatTextForVoiceProfile(text, rigVoice) : text;
      const utterance = new SpeechSynthesisUtterance(shapedText || text);
      utterance.pitch = Math.min(2, Math.max(0.5, rigVoice?.pitch ?? voice.pitch));
      utterance.rate = Math.min(1.6, Math.max(0.6, rigVoice?.speed ?? voice.speed));
      if (rigVoice) {
        const picked = pickSystemVoice(window.speechSynthesis.getVoices(), rigVoice);
        if (picked) utterance.voice = picked;
      }
      utterance.onend = () => resolve({ used: 'browser-fallback' });
      utterance.onerror = () => resolve({ used: 'none', error: 'Browser speech synthesis unavailable.' });
      window.speechSynthesis.speak(utterance);
    });
  }

  return { used: 'none', error: 'No local TTS engine or Web Speech API available.' };
}

export interface SpeechRecognitionController {
  stop: () => void;
  engine: 'browser-stt' | 'whisper-unavailable';
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  continuous?: boolean;
  maxAlternatives: number;
  onresult: ((ev: {
    resultIndex?: number;
    results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
  }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function startLocalDictation(callbacks: {
  onTranscript: (text: string) => void;
  onInterim?: (text: string) => void;
  onError: (msg: string) => void;
  onEnd: () => void;
  interimResults?: boolean;
  continuous?: boolean;
}): SpeechRecognitionController | null {
  if (typeof window === 'undefined') return null;

  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };

  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) {
    callbacks.onError(
      'Local browser SpeechRecognition is unavailable. Configure a local Whisper.cpp server on port 9000 or type directly.',
    );
    callbacks.onEnd();
    return null;
  }

  const recognition = new Ctor();
  recognition.lang = 'en-US';
  recognition.interimResults = Boolean(callbacks.interimResults || callbacks.onInterim);
  recognition.continuous = Boolean(callbacks.continuous);
  recognition.maxAlternatives = 1;

  let accumulatedFinal = '';

  recognition.onresult = (event) => {
    const startIdx = event.resultIndex ?? 0;
    let interim = '';
    for (let i = startIdx; i < event.results.length; i += 1) {
      const result = event.results[i];
      const text = result?.[0]?.transcript || '';
      if (!text) continue;
      if (result.isFinal || !recognition.interimResults) {
        accumulatedFinal = accumulatedFinal ? `${accumulatedFinal} ${text}`.trim() : text.trim();
        if (!recognition.continuous) {
          callbacks.onTranscript(text.trim());
        }
      } else {
        interim += `${text} `;
      }
    }
    const combined = `${accumulatedFinal} ${interim}`.trim();
    if (callbacks.onInterim && combined) {
      callbacks.onInterim(combined);
    }
  };
  recognition.onerror = (event) => {
    callbacks.onError(`Dictation error: ${event.error}`);
  };
  recognition.onend = () => {
    if (recognition.continuous && accumulatedFinal) {
      callbacks.onTranscript(accumulatedFinal);
    }
    callbacks.onEnd();
  };

  try {
    recognition.start();
    return {
      stop: () => recognition.stop(),
      engine: 'browser-stt',
    };
  } catch (err) {
    callbacks.onError(err instanceof Error ? err.message : 'Could not start microphone dictation.');
    callbacks.onEnd();
    return null;
  }
}
