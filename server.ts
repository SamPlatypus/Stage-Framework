import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { DEFAULT_CHARACTERS } from './src/lib/defaultCharacters.ts';
import { searchLocalKnowledge } from './src/lib/rigforge.ts';
import type { JsonRpcRequest, JsonRpcResponse, McpResourceDescriptor, McpToolDescriptor } from './src/lib/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function validateLocalUrl(rawUrl: unknown): { ok: true; url: URL } | { ok: false; error: string } {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, error: 'Endpoint URL is required.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: 'Endpoint URL is malformed.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// or https:// local endpoints are permitted.' };
  }
  if (!ALLOWED_LOCAL_HOSTS.has(parsed.hostname)) {
    return {
      ok: false,
      error: `Blocked non-local host "${parsed.hostname}". Stage Framework enforces zero-cloud loopback endpoints (localhost / 127.0.0.1).`,
    };
  }
  return { ok: true, url: parsed };
}

const MCP_TOOLS: McpToolDescriptor[] = [
  {
    name: 'stage.read_context',
    description: 'Returns the read-only one-way stage topology, active roles, and data-flow contract.',
    inputSchema: {
      type: 'object',
      properties: {
        includeModels: { type: 'string', description: 'Set to "true" to include model binding details.' },
      },
    },
  },
  {
    name: 'rigforge.list_packages',
    description: 'Lists bundled .rigforge v1 character packages available on the local MCP backbone.',
    inputSchema: {
      type: 'object',
      properties: {
        role: { type: 'string', description: 'Optional filter: "director" or "friendbot".' },
      },
    },
  },
  {
    name: 'rag.search_local',
    description: 'Runs deterministic keyword/tag retrieval across local .rigforge knowledge bases.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query string.' },
        characterId: { type: 'string', description: 'Optional character ID scope.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'director.cue',
    description: 'Formats a structured one-way Director broadcast cue envelope.',
    inputSchema: {
      type: 'object',
      properties: {
        cue: { type: 'string', description: 'Instruction or stage cue to broadcast.' },
        priority: { type: 'string', description: 'normal | triage | wrap' },
      },
      required: ['cue'],
    },
  },
  {
    name: 'clock.utc',
    description: 'Returns the local host ISO timestamp for event envelope ordering.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

const MCP_RESOURCES: McpResourceDescriptor[] = [
  {
    uri: 'stage://manifest/runtime',
    name: 'Stage Runtime Manifest',
    mimeType: 'application/json',
    description: 'Architecture contract enforcing one-way data flow and zero-cloud local execution.',
  },
  ...DEFAULT_CHARACTERS.map((char) => ({
    uri: `rigforge://character/${char.id}`,
    name: `${char.name} (.rigforge)`,
    mimeType: 'application/json',
    description: char.summary,
  })),
];

function executeMcpCall(req: JsonRpcRequest): JsonRpcResponse {
  const id = req.id ?? null;
  const params = req.params ?? {};

  if (req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request envelope.' },
    };
  }

  switch (req.method) {
    case 'initialize':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          serverInfo: {
            name: 'stage-framework-mcp-backbone',
            version: '1.0.0',
          },
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
        },
      };

    case 'tools/list':
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS },
      };

    case 'resources/list':
      return {
        jsonrpc: '2.0',
        id,
        result: { resources: MCP_RESOURCES },
      };

    case 'resources/read': {
      const uri = typeof params.uri === 'string' ? params.uri : '';
      if (uri === 'stage://manifest/runtime') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(
                  {
                    framework: 'Stage Framework',
                    dataFlow: 'one-way-unidirectional',
                    cloudDependencies: 0,
                    backbone: 'MCP JSON-RPC 2.0 + local llama.cpp HTTP',
                    audioStack: { tts: 'Kokoro (127.0.0.1:8880)', stt: 'Whisper.cpp (127.0.0.1:9000)' },
                  },
                  null,
                  2,
                ),
              },
            ],
          },
        };
      }
      if (uri.startsWith('rigforge://character/')) {
        const charId = uri.replace('rigforge://character/', '');
        const found = DEFAULT_CHARACTERS.find((c) => c.id === charId);
        if (!found) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32002, message: `Character resource not found: ${uri}` },
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(found, null, 2),
              },
            ],
          },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32002, message: `Unknown resource URI: ${uri}` },
      };
    }

    case 'tools/call': {
      const toolName = typeof params.name === 'string' ? params.name : '';
      const args =
        params.arguments && typeof params.arguments === 'object'
          ? (params.arguments as Record<string, unknown>)
          : {};

      if (toolName === 'stage.read_context') {
        const includeModels = String(args.includeModels || 'false') === 'true';
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    flow: 'one-way-unidirectional',
                    director: DEFAULT_CHARACTERS.find((c) => c.role === 'director')?.name ?? null,
                    windows: DEFAULT_CHARACTERS.map((c) => ({
                      id: c.id,
                      name: c.name,
                      role: c.role,
                      stateCount: c.stateMachine.states.length,
                      knowledgeEntries: c.knowledgeBase.length,
                      ...(includeModels ? { model: c.model } : {}),
                    })),
                  },
                  null,
                  2,
                ),
              },
            ],
          },
        };
      }

      if (toolName === 'rigforge.list_packages') {
        const roleFilter = typeof args.role === 'string' ? args.role.trim().toLowerCase() : '';
        const list = roleFilter
          ? DEFAULT_CHARACTERS.filter((c) => c.role === roleFilter)
          : DEFAULT_CHARACTERS;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  list.map((c) => ({
                    id: c.id,
                    name: c.name,
                    title: c.title,
                    role: c.role,
                    modelClass: c.model.modelClass,
                    voiceId: c.voice.voiceId,
                  })),
                  null,
                  2,
                ),
              },
            ],
          },
        };
      }

      if (toolName === 'rag.search_local') {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'Argument "query" is required for rag.search_local.' },
          };
        }
        const scopeId = typeof args.characterId === 'string' ? args.characterId.trim() : '';
        const pool = scopeId
          ? DEFAULT_CHARACTERS.filter((c) => c.id === scopeId)
          : DEFAULT_CHARACTERS;
        const results = pool.flatMap((char) =>
          searchLocalKnowledge(char.knowledgeBase, query, 2).map((hit) => ({
            character: char.name,
            title: hit.entry.title,
            score: hit.score,
            matchedTerms: hit.matchedTerms,
            content: hit.entry.content,
          })),
        );
        results.sort((a, b) => b.score - a.score);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ query, hits: results.slice(0, 6) }, null, 2) }],
          },
        };
      }

      if (toolName === 'director.cue') {
        const cue = typeof args.cue === 'string' ? args.cue.trim() : '';
        if (!cue) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'Argument "cue" is required for director.cue.' },
          };
        }
        const priority = typeof args.priority === 'string' ? args.priority : 'normal';
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    envelope: 'director_broadcast',
                    direction: 'one-way-outbound',
                    priority,
                    cue,
                    issuedAt: new Date().toISOString(),
                  },
                  null,
                  2,
                ),
              },
            ],
          },
        };
      }

      if (toolName === 'clock.utc') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ utc: new Date().toISOString() }, null, 2) }],
          },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown MCP tool: ${toolName}` },
      };
    }

    default:
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unsupported MCP method: ${req.method}` },
      };
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'stage-framework-mcp-backbone',
      tools: MCP_TOOLS.length,
      resources: MCP_RESOURCES.length,
      zeroCloud: true,
    });
  });

  app.get('/api/launch-status', (_req, res) => {
    const mem = process.memoryUsage();
    const load = os.loadavg();
    res.json({
      ok: true,
      uptimeSec: Math.round(process.uptime()),
      memoryMb: Math.round(mem.rss / (1024 * 1024)),
      cpuLoad1m: Number((load[0] ?? 0).toFixed(2)),
      cpus: os.cpus().length,
      tools: MCP_TOOLS.length,
      standaloneUrl: '/desktop-os/index.html',
    });
  });

  app.get('/api/desktop-os/files', (_req, res) => {
    const dir = path.resolve(__dirname, 'public', 'desktop-os');
    if (!fs.existsSync(dir)) {
      res.json({ files: [] });
      return;
    }
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const files = entries
      .filter((e) => e.isFile())
      .map((e) => {
        const stat = fs.statSync(path.join(dir, e.name));
        return { name: e.name, bytes: stat.size };
      });
    res.json({ files, url: '/desktop-os/index.html' });
  });

  const desktopDir = path.resolve(__dirname, 'public', 'desktop-os');
  if (fs.existsSync(desktopDir)) {
    app.use('/desktop-os', express.static(desktopDir));
  }

  app.post('/api/mcp', (req, res) => {
    const rpc = req.body as JsonRpcRequest;
    const response = executeMcpCall(rpc);
    res.status(response.error ? 400 : 200).json(response);
  });

  app.post('/api/llama/health', async (req, res) => {
    const check = validateLocalUrl(req.body?.endpointUrl);
    if (!check.ok) {
      res.status(400).json({ reachable: false, error: check.error });
      return;
    }
    const base = `${check.url.protocol}//${check.url.host}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1600);
    const start = Date.now();
    try {
      const upstream = await fetch(`${base}/health`, { signal: controller.signal });
      res.json({
        reachable: upstream.ok,
        status: upstream.status,
        latencyMs: Date.now() - start,
        endpoint: base,
      });
    } catch (err) {
      res.json({
        reachable: false,
        latencyMs: Date.now() - start,
        endpoint: base,
        error: err instanceof Error ? err.message : 'Connection refused',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/llama/chat', async (req, res) => {
    const check = validateLocalUrl(req.body?.endpointUrl);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const upstream = await fetch(check.url.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: req.body?.model || 'local-gguf',
          messages: Array.isArray(req.body?.messages) ? req.body.messages : [],
          temperature: typeof req.body?.temperature === 'number' ? req.body.temperature : 0.6,
          max_tokens: typeof req.body?.maxTokens === 'number' ? req.body.maxTokens : 220,
          stream: false,
        }),
      });
      if (!upstream.ok) {
        res.status(502).json({ error: `llama.cpp returned HTTP ${upstream.status}` });
        return;
      }
      const data = (await upstream.json()) as {
        choices?: Array<{ message?: { content?: string }; text?: string }>;
        content?: string;
      };
      const text =
        data.choices?.[0]?.message?.content ?? data.choices?.[0]?.text ?? data.content ?? '';
      res.json({ text });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Local llama.cpp endpoint unreachable.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/audio/kokoro', async (req, res) => {
    const check = validateLocalUrl(req.body?.endpointUrl);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const upstream = await fetch(check.url.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: 'kokoro',
          input: String(req.body?.input || ''),
          voice: String(req.body?.voice || 'af_heart'),
          speed: typeof req.body?.speed === 'number' ? req.body.speed : 1.0,
          response_format: 'mp3',
        }),
      });
      if (!upstream.ok) {
        res.status(502).json({ error: `Kokoro TTS returned HTTP ${upstream.status}` });
        return;
      }
      const arrayBuf = await upstream.arrayBuffer();
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'audio/mpeg');
      res.send(Buffer.from(arrayBuf));
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Local Kokoro TTS endpoint unreachable.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/audio/probe', async (req, res) => {
    const check = validateLocalUrl(req.body?.endpointUrl);
    if (!check.ok) {
      res.status(400).json({ reachable: false, error: check.error });
      return;
    }
    const base = `${check.url.protocol}//${check.url.host}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1400);
    try {
      const upstream = await fetch(base, { method: 'GET', signal: controller.signal });
      res.json({ reachable: true, status: upstream.status, endpoint: base });
    } catch (err) {
      res.json({
        reachable: false,
        endpoint: base,
        error: err instanceof Error ? err.message : 'Connection refused',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Stage Framework running locally at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Stage Framework server:', err);
  process.exit(1);
});
