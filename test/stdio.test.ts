/**
 * The stdio entry as users run it: `node dist/stdio.js`, messages on stdin, answers on stdout. Runs the compiled file,
 * so `npm run compile` must have run after a change to src/.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SERVER_VERSION, TOOL_NAMES } from '../src/index.ts';

const ENTRY = fileURLToPath(new URL('../dist/stdio.js', import.meta.url).href);

/** Sends the lines, closes stdin and returns every stdout line parsed as JSON, plus stderr. */
function run(lines: string[]): Promise<{ answers: any[]; stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ENTRY], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => {
      try {
        const answers = stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l));
        resolve({ answers, stdout, stderr, code });
      } catch (e) {
        reject(e);
      }
    });
    child.stdin.end(lines.map((l) => `${l}\n`).join(''));
  });
}

const msg = (id: number | undefined, method: string, params?: unknown) => JSON.stringify({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), method, ...(params ? { params } : {}) });
const byId = (answers: any[], id: number) => answers.find((a) => a.id === id);

describe('stdio', () => {
  it('initialize, tools/list and tools/call over stdin/stdout', async () => {
    const { answers, code } = await run([
      msg(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }),
      msg(undefined, 'notifications/initialized'),
      msg(2, 'tools/list'),
      msg(3, 'tools/call', { name: 'fee_calculator', arguments: { platform: 'kalshi', price: 41, size: 100 } }),
    ]);
    expect(code).toBe(0);
    expect(answers).toHaveLength(3); // no answer to the notification
    expect(byId(answers, 1).result.serverInfo.version).toBe(SERVER_VERSION);
    expect(byId(answers, 1).result.protocolVersion).toBe('2025-06-18');
    expect(byId(answers, 2).result.tools.map((t: { name: string }) => t.name)).toEqual([...TOOL_NAMES]);
    const call = byId(answers, 3).result;
    expect(call.isError).toBeFalsy();
    expect(call.structuredContent).toBeDefined();
  });

  it('Monte Carlo in the process with the same cap, no rate limit', async () => {
    const args = { bankroll: 1000, trades: 1000, price: 41, estimate: 45, rule: 'pct', stake: 2, simulations: 1000 };
    const lines = Array.from({ length: 12 }, (_, i) => msg(i + 1, 'tools/call', { name: 'monte_carlo', arguments: args }));
    const { answers } = await run(lines);
    expect(answers).toHaveLength(12); // more than the 10 per minute of the remote server
    for (const a of answers) {
      expect(a.result.isError).toBeFalsy();
      expect(a.result.structuredContent.runs).toBe(400); // 1000 runs × 1000 trades cut to 400,000
    }
  }, 30_000);

  it('invalid JSON: parse error, stdout carries only protocol messages', async () => {
    const { answers, stdout } = await run(['not json', msg(1, 'ping')]);
    expect(byId(answers, 1).result).toEqual({});
    expect(answers.find((a) => a.id === null).error.code).toBe(-32700);
    for (const line of stdout.split('\n').filter(Boolean)) expect(JSON.parse(line).jsonrpc).toBe('2.0');
  });
});
