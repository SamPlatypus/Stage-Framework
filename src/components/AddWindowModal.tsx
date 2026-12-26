import { X, Plus } from 'lucide-react';
import { AgentAvatar } from './AgentAvatar';
import type { RigForgeCharacter } from '../lib/types';

interface AddWindowModalProps {
  open: boolean;
  characters: RigForgeCharacter[];
  onClose: () => void;
  onMount: (characterId: string) => void;
  onCreateNew: () => void;
}

export function AddWindowModal({
  open,
  characters,
  onClose,
  onMount,
  onCreateNew,
}: AddWindowModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-window-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-[#161B22]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h2
              id="add-window-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Mount Stage Window
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Select a .rigforge character package to launch in its own isolated window.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close mount window dialog"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[360px] divide-y divide-slate-100 overflow-y-auto px-5 dark:divide-slate-800">
          {characters.map((char) => (
            <div key={char.id} className="flex items-center justify-between gap-3 py-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <AgentAvatar
                  src={char.appearance.avatarUrl}
                  name={char.name}
                  silhouette={char.appearance.silhouette}
                  accentTone={char.appearance.accentTone}
                  size="sm"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {char.name}
                  </p>
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                    {char.role === 'director' ? 'Director' : 'Friendbot'} · {char.model.modelClass} · {char.model.engine}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onMount(char.id);
                  onClose();
                }}
                className="shrink-0 whitespace-nowrap rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                Mount
              </button>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              onClose();
              onCreateNew();
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:text-blue-800 dark:text-blue-400"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Create new .rigforge in Studio
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
