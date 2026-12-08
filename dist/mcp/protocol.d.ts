/**
 * MCP over Streamable HTTP, stateless: each POST request to /mcp carries one JSON-RPC message or a list of them,
 * the response comes as JSON. No SSE, no sessions, no authentication.
 * Supported: initialize, ping, tools/list, tools/call; notifications are acknowledged with 202.
 *
 * Without zod: parameters are described by a small schema (Param), from which both the JSON Schema for tools/list
 * and the input validation are derived.
 */
export declare const SUPPORTED_VERSIONS: readonly ["2025-11-25", "2025-06-18", "2025-03-26"];
export declare const SERVER_NAME = "odds-to-edge";
export { SERVER_VERSION } from '../version.ts';
/** Same icons as in server.json (entries in MCP registries). */
export declare const SERVER_ICONS: {
    src: string;
    mimeType: string;
    sizes: string[];
}[];
export type Param = {
    type: 'number';
    description: string;
    min?: number;
    max?: number;
    exclusiveMin?: boolean;
    exclusiveMax?: boolean;
    integer?: boolean;
    optional?: boolean;
} | {
    type: 'string';
    description: string;
    enum?: readonly string[];
    optional?: boolean;
    maxLength?: number;
};
export type Params = Record<string, Param>;
/** Inputs per the schema: numbers as number, text as string, missing optional values undefined. */
export type Input<P extends Params> = {
    [K in keyof P]: P[K] extends {
        type: 'number';
    } ? (P[K] extends {
        optional: true;
    } ? number | undefined : number) : P[K] extends {
        optional: true;
    } ? string | undefined : string;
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
export declare class ToolError extends Error {
    name: string;
}
/** Helper so that TypeScript infers the input types per tool. */
export declare function defineTool<P extends Params>(tool: Tool<P>): Tool;
export declare function jsonSchema(params: Params): object;
/** Validates the arguments; returns the input or a list of readable errors. */
export declare function validate(params: Params, args: unknown): {
    ok: true;
    input: Record<string, unknown>;
} | {
    ok: false;
    errors: string[];
};
type RpcRequest = {
    jsonrpc: '2.0';
    id?: string | number | null;
    method: string;
    params?: Record<string, unknown>;
};
declare const rpcError: (id: RpcRequest["id"], code: number, message: string) => {
    jsonrpc: string;
    id: string | number | null;
    error: {
        code: number;
        message: string;
    };
};
export declare const INSTRUCTIONS: string;
export declare function toolList(tools: Tool[]): {
    name: string;
    title: string;
    description: string;
    inputSchema: object;
    annotations: {
        readOnlyHint: boolean;
        destructiveHint: boolean;
        openWorldHint: boolean;
    };
}[];
export type CallInfo = {
    tool: string;
};
export interface CallOptions {
    /** Called for every valid tool name (e.g. for usage counting). */
    onCall?: (info: CallInfo) => void;
    /** Custom limit per tool: returns a message if the call has to wait, otherwise null. */
    gate?: (tool: string) => Promise<string | null>;
    context?: ToolContext;
}
/** Answers one JSON-RPC message; null for notifications (no response). */
export declare function handleMessage(tools: Tool[], msg: unknown, opts?: CallOptions): Promise<object | null>;
export { rpcError };
