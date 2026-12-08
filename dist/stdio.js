#!/usr/bin/env node
/**
 * MCP over stdio for local use (Claude Desktop, Cursor, ...): `npx -y github:0xfourkane/odds-to-edge-mcp`.
 *
 * - JSON-RPC, one message per line on stdin, one answer per line on stdout. Nothing else goes to stdout: logs go to
 *   stderr.
 * - The same eight tools as https://oddstoedge.com/mcp. No Cloudflare bindings: Monte Carlo runs in this process with
 *   the same limit per call (runs × trades at most 400,000); no rate limit, no result cache.
 * - No runtime dependencies: Node.js 22 or later (fetch and Web Crypto are built in).
 */
import { handleMessage, rpcError } from "./mcp/protocol.js";
import { TOOLS } from "./mcp/tools.js";
// Keep stdout for protocol messages only.
const toStderr = (...args) => console.error(...args);
console.log = toStderr;
console.info = toStderr;
console.warn = toStderr;
console.debug = toStderr;
const opts = { context: { noCache: true } };
function send(message) {
    process.stdout.write(`${JSON.stringify(message)}\n`);
}
async function answer(line) {
    let msg;
    try {
        msg = JSON.parse(line);
    }
    catch {
        send(rpcError(null, -32700, 'Parse error: line is not valid JSON'));
        return;
    }
    if (Array.isArray(msg)) {
        if (msg.length === 0)
            return send(rpcError(null, -32600, 'Invalid request: empty batch'));
        const answers = (await Promise.all(msg.map((m) => handleMessage(TOOLS, m, opts)))).filter(Boolean);
        if (answers.length)
            send(answers);
        return;
    }
    const reply = await handleMessage(TOOLS, msg, opts);
    if (reply)
        send(reply);
}
const pending = new Set();
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line)
            continue;
        const p = answer(line).catch((e) => console.error('MCP: stdio message failed', e.message));
        pending.add(p);
        void p.finally(() => pending.delete(p));
    }
});
process.stdin.on('end', async () => {
    if (buffer.trim())
        await answer(buffer.trim());
    await Promise.all(pending);
});
