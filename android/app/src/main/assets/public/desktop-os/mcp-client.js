// JSON-RPC 2.0 MCP connection layer with local llama.cpp proxy & deterministic offline simulator
(function () {
  function searchRag(entries, query) {
    if (!entries || !entries.length || !query) return [];
    const terms = Array.from(
      new Set(
        query
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter((t) => t.length >= 3),
      ),
    );
    return entries
      .map((entry) => {
        const hay = `${entry.title} ${(entry.tags || []).join(' ')} ${entry.content}`.toLowerCase();
        const score = terms.reduce((acc, term) => acc + (hay.includes(term) ? 1 : 0), 0);
        return { entry, score };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 2);
  }

  function simulateReply(character, prompt, ragHits, broadcast, memoryTitle) {
    const first = ragHits[0] ? ragHits[0].entry : null;
    const ref = first ? `From "${first.title}": ${first.content}` : '';
    const cue = broadcast ? ` (Director cue active: "${broadcast}")` : '';
    const mem = memoryTitle ? ` Recalling prior session "${memoryTitle}".` : '';

    if (character.role === 'director') {
      return `Stage cue for "${prompt}": keep each FriendBot inside its own lane. ${ref || 'Emit one-way updates to the stream before deciding.'}${cue}${mem}`;
    }
    if (character.tone && character.tone.responseStyle === 'warm-archivist') {
      return `${ref || `Logging "${prompt}" carefully as a fresh field record.`} Let us verify quiet context details before moving forward.${cue}${mem}`;
    }
    if (character.tone && character.tone.responseStyle === 'pragmatic-builder') {
      return `[${character.model.modelClass}] ${ref || `Verify local loopback endpoints and schema validity for "${prompt}".`}${cue}${mem}`;
    }
    return `Quick angle: ${ref || `Test the smallest reversible version of "${prompt}" first!`} Keeps us nimble.${mem}`;
  }

  async function jsonRpc(endpoint, method, params) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method,
        params: params || {},
      }),
    });
    if (!res.ok) throw new Error(`MCP HTTP ${res.status}`);
    return await res.json();
  }

  async function probeEndpoint(url) {
    try {
      const res = await fetch('/api/llama/health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpointUrl: url }),
      });
      if (!res.ok) return { reachable: false, detail: 'Blocked or unreachable' };
      const data = await res.json();
      return {
        reachable: Boolean(data.reachable),
        detail: data.reachable ? `Online (${data.latencyMs}ms)` : 'Offline (sim active)',
      };
    } catch {
      return { reachable: false, detail: 'Offline (standalone)' };
    }
  }

  async function runInference({ character, prompt, broadcast, memoryBlock, memoryTitle }) {
    const started = performance.now();
    const ragHits = searchRag(character.knowledgeBase, `${broadcast || ''} ${prompt}`);
    const systemParts = [character.systemPrompt];
    if (memoryBlock) {
      systemParts.push(`Stage Memory (previous sessions):\n${memoryBlock}`);
    }

    if (character.model.engine === 'llama.cpp') {
      try {
        const res = await fetch('/api/llama/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            endpointUrl: character.model.endpointUrl,
            model: character.model.modelId,
            temperature: character.model.temperature,
            maxTokens: character.model.maxTokens,
            messages: [
              { role: 'system', content: systemParts.join('\n\n') },
              ...(broadcast ? [{ role: 'user', content: `Director cue: ${broadcast}` }] : []),
              { role: 'user', content: prompt },
            ],
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.text) {
            return {
              text: data.text.trim(),
              backend: 'llama.cpp',
              latencyMs: Math.round(performance.now() - started),
              ragHits,
              tokens: Math.max(12, Math.round((prompt.length + data.text.length) / 4)),
            };
          }
        }
      } catch {
        // Fall through to deterministic local simulator
      }
    }

    await new Promise((r) => setTimeout(r, 120 + Math.floor(Math.random() * 140)));
    const text = simulateReply(character, prompt, ragHits, broadcast, memoryTitle);
    return {
      text,
      backend: 'local-sim',
      latencyMs: Math.round(performance.now() - started),
      ragHits,
      tokens: Math.max(10, Math.round((prompt.length + text.length) / 4)),
    };
  }

  function buildLaunchScript(characters) {
    const lines = [
      '#!/usr/bin/env bash',
      '# FriendBot OS — Local Model & Audio Server Launcher',
      'set -euo pipefail',
      '',
    ];
    characters.forEach((c) => {
      let port = '8080';
      try {
        port = new URL(c.model.endpointUrl).port || port;
      } catch {}
      lines.push(
        `# ${c.name} (${c.role})`,
        `llama-server --model "./models/${c.model.modelId}" --port ${port} --ctx-size ${c.model.contextSize} --host 127.0.0.1 &`,
        '',
      );
    });
    lines.push(
      '# Optional audio servers',
      '# docker run -d -p 127.0.0.1:8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest',
      '# whisper-server -m ./models/ggml-base.en.bin --host 127.0.0.1 --port 9000',
      'wait',
    );
    return lines.join('\n');
  }

  window.FriendBotMCP = {
    jsonRpc,
    probeEndpoint,
    runInference,
    searchRag,
    buildLaunchScript,
  };
})();
