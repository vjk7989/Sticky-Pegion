// Fake OpenAI-compatible LLM for the Agents smoke test. Zero dependencies.
// Env: FAKE_LLM_PORT (default 18080), FAKE_LLM_QUERY (default SMOKE), FAKE_LLM_LOG (default out/fake_llm.jsonl).
// POST /v1/chat/completions is always answered as an SSE stream:
//   no tool message yet and load_tool is offered -> load_tool {name:"search_issues"} (Agents loads tools lazily);
//   load_tool result loaded:false with matches -> load_tool again with the first match ending in search_issues (namespaced name);
//   load_tool result loaded:true -> a call to the result's (namespaced) tool name with the query;
//   no tool message yet and no load_tool -> a plain search_issues call;
//   any other tool result, 3 load_tool calls, or an unusable load result -> a plain reply echoing the latest tool result (no loops).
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
        const loadIds = new Set(msgs.flatMap((m) => m.tool_calls ?? []).filter((c) => c.function?.name === 'load_tool').map((c) => c.id));
        const results = toolMsgs.filter((m) => !loadIds.has(m.tool_call_id));
        const call = (id, name, args) => {
            send(res, {role: 'assistant', tool_calls: [{index: 0, id, type: 'function', function: {name, arguments: JSON.stringify(args)}}]});
            send(res, {}, 'tool_calls');
        };
        const loads = toolMsgs.filter((m) => loadIds.has(m.tool_call_id));
        let loadRes = {};
        try {
            loadRes = JSON.parse(text(loads[loads.length - 1]?.content));
        } catch {}
        const next = loadRes.loaded === true ? {name: loadRes.name ?? 'search_issues'} : (loadRes.matches ?? []).find((x) => x.name?.endsWith('search_issues'));
        if (results.length > 0 || loadIds.size >= 3 || (loads.length > 0 && !next)) {
            send(res, {role: 'assistant', content: 'SMOKE-REPLY: '});
            send(res, {content: `Tool result: ${text(toolMsgs[toolMsgs.length - 1].content)}`});
            send(res, {}, 'stop');
        } else if (loads.length > 0 && loadRes.loaded === true) {
            call('call_1', next.name, {query});
        } else if (loads.length > 0) {
            call(`call_load${loadIds.size + 1}`, 'load_tool', {name: next.name});
        } else if ((body.tools ?? []).some((t) => t.function?.name === 'load_tool')) {
            call('call_load', 'load_tool', {name: 'search_issues'});
        } else {
            call('call_1', 'search_issues', {query});
        }
        res.write('data: [DONE]\n\n');
        res.end();
    });
}).listen(port, '127.0.0.1', () => console.log(`fake llm on 127.0.0.1:${port}, log ${logFile}`));
