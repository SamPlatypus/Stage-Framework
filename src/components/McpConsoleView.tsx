import { useEffect, useState } from 'react';
import { Download, Play, RefreshCw } from 'lucide-react';
import { generateLocalLaunchScript } from '../lib/stageEngine';
import type {
  LocalServicesConfig,
  McpResourceDescriptor,
  McpToolDescriptor,
  RigForgeCharacter,
} from '../lib/types';

interface McpConsoleViewProps {
  characters: RigForgeCharacter[];
  services: LocalServicesConfig;
  onUpdateServices: (next: LocalServicesConfig) => void;
}

interface ProbeResult {
  label: string;
  endpoint: string;
  reachable: boolean;
  detail: string;
}

export function McpConsoleView({
  characters,
  services,
  onUpdateServices,
}: McpConsoleViewProps) {
  const [tools, setTools] = useState<McpToolDescriptor[]>([]);
  const [resources, setResources] = useState<McpResourceDescriptor[]>([]);
  const [selectedTool, setSelectedTool] = useState('rag.search_local');
  const [argsJson, setArgsJson] = useState('{\n  "query": "harbor gate"\n}');
  const [rpcOutput, setRpcOutput] = useState<string>('');
  const [running, setRunning] = useState(false);
  const [probes, setProbes] = useState<ProbeResult[]>([]);
  const [probing, setProbing] = useState(false);

  const loadCatalog = async () => {
    try {
      const [toolsRes, resourcesRes] = await Promise.all([
        fetch('/api/mcp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        }),
        fetch('/api/mcp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'resources/list' }),
        }),
      ]);
      const toolsJson = (await toolsRes.json()) as { result?: { tools?: McpToolDescriptor[] } };
      const resJson = (await resourcesRes.json()) as { result?: { resources?: McpResourceDescriptor[] } };
      setTools(toolsJson.result?.tools ?? []);
      setResources(resJson.result?.resources ?? []);
    } catch (err) {
      setRpcOutput(`Failed to query local /api/mcp catalog: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
  };

  useEffect(() => {
    void loadCatalog();
  }, []);

function formatMcpPayload(payload: unknown): string {
  if (payload && typeof payload === 'object' && 'result' in payload) {
    const obj = payload as { result?: { content?: Array<{ type?: string; text?: string }>; contents?: Array<{ uri?: string; text?: string }> } };
    const clone: Record<string, unknown> = { ...(payload as Record<string, unknown>) };
    if (obj.result && Array.isArray(obj.result.content)) {
      clone.result = {
        ...obj.result,
        content: obj.result.content.map((item) => {
          if (typeof item.text === 'string') {
            try {
              return { ...item, text: JSON.parse(item.text) as unknown };
            } catch {
              return item;
            }
          }
          return item;
        }),
      };
    }
    if (obj.result && Array.isArray(obj.result.contents)) {
      clone.result = {
        ...obj.result,
        contents: obj.result.contents.map((item) => {
          if (typeof item.text === 'string') {
            try {
              return { ...item, text: JSON.parse(item.text) as unknown };
            } catch {
              return item;
            }
          }
          return item;
        }),
      };
    }
    return JSON.stringify(clone, null, 2);
  }
  return JSON.stringify(payload, null, 2);
}

  const runToolCall = async () => {
    setRunning(true);
    try {
      let parsedArgs: Record<string, unknown> = {};
      if (argsJson.trim()) {
        parsedArgs = JSON.parse(argsJson) as Record<string, unknown>;
      }
      const res = await fetch('/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: {
            name: selectedTool,
            arguments: parsedArgs,
          },
        }),
      });
      const json: unknown = await res.json();
      setRpcOutput(formatMcpPayload(json));
    } catch (err) {
      setRpcOutput(
        JSON.stringify(
          { error: err instanceof Error ? err.message : 'Invalid arguments or request failed.' },
          null,
          2,
        ),
      );
    } finally {
      setRunning(false);
    }
  };

  const readResource = async (uri: string) => {
    setRunning(true);
    try {
      const res = await fetch('/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'resources/read',
          params: { uri },
        }),
      });
      const json: unknown = await res.json();
      setRpcOutput(formatMcpPayload(json));
    } finally {
      setRunning(false);
    }
  };

  const probeLocalEndpoints = async () => {
    setProbing(true);
    const targets = [
      { label: 'MCP Backbone', endpoint: '/api/health', internal: true },
      ...characters.map((c) => ({
        label: `${c.name} (llama.cpp)`,
        endpoint: c.model.endpointUrl,
        internal: false,
        kind: 'llama' as const,
      })),
      { label: 'Kokoro TTS', endpoint: services.kokoroEndpoint, internal: false, kind: 'audio' as const },
      { label: 'Whisper.cpp STT', endpoint: services.whisperEndpoint, internal: false, kind: 'audio' as const },
    ];

    const results: ProbeResult[] = await Promise.all(
      targets.map(async (t) => {
        if (t.internal) {
          try {
            const r = await fetch(t.endpoint);
            return {
              label: t.label,
              endpoint: t.endpoint,
              reachable: r.ok,
              detail: r.ok ? 'Online (local Express)' : `HTTP ${r.status}`,
            };
          } catch {
            return { label: t.label, endpoint: t.endpoint, reachable: false, detail: 'Offline' };
          }
        }
        try {
          const r = await fetch(t.kind === 'llama' ? '/api/llama/health' : '/api/audio/probe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpointUrl: t.endpoint }),
          });
          const data = (await r.json()) as { reachable?: boolean; error?: string; latencyMs?: number };
          return {
            label: t.label,
            endpoint: t.endpoint,
            reachable: Boolean(data.reachable),
            detail: data.reachable
              ? `Online${data.latencyMs !== undefined ? ` · ${data.latencyMs}ms` : ''}`
              : 'Offline (fallback active)',
          };
        } catch {
          return {
            label: t.label,
            endpoint: t.endpoint,
            reachable: false,
            detail: 'Offline (fallback active)',
          };
        }
      }),
    );

    setProbes(results);
    setProbing(false);
  };

  const launchScript = generateLocalLaunchScript(characters, services);

  const handleDownloadScript = () => {
    const blob = new Blob([launchScript], { type: 'text/x-shellscript' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'launch-stage-local.sh';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Live MCP JSON-RPC Runner */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#161B22]">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                MCP Tool Runner
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Calls the live local JSON-RPC 2.0 router at <code className="font-mono">/api/mcp</code>
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-400">
              {tools.length} tools
            </span>
          </div>

          <div className="space-y-3">
            <label className="block space-y-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Tool Name</span>
              <select
                value={selectedTool}
                onChange={(e) => {
                  const name = e.target.value;
                  setSelectedTool(name);
                  if (name === 'rag.search_local') {
                    setArgsJson('{\n  "query": "harbor gate"\n}');
                  } else if (name === 'director.cue') {
                    setArgsJson('{\n  "cue": "Keep responses under 3 sentences.",\n  "priority": "normal"\n}');
                  } else if (name === 'rigforge.list_packages') {
                    setArgsJson('{\n  "role": "friendbot"\n}');
                  } else if (name === 'stage.read_context') {
                    setArgsJson('{\n  "includeModels": "true"\n}');
                  } else {
                    setArgsJson('{}');
                  }
                }}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                {tools.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              {tools.find((t) => t.name === selectedTool)?.description}
            </p>

            <label className="block space-y-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Arguments (JSON)</span>
              <textarea
                rows={4}
                value={argsJson}
                onChange={(e) => setArgsJson(e.target.value)}
                spellCheck={false}
                className="w-full rounded-lg border border-slate-200 bg-slate-950 p-3 font-mono text-xs text-slate-100"
              />
            </label>

            <button
              type="button"
              disabled={running}
              onClick={() => void runToolCall()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-45 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              {running ? 'Running...' : 'Execute MCP Call'}
            </button>
          </div>

          <div className="mt-5 border-t border-slate-100 pt-4 dark:border-slate-800">
            <h3 className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
              Exposed Local Resources
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {resources.map((res) => (
                <div key={res.uri} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-mono text-xs text-slate-800 dark:text-slate-200">
                      {res.uri}
                    </p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {res.name}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void readResource(res.uri)}
                    className="shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
                  >
                    Read
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Response Output Inspector */}
        <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#161B22]">
          <h2 className="mb-1 text-base font-semibold text-slate-900 dark:text-slate-100">
            JSON-RPC Response Inspector
          </h2>
          <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
            Inspect raw read-only payloads returned over the local MCP router.
          </p>
          <pre
            data-testid="mcp-response-output"
            className="min-h-[300px] max-h-[520px] flex-1 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100"
          >
            {rpcOutput || 'Click "Execute MCP Call" or "Read" on a resource to inspect live JSON-RPC output.'}
          </pre>
        </div>
      </section>

      {/* Local Services Probe & Settings */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#161B22]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Local Service Endpoints
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Loopback-only proxy guard blocks non-local hosts to guarantee zero cloud leakage.
            </p>
          </div>
          <button
            type="button"
            disabled={probing}
            onClick={() => void probeLocalEndpoints()}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${probing ? 'animate-spin' : ''}`} aria-hidden="true" />
            {probing ? 'Checking...' : 'Check Endpoints'}
          </button>
        </div>

        <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="block space-y-1 text-xs font-medium text-slate-700 dark:text-slate-300">
            <span>Kokoro TTS Endpoint</span>
            <input
              type="url"
              value={services.kokoroEndpoint}
              onChange={(e) => onUpdateServices({ ...services, kokoroEndpoint: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="block space-y-1 text-xs font-medium text-slate-700 dark:text-slate-300">
            <span>Whisper.cpp STT Endpoint</span>
            <input
              type="url"
              value={services.whisperEndpoint}
              onChange={(e) => onUpdateServices({ ...services, whisperEndpoint: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </label>
        </div>

        {probes.length > 0 && (
          <div className="overflow-x-auto border-t border-slate-100 pt-3 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-2 pr-4 font-medium">Service</th>
                  <th className="py-2 pr-4 font-medium">Endpoint</th>
                  <th className="py-2 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {probes.map((p) => (
                  <tr key={p.label}>
                    <td className="py-2.5 pr-4 font-medium text-slate-800 dark:text-slate-200">
                      {p.label}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-slate-500 dark:text-slate-400">
                      {p.endpoint}
                    </td>
                    <td
                      className={`py-2.5 text-right font-medium tabular-nums ${
                        p.reachable
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {p.detail}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Generated Local Launcher Script */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#161B22]">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Generated Local Launch Script
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Spins up one llama-server per mounted window alongside optional Kokoro and Whisper ports.
            </p>
          </div>
          <button
            type="button"
            onClick={handleDownloadScript}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download launch-stage-local.sh
          </button>
        </div>
        <pre className="overflow-x-auto rounded-lg bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100">
          {launchScript}
        </pre>
      </section>
    </div>
  );
}
