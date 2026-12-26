import { useState } from 'react';
import { Check } from 'lucide-react';
import { ARCHITECTURE_PASSES, RIGFORGE_SCHEMA_SUMMARY } from '../lib/blueprintData';

const CHECKLIST_KEY = 'stage-framework-pass-checks-v1';

export function BlueprintView() {
  const [checkedPasses, setCheckedPasses] = useState<number[]>(() => {
    try {
      const saved = localStorage.getItem(CHECKLIST_KEY);
      if (!saved) return [1, 2, 3, 4, 5];
      return JSON.parse(saved) as number[];
    } catch {
      return [1, 2, 3, 4, 5];
    }
  });

  const togglePass = (num: number) => {
    setCheckedPasses((prev) => {
      const next = prev.includes(num) ? prev.filter((n) => n !== num) : [...prev, num].sort();
      try {
        localStorage.setItem(CHECKLIST_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  return (
    <div className="space-y-6">
      {/* Architecture Intro & One-Way Data Flow Diagram */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#161B22]">
        <div className="max-w-3xl">
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            One-Way Stage Architecture
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Each window runs its own isolated <code className="font-mono text-xs">.rigforge</code> character package, behavioral state machine, and local RAG index. Outputs flow strictly one way onto the append-only Stage Stream; the Director broadcasts read-only cues back across the pool without bidirectional state extraction.
          </p>
        </div>

        {/* Clean SVG Data Flow Schematic */}
        <div className="mt-5 overflow-x-auto rounded-lg border border-slate-100 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
          <svg
            viewBox="0 0 860 190"
            role="img"
            aria-label="One-way data flow from isolated Friendbot and Director windows through MCP backbone to append-only Shared Stage Stream"
            className="h-auto w-full min-w-[680px]"
          >
            <defs>
              <marker id="arrow-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" className="fill-slate-500 dark:fill-slate-400" />
              </marker>
            </defs>

            {/* Left Column: Windows */}
            {[
              { y: 14, label: 'Director Window (7B–14B)', sub: 'mistral-nemo · cueing' },
              { y: 60, label: 'Friendbot Window (2B)', sub: 'gemma-2 · local RAG' },
              { y: 106, label: 'Friendbot Window (3B)', sub: 'phi-3.5 · MCP tools' },
              { y: 150, label: 'Friendbot Window (1B)', sub: 'llama-3.2 · improv' },
            ].map((node) => (
              <g key={node.label}>
                <rect
                  x="16"
                  y={node.y}
                  width="210"
                  height="36"
                  rx="8"
                  strokeWidth="1"
                  className="fill-white stroke-slate-300 dark:fill-[#161B22] dark:stroke-slate-700"
                />
                <text x="28" y={node.y + 16} fontSize="11.5" fontWeight="600" className="fill-slate-900 dark:fill-slate-100">
                  {node.label}
                </text>
                <text x="28" y={node.y + 29} fontSize="10" className="fill-slate-500 dark:fill-slate-400" fontFamily="JetBrains Mono, monospace">
                  {node.sub}
                </text>
                <line x1="226" y1={node.y + 18} x2="296" y2="95" className="stroke-slate-500 dark:stroke-slate-400" strokeWidth="1.25" markerEnd="url(#arrow-head)" />
              </g>
            ))}

            {/* Center: MCP Router */}
            <rect x="302" y="54" width="196" height="82" rx="10" className="fill-slate-900 dark:fill-blue-600" />
            <text x="400" y="84" textAnchor="middle" fontSize="12.5" fontWeight="600" fill="#FFFFFF">
              MCP Backbone
            </text>
            <text x="400" y="102" textAnchor="middle" fontSize="10" fill="#E2E8F0" fontFamily="JetBrains Mono, monospace">
              JSON-RPC 2.0 · /api/mcp
            </text>
            <text x="400" y="118" textAnchor="middle" fontSize="10" fill="#CBD5E1">
              Loopback-only llama.cpp
            </text>

            {/* Arrow to Stream */}
            <line x1="498" y1="95" x2="564" y2="95" className="stroke-slate-500 dark:stroke-slate-400" strokeWidth="1.5" markerEnd="url(#arrow-head)" />

            {/* Right: Append-Only Stage Stream */}
            <rect
              x="570"
              y="42"
              width="272"
              height="106"
              rx="10"
              strokeWidth="1"
              className="fill-white stroke-slate-300 dark:fill-[#161B22] dark:stroke-slate-700"
            />
            <text x="590" y="70" fontSize="12.5" fontWeight="600" className="fill-slate-900 dark:fill-slate-100">
              Shared Stage Stream
            </text>
            <text x="590" y="88" fontSize="10.5" className="fill-slate-600 dark:fill-slate-300">
              Append-only ordered event log (#01…#N)
            </text>
            <text x="590" y="106" fontSize="10.5" className="fill-slate-600 dark:fill-slate-300">
              Read-only snapshot fed back per turn
            </text>
            <text x="590" y="128" fontSize="10" className="fill-blue-600 dark:fill-blue-400" fontFamily="JetBrains Mono, monospace">
              Kokoro TTS :8880 · Whisper STT :9000
            </text>
          </svg>
        </div>
      </section>

      {/* Pass-by-Pass Implementation Breakdown */}
      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#161B22]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Pass-by-Pass Implementation Workflow
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Complete zero-cloud build breakdown with concrete deliverables, files, and verification checks.
            </p>
          </div>
          <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {checkedPasses.length} / {ARCHITECTURE_PASSES.length} marked complete
          </span>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {ARCHITECTURE_PASSES.map((pass) => {
            const done = checkedPasses.includes(pass.passNumber);
            return (
              <div key={pass.passNumber} className="grid grid-cols-1 gap-4 px-6 py-5 lg:grid-cols-[minmax(0,1fr)_280px]">
                <div className="space-y-2.5">
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => togglePass(pass.passNumber)}
                      aria-label={`Mark Pass ${pass.passNumber} ${done ? 'incomplete' : 'complete'}`}
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                        done
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-blue-500 dark:bg-blue-600'
                          : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-900'
                      }`}
                    >
                      {done && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                    </button>
                    <div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        Pass {pass.passNumber}: {pass.title}
                      </h3>
                      <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                        {pass.objective}
                      </p>
                    </div>
                  </div>

                  <ul className="ml-8 list-disc space-y-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {pass.deliverables.map((d) => (
                      <li key={d}>{d}</li>
                    ))}
                  </ul>
                </div>

                <div className="ml-8 space-y-3 border-t border-slate-100 pt-3 text-xs lg:ml-0 lg:border-t-0 lg:pt-0 dark:border-slate-800">
                  <div>
                    <p className="font-semibold text-slate-700 dark:text-slate-300">Files</p>
                    <p className="mt-1 whitespace-pre-line font-mono text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                      {pass.files.join('\n')}
                    </p>
                  </div>
                  <div>
                    <p className="font-semibold text-slate-700 dark:text-slate-300">Verification</p>
                    <p className="mt-1 leading-relaxed text-slate-500 dark:text-slate-400">
                      {pass.verification}
                    </p>
                  </div>
                  <div>
                    <p className="font-semibold text-slate-700 dark:text-slate-300">Local Stack</p>
                    <p className="mt-1 text-slate-500 dark:text-slate-400">
                      {pass.localStack.join(' · ')}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* .rigforge v1 Contract Table */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#161B22]">
        <h2 className="mb-1 text-base font-semibold text-slate-900 dark:text-slate-100">
          .rigforge Package Contract (v1.0.0)
        </h2>
        <p className="mb-4 text-xs text-slate-500 dark:text-slate-400">
          Portable JSON manifest validated strictly before mounting to any Stage window.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="py-2 pr-4 font-medium">Field</th>
                <th className="py-2 pr-4 font-medium">Type</th>
                <th className="py-2 font-medium">Purpose</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {RIGFORGE_SCHEMA_SUMMARY.map((row) => (
                <tr key={row.field}>
                  <td className="py-2.5 pr-4 font-mono text-slate-900 dark:text-slate-100">
                    {row.field}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-slate-500 dark:text-slate-400">
                    {row.type}
                  </td>
                  <td className="py-2.5 text-slate-600 dark:text-slate-300">
                    {row.purpose}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
