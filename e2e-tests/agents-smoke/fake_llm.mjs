// Fake OpenAI-compatible LLM for the Agents smoke test. Zero dependencies.
// Env: FAKE_LLM_PORT (default 18080), FAKE_LLM_QUERY (default SMOKE), FAKE_LLM_LOG (default out/fake_llm.jsonl).
// POST /v1/chat/completions is always answered as an SSE stream:
//   no tool message in the request yet -> a search_issues tool call;
//   a tool message present            -> a plain reply that echoes the tool result text.
import {appendFileSync, mkdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.FAKE_LLM_PORT || 18080);
const query = process.env.FAKE_LLM_QUERY || 'SMOKE';
const logFile = process.env.FAKE_LLM_LOG || join(here, 'out', 'fake_llm.jsonl');
mkdirSync(dirname(logFile), {recursive: true});

const text = (c) => {
    if (typeof c === 'string') {
        return c;
    }
    if (Array.isArray(c)) {
        return c.map((p) => (typeof p === 'string' ? p : p?.text ?? '')).join('');
    }
    return c == null ? '' : JSON.stringify(c);
};

const send = (res, delta, finish) => {
    const chunk = {id: 'chatcmpl-fake', object: 'chat.completion.chunk', model: 'fake-model', choices: [{index: 0, delta, finish_reason: finish ?? null}]};
    res.write(`data: ${JSON.stringify(chunk)}\n\n`);
};

createServer((req, res) => {
    if (req.method === 'GET' && req.url.startsWith('/v1/models')) {
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({data: [{id: 'fake-model'}]}));
        return;
    }
    if (req.method !== 'POST' || !req.url.startsWith('/v1/chat/completions')) {
        res.writeHead(404).end();
        return;
    }
    let raw = '';
    req.on('data', (d) => {
        raw += d;
    });
    req.on('end', () => {
        let body = {};
        try {
            body = JSON.parse(raw);
        } catch {}
        appendFileSync(logFile, JSON.stringify({ts: new Date().toISOString(), body}) + '\n');
        const msgs = Array.isArray(body.messages) ? body.messages : [];
        const toolMsgs = msgs.filter((m) => m.role === 'tool');
        res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive'});
        if (toolMsgs.length === 0) {
            send(res, {role: 'assistant', tool_calls: [{index: 0, id: 'call_1', type: 'function', function: {name: 'search_issues', arguments: JSON.stringify({query})}}]});
            send(res, {}, 'tool_calls');
        } else {
            const result = toolMsgs.map((m) => text(m.content)).join('\n');
            send(res, {role: 'assistant', content: 'SMOKE-REPLY: '});
            send(res, {content: `Tool result: ${result}`});
            send(res, {}, 'stop');
        }
        res.write('data: [DONE]\n\n');
        res.end();
    });
}).listen(port, '127.0.0.1', () => console.log(`fake llm on 127.0.0.1:${port}, log ${logFile}`));
