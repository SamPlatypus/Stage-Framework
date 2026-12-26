import { useState } from 'react';
import { Bot, Compass, Cpu, Radio } from 'lucide-react';
import type { AccentTone } from '../lib/types';

interface AgentAvatarProps {
  src: string;
  name: string;
  silhouette: 'portrait' | 'automaton' | 'engineer' | 'scout';
  accentTone: AccentTone;
  speaking?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

const ACCENT_RING: Record<AccentTone, string> = {
  slate: 'ring-slate-500/40',
  cobalt: 'ring-blue-600/50',
  sage: 'ring-emerald-700/45',
  amber: 'ring-amber-600/50',
  rose: 'ring-rose-600/45',
  teal: 'ring-teal-600/45',
};

const SIZE_MAP = {
  sm: 'h-9 w-9',
  md: 'h-12 w-12',
  lg: 'h-16 w-16',
};

export function AgentAvatar({
  src,
  name,
  silhouette,
  accentTone,
  speaking = false,
  size = 'md',
}: AgentAvatarProps) {
  const [failed, setFailed] = useState(false);

  const FallbackIcon =
    silhouette === 'portrait'
      ? Compass
      : silhouette === 'engineer'
        ? Cpu
        : silhouette === 'scout'
          ? Radio
          : Bot;

  return (
    <div className={`relative shrink-0 ${SIZE_MAP[size]}`}>
      {speaking && (
        <span
          aria-hidden="true"
          className={`animate-speaking-ring pointer-events-none absolute -inset-1 rounded-xl ring-2 ${ACCENT_RING[accentTone]}`}
        />
      )}
      <div className="relative h-full w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800">
        {!failed && src ? (
          <img
            src={src}
            alt={`${name} character avatar`}
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="h-full w-full object-cover object-top"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 text-slate-600 dark:from-slate-800 dark:to-slate-900 dark:text-slate-300">
            <FallbackIcon className="h-5 w-5" aria-hidden="true" />
          </div>
        )}
      </div>
    </div>
  );
}
