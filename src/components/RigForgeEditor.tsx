import { useRef, useState } from 'react';
import { Download, Plus, Trash2, Upload, Volume2, Layers } from 'lucide-react';
import { AgentAvatar } from './AgentAvatar';
import {
  createBlankCharacter,
  parseRigForgeJson,
  resolveCharacterImport,
  serializeRigForge,
  validateRigForge,
} from '../lib/rigforge';
import { speakWithVoiceProfile } from '../lib/audioBridge';
import type {
  AccentTone,
  AgentRole,
  BehaviorState,
  KnowledgeEntry,
  ResponseStyle,
  RigForgeCharacter,
  VerbosityLevel,
} from '../lib/types';

interface RigForgeEditorProps {
  characters: RigForgeCharacter[];
  selectedId: string;
  kokoroEndpoint: string;
  onSelectId: (id: string) => void;
  onSaveCharacter: (char: RigForgeCharacter) => void;
  onDeleteCharacter: (id: string) => void;
  onMountCharacter: (characterId: string) => void;
}

type EditorTab = 'identity' | 'prompt' | 'voice' | 'fsm' | 'rag' | 'json';

const TABS: Array<{ id: EditorTab; label: string }> = [
  { id: 'identity', label: 'Identity & Model' },
  { id: 'prompt', label: 'Prompt & Tone' },
  { id: 'voice', label: 'Voice & Avatar' },
  { id: 'fsm', label: 'Behavior FSM' },
  { id: 'rag', label: 'Local RAG' },
  { id: 'json', label: 'Raw JSON' },
];

const AVATAR_PRESETS = [
  { label: 'Director Portrait', url: '/src/assets/images/avatar_director_alistair_1798288879617.jpg', silhouette: 'portrait' as const },
  { label: 'Archivist Automaton', url: '/src/assets/images/avatar_friendbot_moss_1798288878389.jpg', silhouette: 'automaton' as const },
  { label: 'Systems Engineer', url: '/src/assets/images/avatar_friendbot_tessa_1798288878356.jpg', silhouette: 'engineer' as const },
  { label: 'Scout Unit', url: '/src/assets/images/avatar_friendbot_pip_1798288880190.jpg', silhouette: 'scout' as const },
];

export function RigForgeEditor({
  characters,
  selectedId,
  kokoroEndpoint,
  onSelectId,
  onSaveCharacter,
  onDeleteCharacter,
  onMountCharacter,
}: RigForgeEditorProps) {
  const active = characters.find((c) => c.id === selectedId) ?? characters[0];
  const [tab, setTab] = useState<EditorTab>('identity');
  const [rawJsonDraft, setRawJsonDraft] = useState(() => (active ? serializeRigForge(active) : ''));
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [pendingDuplicate, setPendingDuplicate] = useState<{
    incoming: RigForgeCharacter;
    existingName: string;
  } | null>(null);
  const [voiceFeedback, setVoiceFeedback] = useState<string | null>(null);
  const [newKbTitle, setNewKbTitle] = useState('');
  const [newKbTags, setNewKbTags] = useState('');
  const [newKbContent, setNewKbContent] = useState('');
  const [newStateLabel, setNewStateLabel] = useState('');
  const [newStateInstruction, setNewStateInstruction] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!active) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-12 text-center dark:border-slate-800 dark:bg-[#161B22]">
        <p className="text-sm text-slate-600 dark:text-slate-300">No .rigforge packages loaded.</p>
        <button
          type="button"
          onClick={() => {
            const fresh = createBlankCharacter('Scout Alpha');
            onSaveCharacter(fresh);
            onSelectId(fresh.id);
          }}
          className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white dark:bg-blue-600"
        >
          <Plus className="h-4 w-4" />
          Create Character Package
        </button>
      </div>
    );
  }

  const validation = validateRigForge(active);

  const patch = (updater: (c: RigForgeCharacter) => RigForgeCharacter) => {
    const updated = { ...updater(active), updatedAt: new Date().toISOString() };
    onSaveCharacter(updated);
    setRawJsonDraft(serializeRigForge(updated));
    setJsonError(null);
  };

  const handleSelectCharacter = (id: string) => {
    onSelectId(id);
    const next = characters.find((c) => c.id === id);
    if (next) {
      setRawJsonDraft(serializeRigForge(next));
      setJsonError(null);
      setImportNotice(null);
    }
  };

  const handleCreateNew = () => {
    const idx = characters.length + 1;
    const fresh = createBlankCharacter(`Agent ${idx}`);
    fresh.id = `agent-${idx}-${Date.now().toString(36).slice(-3)}`;
    onSaveCharacter(fresh);
    onSelectId(fresh.id);
    setRawJsonDraft(serializeRigForge(fresh));
    setImportNotice(`Created "${fresh.name}".`);
    setTab('identity');
  };

  const handleDownload = () => {
    const blob = new Blob([serializeRigForge(active)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${active.id}.rigforge.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const commitImportedCharacter = (incoming: RigForgeCharacter, mode: 'replace' | 'copy') => {
    const resolved = resolveCharacterImport(characters, incoming, mode);
    onSaveCharacter(resolved.character);
    onSelectId(resolved.character.id);
    setRawJsonDraft(serializeRigForge(resolved.character));
    setPendingDuplicate(null);
    setImportNotice(
      resolved.replacedExisting
        ? `Updated existing character "${resolved.character.name}" (${resolved.character.id}) in place. Mounted stage windows now use the new version.`
        : resolved.existingId
          ? `Imported copy "${resolved.character.name}" as "${resolved.character.id}".`
          : `Imported .rigforge package "${resolved.character.name}"${resolved.character.rigProfile ? ' with live Rig Forge rig.' : '.'}`,
    );
  };

  const handleImportFile = async (file: File | null) => {
    if (!file) return;
    setImportNotice(null);
    setPendingDuplicate(null);
    const text = await file.text();
    const parsed = parseRigForgeJson(text);
    if (!parsed.ok || !parsed.value) {
      setImportNotice(`Import failed: ${parsed.issues.map((i) => `${i.field}: ${i.message}`).join(' · ')}`);
      return;
    }
    const existing = characters.find((c) => c.id === parsed.value!.id);
    if (existing) {
      setPendingDuplicate({ incoming: parsed.value, existingName: existing.name });
      return;
    }
    commitImportedCharacter(parsed.value, 'replace');
  };

  const handleApplyRawJson = () => {
    const parsed = parseRigForgeJson(rawJsonDraft);
    if (!parsed.ok || !parsed.value) {
      setJsonError(parsed.issues.map((i) => `${i.field}: ${i.message}`).join(' | '));
      return;
    }
    setJsonError(null);
    onSaveCharacter({ ...parsed.value, updatedAt: new Date().toISOString() });
    setImportNotice(`Applied validated JSON for "${parsed.value.name}".`);
  };

  const handleTestVoice = async () => {
    setVoiceFeedback('Speaking preview...');
    const res = await speakWithVoiceProfile(
      `Hello from ${active.name}, running ${active.title} on the local Stage Framework.`,
      active.voice,
      kokoroEndpoint,
    );
    setVoiceFeedback(
      res.used === 'kokoro'
        ? 'Played via local Kokoro server.'
        : res.used === 'browser-fallback'
          ? 'Kokoro offline — previewed with pitch/rate-tuned browser SpeechSynthesis.'
          : res.error || 'Voice preview unavailable.',
    );
  };

  const handleAddKnowledge = () => {
    if (!newKbTitle.trim() || !newKbContent.trim()) return;
    const entry: KnowledgeEntry = {
      id: `kb-${Date.now().toString(36)}`,
      title: newKbTitle.trim(),
      tags: newKbTags
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean),
      content: newKbContent.trim(),
    };
    patch((c) => ({ ...c, knowledgeBase: [...c.knowledgeBase, entry] }));
    setNewKbTitle('');
    setNewKbTags('');
    setNewKbContent('');
  };

  const handleAddState = () => {
    const label = newStateLabel.trim();
    if (!label) return;
    const id = label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    if (active.stateMachine.states.some((s) => s.id === id)) return;
    const nextState: BehaviorState = {
      id,
      label,
      instruction: newStateInstruction.trim() || `Operate in ${label.toLowerCase()} posture.`,
      toneBias: 'measured',
    };
    patch((c) => ({
      ...c,
      stateMachine: {
        ...c.stateMachine,
        states: [...c.stateMachine.states, nextState],
      },
    }));
    setNewStateLabel('');
    setNewStateInstruction('');
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
      {/* Package Selector Column */}
      <aside className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#161B22]">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            .rigforge Library
          </h2>
          <span className="font-mono text-xs tabular-nums text-slate-400">
            {characters.length}
          </span>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {characters.map((char) => {
            const selected = char.id === active.id;
            return (
              <button
                key={char.id}
                type="button"
                onClick={() => handleSelectCharacter(char.id)}
                className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${
                  selected
                    ? 'bg-slate-100/90 dark:bg-slate-800/70'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <AgentAvatar
                  src={char.appearance.avatarUrl}
                  name={char.name}
                  silhouette={char.appearance.silhouette}
                  accentTone={char.appearance.accentTone}
                  size="sm"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {char.name}
                  </p>
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                    {char.role === 'director' ? 'Director' : 'Friendbot'} · {char.model.modelClass}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        <div className="space-y-2 border-t border-slate-200 p-3 dark:border-slate-800">
          <button
            type="button"
            onClick={handleCreateNew}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New Character Package
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Import .rigforge JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.rigforge,application/json"
            onChange={(e) => {
              void handleImportFile(e.target.files?.[0] ?? null);
              e.target.value = '';
            }}
            className="hidden"
          />
        </div>
      </aside>

      {/* Main Editor Surface */}
      <section className="min-w-0 rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#161B22]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-3.5">
            <AgentAvatar
              src={active.appearance.avatarUrl}
              name={active.name}
              silhouette={active.appearance.silhouette}
              accentTone={active.appearance.accentTone}
              size="lg"
            />
            <div className="min-w-0">
              <h2 className="truncate text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                {active.name}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                <span>{active.role === 'director' ? 'Director' : 'Friendbot'}</span>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span className="font-mono">v{active.formatVersion}</span>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span className={validation.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}>
                  {validation.ok ? 'Schema valid' : `${validation.issues.length} validation issue(s)`}
                </span>
                {active.rigProfile && (
                  <>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span className="text-blue-700 dark:text-blue-400">Live Rig</span>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export .rigforge
            </button>
            <button
              type="button"
              onClick={() => onMountCharacter(active.id)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              Mount to Stage
            </button>
            {characters.length > 1 && (
              <button
                type="button"
                onClick={() => onDeleteCharacter(active.id)}
                aria-label={`Delete character ${active.name}`}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 dark:border-slate-700 dark:hover:border-rose-900 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {pendingDuplicate && (
          <div
            data-testid="import-duplicate-banner"
            className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-300/70 bg-amber-50 px-5 py-3 text-xs text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/35 dark:text-amber-100"
          >
            <p className="min-w-0">
              A character named <strong>{pendingDuplicate.existingName}</strong> already uses ID{' '}
              <code className="font-mono">{pendingDuplicate.incoming.id}</code>. Update it in place
              (keeps mounted stage windows & rooms) or import as a separate copy?
            </p>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                data-testid="import-replace-btn"
                onClick={() => commitImportedCharacter(pendingDuplicate.incoming, 'replace')}
                className="rounded-md bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-500"
              >
                Update Existing
              </button>
              <button
                type="button"
                data-testid="import-copy-btn"
                onClick={() => commitImportedCharacter(pendingDuplicate.incoming, 'copy')}
                className="rounded-md border border-amber-400/60 bg-white px-3 py-1.5 font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-slate-900 dark:text-amber-100 dark:hover:bg-amber-900/40"
              >
                Import as Copy
              </button>
              <button
                type="button"
                data-testid="import-cancel-btn"
                onClick={() => setPendingDuplicate(null)}
                className="rounded-md px-2 py-1.5 text-amber-800 hover:bg-amber-100 dark:text-amber-200 dark:hover:bg-amber-900/40"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {importNotice && (
          <div
            data-testid="import-notice"
            className="border-b border-slate-200 bg-slate-50 px-5 py-2.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300"
          >
            {importNotice}
          </div>
        )}

        {/* Section Tabs */}
        <div
          role="tablist"
          aria-label="RigForge editor sections"
          className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 px-5 pt-2 dark:border-slate-800"
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => {
                setTab(t.id);
                if (t.id === 'json') setRawJsonDraft(serializeRigForge(active));
              }}
              className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-xs font-medium transition-colors ${
                tab === t.id
                  ? 'border-blue-600 text-slate-900 dark:text-slate-100'
                  : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Tab Body */}
        <div className="p-5">
          {tab === 'identity' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                <span>Character Name</span>
                <input
                  type="text"
                  value={active.name}
                  onChange={(e) => patch((c) => ({ ...c, name: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-normal text-slate-900 focus-visible:border-blue-600 focus-visible:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </label>
              <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                <span>Role Title</span>
                <input
                  type="text"
                  value={active.title}
                  onChange={(e) => patch((c) => ({ ...c, title: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-normal text-slate-900 focus-visible:border-blue-600 focus-visible:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </label>
              <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                <span>Stage Authority</span>
                <select
                  value={active.role}
                  onChange={(e) => patch((c) => ({ ...c, role: e.target.value as AgentRole }))}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value="director">Director / Stage Manager (7B–14B)</option>
                  <option value="friendbot">Friendbot Specialist (1B–3B)</option>
                </select>
              </label>
              <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                <span>Inference Backend</span>
                <select
                  value={active.model.engine}
                  onChange={(e) =>
                    patch((c) => ({
                      ...c,
                      model: { ...c.model, engine: e.target.value as 'local-sim' | 'llama.cpp' },
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value="local-sim">Local Simulator (zero setup)</option>
                  <option value="llama.cpp">Local llama.cpp HTTP Server</option>
                </select>
              </label>
              <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 md:col-span-2">
                <span>GGUF Model Identifier</span>
                <input
                  type="text"
                  value={active.model.modelId}
                  onChange={(e) =>
                    patch((c) => ({ ...c, model: { ...c.model, modelId: e.target.value } }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </label>
              <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 md:col-span-2">
                <span>Local llama.cpp Endpoint (loopback only)</span>
                <input
                  type="url"
                  value={active.model.endpointUrl}
                  onChange={(e) =>
                    patch((c) => ({ ...c, model: { ...c.model, endpointUrl: e.target.value } }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </label>
              <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                <span className="tabular-nums">Context Window ({active.model.contextSize} tokens)</span>
                <input
                  type="number"
                  min={512}
                  step={512}
                  value={active.model.contextSize}
                  onChange={(e) =>
                    patch((c) => ({
                      ...c,
                      model: { ...c.model, contextSize: Number(e.target.value) || 2048 },
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs font-normal tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </label>
              <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                <span className="tabular-nums">Temperature ({active.model.temperature.toFixed(2)})</span>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={active.model.temperature}
                  onChange={(e) =>
                    patch((c) => ({
                      ...c,
                      model: { ...c.model, temperature: Number(e.target.value) },
                    }))
                  }
                  className="mt-2 w-full accent-blue-600"
                />
              </label>
            </div>
          )}

          {tab === 'prompt' && (
            <div className="space-y-4">
              <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                <span>System Prompt</span>
                <textarea
                  rows={5}
                  value={active.systemPrompt}
                  onChange={(e) => patch((c) => ({ ...c, systemPrompt: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-normal leading-relaxed text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </label>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <span>Verbosity</span>
                  <select
                    value={active.tone.verbosity}
                    onChange={(e) =>
                      patch((c) => ({
                        ...c,
                        tone: { ...c.tone, verbosity: e.target.value as VerbosityLevel },
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="concise">Concise</option>
                    <option value="balanced">Balanced</option>
                    <option value="expansive">Expansive</option>
                  </select>
                </label>

                <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <span>Response Style</span>
                  <select
                    value={active.tone.responseStyle}
                    onChange={(e) =>
                      patch((c) => ({
                        ...c,
                        tone: { ...c.tone, responseStyle: e.target.value as ResponseStyle },
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="analytical">Analytical</option>
                    <option value="warm-archivist">Warm Archivist</option>
                    <option value="pragmatic-builder">Pragmatic Builder</option>
                    <option value="quick-improv">Quick Improv</option>
                    <option value="editorial">Editorial</option>
                    <option value="technical">Technical</option>
                  </select>
                </label>

                <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <span>Emotional Range</span>
                  <input
                    type="text"
                    value={active.tone.emotionalRange}
                    onChange={(e) =>
                      patch((c) => ({
                        ...c,
                        tone: { ...c.tone, emotionalRange: e.target.value },
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </label>

                <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <span>Speaking Cadence</span>
                  <input
                    type="text"
                    value={active.tone.speakingCadence}
                    onChange={(e) =>
                      patch((c) => ({
                        ...c,
                        tone: { ...c.tone, speakingCadence: e.target.value },
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </label>
              </div>
            </div>
          )}

          {tab === 'voice' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <span>Kokoro Voice ID</span>
                  <input
                    type="text"
                    value={active.voice.voiceId}
                    onChange={(e) =>
                      patch((c) => ({ ...c, voice: { ...c.voice, voiceId: e.target.value } }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </label>

                <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <span>Accent Tone</span>
                  <select
                    value={active.appearance.accentTone}
                    onChange={(e) =>
                      patch((c) => ({
                        ...c,
                        appearance: { ...c.appearance, accentTone: e.target.value as AccentTone },
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    {(['slate', 'cobalt', 'sage', 'amber', 'rose', 'teal'] as const).map((tone) => (
                      <option key={tone} value={tone}>
                        {tone}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <span className="tabular-nums">Pitch ({active.voice.pitch.toFixed(2)})</span>
                  <input
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.02}
                    value={active.voice.pitch}
                    onChange={(e) =>
                      patch((c) => ({
                        ...c,
                        voice: { ...c.voice, pitch: Number(e.target.value) },
                      }))
                    }
                    className="mt-2 w-full accent-blue-600"
                  />
                </label>

                <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <span className="tabular-nums">Speed ({active.voice.speed.toFixed(2)}x)</span>
                  <input
                    type="range"
                    min={0.6}
                    max={1.6}
                    step={0.02}
                    value={active.voice.speed}
                    onChange={(e) =>
                      patch((c) => ({
                        ...c,
                        voice: { ...c.voice, speed: Number(e.target.value) },
                      }))
                    }
                    className="mt-2 w-full accent-blue-600"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleTestVoice()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                >
                  <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Test Voice Profile
                </button>
                {voiceFeedback && (
                  <span className="text-xs text-slate-500 dark:text-slate-400">{voiceFeedback}</span>
                )}
              </div>

              <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
                <p className="mb-2.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Studio Avatar Presets
                </p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {AVATAR_PRESETS.map((preset) => {
                    const selected = active.appearance.avatarUrl === preset.url;
                    return (
                      <button
                        key={preset.url}
                        type="button"
                        onClick={() =>
                          patch((c) => ({
                            ...c,
                            appearance: {
                              ...c.appearance,
                              avatarUrl: preset.url,
                              silhouette: preset.silhouette,
                            },
                          }))
                        }
                        className={`flex flex-col items-center gap-2 rounded-lg border p-2.5 text-center transition-colors ${
                          selected
                            ? 'border-blue-600 bg-blue-50/40 dark:border-blue-500 dark:bg-blue-950/20'
                            : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <AgentAvatar
                          src={preset.url}
                          name={preset.label}
                          silhouette={preset.silhouette}
                          accentTone={active.appearance.accentTone}
                          size="md"
                        />
                        <span className="text-xs text-slate-600 dark:text-slate-300">
                          {preset.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {tab === 'fsm' && (
            <div className="space-y-5">
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {active.stateMachine.states.map((st) => (
                  <div key={st.id} className="flex items-start justify-between gap-4 py-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {st.label}
                        {active.stateMachine.initialState === st.id && (
                          <span className="ml-2 text-xs font-normal text-blue-700 dark:text-blue-400">
                            Initial state
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {st.instruction}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-xs text-slate-400">{st.toneBias}</span>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-[1fr_2fr_auto] dark:border-slate-800">
                <input
                  type="text"
                  value={newStateLabel}
                  onChange={(e) => setNewStateLabel(e.target.value)}
                  placeholder="New state label"
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={newStateInstruction}
                  onChange={(e) => setNewStateInstruction(e.target.value)}
                  placeholder="Behavioral instruction while in this state"
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={handleAddState}
                  className="whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  Add State
                </button>
              </div>
            </div>
          )}

          {tab === 'rag' && (
            <div className="space-y-5">
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {active.knowledgeBase.length === 0 ? (
                  <p className="py-6 text-xs text-slate-500">
                    No local knowledge entries yet. Add a note below for offline RAG retrieval.
                  </p>
                ) : (
                  active.knowledgeBase.map((kb) => (
                    <div key={kb.id} className="flex items-start justify-between gap-4 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {kb.title}
                        </p>
                        <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                          {kb.content}
                        </p>
                        {kb.tags.length > 0 && (
                          <p className="mt-1 font-mono text-[11px] text-slate-400">
                            {kb.tags.join(' · ')}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        aria-label={`Delete knowledge entry ${kb.title}`}
                        onClick={() =>
                          patch((c) => ({
                            ...c,
                            knowledgeBase: c.knowledgeBase.filter((item) => item.id !== kb.id),
                          }))
                        }
                        className="shrink-0 rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Add Local Knowledge Note
                </p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    type="text"
                    value={newKbTitle}
                    onChange={(e) => setNewKbTitle(e.target.value)}
                    placeholder="Title (e.g. Pier 4 Radio Channel)"
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    value={newKbTags}
                    onChange={(e) => setNewKbTags(e.target.value)}
                    placeholder="Comma-separated tags (e.g. harbor, radio)"
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <textarea
                  rows={2}
                  value={newKbContent}
                  onChange={(e) => setNewKbContent(e.target.value)}
                  placeholder="Local context snippet indexed strictly inside this character window..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={handleAddKnowledge}
                  className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  Save Note
                </button>
              </div>
            </div>
          )}

          {tab === 'json' && (
            <div className="space-y-3">
              <textarea
                rows={18}
                aria-label="Raw .rigforge JSON"
                value={rawJsonDraft}
                onChange={(e) => setRawJsonDraft(e.target.value)}
                spellCheck={false}
                className="w-full rounded-lg border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
              />
              {jsonError && (
                <p role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-400">
                  {jsonError}
                </p>
              )}
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleApplyRawJson}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  Validate & Apply JSON
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRawJsonDraft(serializeRigForge(active));
                    setJsonError(null);
                  }}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Reset Draft
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
