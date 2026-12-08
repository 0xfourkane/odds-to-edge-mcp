/**
 * MCP over Streamable HTTP, stateless: each POST request to /mcp carries one JSON-RPC message or a list of them,
 * the response comes as JSON. No SSE, no sessions, no authentication.
 * Supported: initialize, ping, tools/list, tools/call; notifications are acknowledged with 202.
 *
 * Without zod: parameters are described by a small schema (Param), from which both the JSON Schema for tools/list
 * and the input validation are derived.
 */

export const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;
export const SERVER_NAME = 'odds-to-edge';
export { SERVER_VERSION } from '../version.ts';
import { SERVER_VERSION } from '../version.ts';
/** Same icons as in server.json (entries in MCP registries). */
export const SERVER_ICONS = [
  { src: 'https://oddstoedge.com/icon-512.png', mimeType: 'image/png', sizes: ['512x512'] },
  { src: 'https://oddstoedge.com/favicon.svg', mimeType: 'image/svg+xml', sizes: ['any'] },
];

export type Param =
  | { type: 'number'; description: string; min?: number; max?: number; exclusiveMin?: boolean; exclusiveMax?: boolean; integer?: boolean; optional?: boolean }
  | { type: 'string'; description: string; enum?: readonly string[]; optional?: boolean; maxLength?: number };

export type Params = Record<string, Param>;

/** Inputs per the schema: numbers as number, text as string, missing optional values undefined. */
export type Input<P extends Params> = {
  [K in keyof P]: P[K] extends { type: 'number' } ? (P[K] extends { optional: true } ? number | undefined : number) : P[K] extends { optional: true } ? string | undefined : string;
};

/** What a tool receives from outside: Monte Carlo runs via the MCP_SIM binding, if present. */
export interface ToolContext {
  simulator?: import('./simulation.ts').McSimulator;
  /** Skip the result cache (stdio: every call computes). */
  noCache?: boolean;
}

export interface Tool<P extends Params = Params> {
  name: string;
  title: string;
  description: string;
  params: P;
  run: (input: Input<P>, ctx: ToolContext) => Promise<object>;
}

/** Error meant for the model to read (invalid link, closed market), instead of a protocol error. */
export class ToolError extends Error {
  override name = 'ToolError';
}

/** Helper so that TypeScript infers the input types per tool. */
export function defineTool<P extends Params>(tool: Tool<P>): Tool {
  return tool as unknown as Tool;
}

export function jsonSchema(params: Params): object {
  const properties: Record<string, object> = {};
  const required: string[] = [];
  for (const [key, p] of Object.entries(params)) {
    if (p.type === 'number') {
      properties[key] = {
        type: p.integer ? 'integer' : 'number',
        description: p.description,
        ...(p.min !== undefined ? (p.exclusiveMin ? { exclusiveMinimum: p.min } : { minimum: p.min }) : {}),
        ...(p.max !== undefined ? (p.exclusiveMax ? { exclusiveMaximum: p.max } : { maximum: p.max }) : {}),
      };
    } else {
      properties[key] = { type: 'string', description: p.description, ...(p.enum ? { enum: [...p.enum] } : {}) };
    }
    if (!p.optional) required.push(key);
  }
  return { type: 'object', properties, required, additionalProperties: false };
}

/** Validates the arguments; returns the input or a list of readable errors. */
export function validate(params: Params, args: unknown): { ok: true; input: Record<string, unknown> } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const input: Record<string, unknown> = {};
  const raw = args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
  for (const key of Object.keys(raw)) if (!(key in params)) errors.push(`${key}: unknown parameter`);
  for (const [key, p] of Object.entries(params)) {
    let v = raw[key];
    if (v === undefined || v === null || v === '') {
      if (!p.optional) errors.push(`${key}: required`);
      continue;
    }
    if (p.type === 'number') {
      // Some clients send numbers as text ("41"); accept that, and a comma as decimal separator too.
      if (typeof v === 'string' && v.trim() !== '') v = Number(v.trim().replace(',', '.'));
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        errors.push(`${key}: must be a number`);
        continue;
      }
      if (p.integer && !Number.isInteger(v)) errors.push(`${key}: must be a whole number`);
      if (p.min !== undefined && (p.exclusiveMin ? v <= p.min : v < p.min)) errors.push(`${key}: must be ${p.exclusiveMin ? 'greater than' : 'at least'} ${p.min}`);
      if (p.max !== undefined && (p.exclusiveMax ? v >= p.max : v > p.max)) errors.push(`${key}: must be ${p.exclusiveMax ? 'less than' : 'at most'} ${p.max}`);
      input[key] = v;
    } else {
      if (typeof v !== 'string') {
        errors.push(`${key}: must be a string`);
        continue;
      }
      const s = v.trim();
      if (p.enum && !p.enum.includes(s.toLowerCase())) {
        errors.push(`${key}: must be one of ${p.enum.join(', ')}`);
        continue;
      }
      if (p.maxLength && s.length > p.maxLength) errors.push(`${key}: too long`);
      input[key] = p.enum ? s.toLowerCase() : s;
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, input };
}

type RpcRequest = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: Record<string, unknown> };

const rpcError = (id: RpcRequest['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

export const INSTRUCTIONS = [
  'Calculators for prediction market traders by Odds to Edge (oddstoedge.com), for Polymarket and Kalshi.',
  'analyze_market and find_arbitrage read live prices from the public Polymarket and Kalshi APIs; the other tools calculate from the numbers you pass.',
  'Prices are in cents (41 means 41¢ = $0.41) and probabilities in percent (45 means 45%).',
  'Every result has a link to the matching calculator on oddstoedge.com with the inputs filled in; show it to the user.',
  'Results are for information and education only, not financial advice.',
].join(' ');

export function toolList(tools: Tool[]) {
  return tools.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: jsonSchema(t.params),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: t.name === 'analyze_market' || t.name === 'find_arbitrage' },
  }));
}

export type CallInfo = { tool: string };

export interface CallOptions {
  /** Called for every valid tool name (e.g. for usage counting). */
  onCall?: (info: CallInfo) => void;
  /** Custom limit per tool: returns a message if the call has to wait, otherwise null. */
  gate?: (tool: string) => Promise<string | null>;
  context?: ToolContext;
}

const textResult = (text: string, isError = false) => ({ result: { content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) } });

async function callTool(tools: Tool[], params: Record<string, unknown> | undefined, opts: CallOptions) {
  const tool = tools.find((t) => t.name === params?.name);
  if (!tool) return { error: { code: -32602, message: `Unknown tool: ${String(params?.name)}` } };
  opts.onCall?.({ tool: tool.name });
  const checked = validate(tool.params, params?.arguments ?? {});
  if (!checked.ok) return textResult(`Invalid input: ${checked.errors.join('; ')}`, true);
  const wait = await opts.gate?.(tool.name);
  if (wait) return textResult(wait, true);
  try {
    const out = await tool.run(checked.input as never, opts.context ?? {});
    return { result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out } };
  } catch (e) {
    if (e instanceof ToolError) return { result: { content: [{ type: 'text', text: e.message }], isError: true } };
    console.error('MCP: tool failed', tool.name, (e as Error).message);
    return { result: { content: [{ type: 'text', text: 'The tool failed unexpectedly. Please try again in a moment.' }], isError: true } };
  }
}

/** Answers one JSON-RPC message; null for notifications (no response). */
export async function handleMessage(tools: Tool[], msg: unknown, opts: CallOptions = {}): Promise<object | null> {
  const req = msg as RpcRequest;
  if (!req || typeof req !== 'object' || req.jsonrpc !== '2.0' || typeof req.method !== 'string') return rpcError(null, -32600, 'Invalid request');
  if (req.id === undefined) return null;
  switch (req.method) {
    case 'initialize': {
      const asked = String(req.params?.protocolVersion ?? '');
      const version = (SUPPORTED_VERSIONS as readonly string[]).includes(asked) ? asked : SUPPORTED_VERSIONS[0];
      return {
        jsonrpc: '2.0',
        id: req.id,
        result: {
          protocolVersion: version,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: SERVER_NAME, title: 'Odds to Edge', version: SERVER_VERSION, websiteUrl: 'https://oddstoedge.com/en/tools/mcp/', icons: SERVER_ICONS },
          instructions: INSTRUCTIONS,
        },
      };
    }
    case 'ping':
      return { jsonrpc: '2.0', id: req.id, result: {} };
    case 'tools/list':
      return { jsonrpc: '2.0', id: req.id, result: { tools: toolList(tools) } };
    case 'tools/call': {
      const r = await callTool(tools, req.params, opts);
      return 'error' in r ? rpcError(req.id, r.error!.code, r.error!.message) : { jsonrpc: '2.0', id: req.id, result: r.result };
    }
    default:
      return rpcError(req.id, -32601, `Method not found: ${req.method}`);
  }
}

export { rpcError };
