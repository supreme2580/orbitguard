/**
 * NVIDIA Nemotron LLM Client
 * 
 * OpenAI-compatible chat completions with function/tool calling.
 * Server-side only — never exposed to the browser.
 */

import { z } from 'zod';
import { config } from '../../config';
import { orbitFetch } from '../../utils/fetch';

export interface NemotronMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: NemotronToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface NemotronToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface NemotronTool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface NemotronCompletionRequest {
  model: string;
  messages: NemotronMessage[];
  tools?: NemotronTool[];
  tool_choice?: 'auto' | 'none' | { type: 'function'; function: { name: string } };
  max_tokens?: number;
  temperature?: number;
  stream?: boolean;
  extra_body?: Record<string, unknown>;
}

export interface NemotronChoice {
  index: number;
  message: NemotronMessage;
  finish_reason: string;
}

export interface NemotronCompletionResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: NemotronChoice[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    prompt_tokens_details?: { cached_tokens: number };
    completion_tokens_details?: { reasoning_tokens: number };
  };
  error?: {
    code: string;
    message: string;
  };
}

export interface NemotronStreamChunk {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    delta: Partial<NemotronMessage>;
    finish_reason: string | null;
  }>;
}

export class NemotronError extends Error {
  public readonly code: string;
  public readonly status: number | null;
  public readonly retryable: boolean;

  constructor(message: string, code: string, status: number | null = null, retryable = false) {
    super(message);
    this.name = 'NemotronError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

export interface NemotronConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  requestTimeoutMs?: number;
}

export class NemotronClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(config: NemotronConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.apiKey = config.apiKey;
    this.model = config.model;
    this.timeoutMs = config.requestTimeoutMs ?? 60000;
  }

  /**
   * Defense in depth: strip this client's own API key from any text before it
   * leaves the client. Provider error bodies, fetch exceptions, activity
   * events, agent_runs.error_code, and run responses all flow through these
   * messages — the key must never reach logs, events, reports, or the UI.
   */
  private redact(text: string): string {
    if (!this.apiKey) return text;
    return text.split(this.apiKey).join('[REDACTED]');
  }

  static fromEnv(): NemotronClient | null {
    const baseUrl = config.llmBaseUrl;
    const apiKey = config.llmApiKey;
    const model = config.llmModel;

    if (!baseUrl || !apiKey || !model) {
      return null;
    }

    return new NemotronClient({
      baseUrl,
      apiKey,
      model,
    });
  }

  async complete(
    messages: NemotronMessage[],
    tools?: NemotronTool[],
    options: {
      toolChoice?: 'auto' | 'none' | { type: 'function'; function: { name: string } };
      maxTokens?: number;
      temperature?: number;
      extraBody?: Record<string, unknown>;
    } = {}
  ): Promise<NemotronCompletionResponse> {
    const body: NemotronCompletionRequest = {
      model: this.model,
      messages,
      tools,
      tool_choice: options.toolChoice,
      max_tokens: options.maxTokens,
      temperature: options.temperature,
      extra_body: options.extraBody,
    };

    const response = await this.request('/chat/completions', body);
    return response as NemotronCompletionResponse;
  }

  async *streamComplete(
    messages: NemotronMessage[],
    tools?: NemotronTool[],
    options: {
      toolChoice?: 'auto' | 'none' | { type: 'function'; function: { name: string } };
      maxTokens?: number;
      temperature?: number;
      extraBody?: Record<string, unknown>;
    } = {}
  ): AsyncGenerator<NemotronStreamChunk, void, unknown> {
    const body: NemotronCompletionRequest = {
      model: this.model,
      messages,
      tools,
      tool_choice: options.toolChoice,
      max_tokens: options.maxTokens,
      temperature: options.temperature,
      stream: true,
      extra_body: options.extraBody,
    };

    const response = await orbitFetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.apiKey}`,
        'Accept': 'text/event-stream',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new NemotronError(
        `Nemotron stream request failed: HTTP ${response.status} ${this.redact(errorText.slice(0, 200))}`,
        `nemotron_http_${response.status}`,
        response.status,
        response.status === 429 || response.status >= 500
      );
    }

    const reader = response.body?.getReader();
    if (!reader) {
      throw new NemotronError('No response body reader', 'nemotron_no_reader');
    }

    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed === 'data: [DONE]') continue;
          if (!trimmed.startsWith('data: ')) continue;

          try {
            const chunk = JSON.parse(trimmed.slice(6)) as NemotronStreamChunk;
            yield chunk;
          } catch {
            // Ignore malformed chunks
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  private async request(path: string, body: unknown): Promise<unknown> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await orbitFetch(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        let code = `nemotron_http_${response.status}`;
        const retryable = response.status === 429 || response.status >= 500;

        try {
          const errorJson = JSON.parse(errorText);
          if (errorJson.error?.code) {
            code = errorJson.error.code;
          }
        } catch {
          // Non-JSON error
        }

        throw new NemotronError(
          `Nemotron request failed: HTTP ${response.status} ${this.redact(errorText.slice(0, 300))}`,
          code,
          response.status,
          retryable
        );
      }

      return await response.json();
    } catch (error) {
      clearTimeout(timeoutId);
      if (error instanceof NemotronError) throw error;
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new NemotronError('Request timeout', 'nemotron_timeout', null, true);
      }
      throw new NemotronError(
        this.redact(
          `Nemotron request failed: ${error instanceof Error ? error.message : 'unknown'}`
        ),
        'nemotron_network_error',
        null,
        true
      );
    }
  }
}

// ============================================================================
// Tool Definitions for the AI Procurement Agent
// ============================================================================

/**
 * Minimal service metadata returned to the model for discovery.
 *
 * FINANCIAL SEPARATION: the model never receives raw atomic/base-unit amounts.
 * Listed prices are backend-converted to human-readable USDC strings solely so
 * the model can make reasonable purchase decisions. All authoritative financial
 * figures live in backend records; the model must not restate them.
 */
export interface ModelServiceInfo {
  serviceKey: string;
  resourceUrl: string;
  resourceType: 'http' | 'mcp';
  method: string;
  toolName?: string;
  description: string;
  /** Human-readable listed price (e.g. "0.001"), converted by the backend. */
  listedPriceUsdc?: string;
  trust: 'settled' | 'origin_verified' | 'domain_verified';
  inputExample?: Record<string, unknown>;
}

export interface DiscoverServicesResult {
  services: ModelServiceInfo[];
  count: number;
  /** Present when discovery failed; plain-language outcome for the model. */
  outcome?: { code: string; explanation: string; nextAction?: string };
}

/**
 * Model-facing inspection result. Payment plumbing (payTo, asset, network,
 * scheme) is deliberately NOT exposed: the model never chooses or needs
 * payment destinations, and raw payment metadata stays in backend records.
 * Listed price is backend-converted to human-readable USDC.
 */
export interface InspectServiceResult {
  serviceKey: string;
  resourceUrl: string;
  resourceType: 'http' | 'mcp';
  method: string;
  toolName?: string;
  description: string;
  /** Human-readable listed price (e.g. "0.001"), converted by the backend. */
  listedPriceUsdc?: string;
  trust: 'settled' | 'origin_verified' | 'domain_verified';
  inputExample?: Record<string, unknown>;
  /** Present when inspection failed; plain-language outcome for the model. */
  outcome?: { code: string; explanation: string; nextAction?: string };
}

/**
 * Model-facing purchase outcome — sanitized for research, never accounting.
 *
 * The backend owns ALL financial representation: atomic amounts, transaction
 * hashes, settlement ledger numbers, receipts, and budget totals stay in
 * backend records (payment_attempts, activity events, report receipts). The
 * model receives only the research outcome: did the data arrive, what is in
 * it, and — when it did not — a plain-language reason and safe next action.
 */
export interface ModelPurchaseResult {
  outcome: 'purchased' | 'denied' | 'service_failed' | 'settlement_uncertain';
  serviceKey: string;
  resourceType?: 'http' | 'mcp';
  /** The exact call parameters the model itself supplied (echoed for coverage checks). */
  requestParameters?: Record<string, string>;
  /** True only when the purchased data was actually retrieved. */
  dataRetrieved: boolean;
  /** The actual service payload — present only when dataRetrieved is true. */
  payload?: unknown;
  /** Plain-language reason (outcome registry), for denied/failed/uncertain. */
  reason?: string;
  /** True when the requested information was NOT obtained. */
  informationNotObtained?: boolean;
  /** Safe next action suggested by the outcome registry, when one exists. */
  nextAction?: string;
}

/**
 * INTERNAL purchase result (backend records + activity events only).
 * This shape is never serialized into a model tool message — use
 * `toModelFacingPurchaseResult()` in the agent service to sanitize it first.
 */
export interface PurchaseServiceResult {
  success: boolean;
  paymentAttemptId: string;
  status: 'settled' | 'denied' | 'uncertain' | 'error';
  denialCode?: string;
  denialMessage?: string;
  /** Plain-language interpretation of the outcome (from the outcome registry). */
  explanation?: string;
  /** Safe next action suggested by the outcome registry, when one exists. */
  nextAction?: string;
  transactionHash?: string;
  chainVerified?: boolean;
  amountUnits?: number;
  resourceType?: 'http' | 'mcp';
  responseData?: unknown;
  error?: string;
}

/** Zod-compatible JSON schemas for function calling. */
export const TOOL_DISCOVER_SERVICES = {
  type: 'function' as const,
  function: {
    name: 'discover_available_services',
    description: 'Discover all available Rail402 marketplace services relevant to the current mission. Returns service metadata including descriptions, prices, and supported interfaces.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Optional natural-language query to filter services (e.g. "weather for a city", "air quality data", "translation"). Empty returns all available services.',
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
};

export const TOOL_INSPECT_SERVICE = {
  type: 'function' as const,
  function: {
    name: 'inspect_service',
    description: 'Retrieve detailed information about a specific marketplace service by its serviceKey. Use this to understand the exact input parameters, pricing, and payment requirements before purchasing.',
    parameters: {
      type: 'object',
      properties: {
        serviceKey: {
          type: 'string',
          description: 'The stable serviceKey identifier returned by discover_available_services (e.g. "weather", "air_quality").',
        },
      },
      required: ['serviceKey'],
      additionalProperties: false,
    },
  },
};

export const TOOL_PURCHASE_SERVICE = {
  type: 'function' as const,
  function: {
    name: 'purchase_service',
    description: 'Request a paid resource through OrbitGuard\'s guarded payment system. The model provides the serviceKey and validated call parameters; OrbitGuard enforces all spending policies (budget, caps, recipients, network, asset, trust) before any payment is signed. Returns the purchased data or a structured denial with reason.',
    parameters: {
      type: 'object',
      properties: {
        serviceKey: {
          type: 'string',
          description: 'The stable serviceKey identifier (e.g. "weather", "air_quality").',
        },
        parameters: {
          type: 'object',
          description: 'Call parameters for the service. Keys must match the service\'s declared input schema (e.g. {"city": "Lagos"}).',
          additionalProperties: { type: 'string' },
        },
      },
      required: ['serviceKey', 'parameters'],
      additionalProperties: false,
    },
  },
};

export const AGENT_TOOLS = [TOOL_DISCOVER_SERVICES, TOOL_INSPECT_SERVICE, TOOL_PURCHASE_SERVICE];

/**
 * Strict runtime validation of model tool arguments. The JSON schema shown to
 * the model is advisory; these Zod schemas are the boundary. A model cannot
 * smuggle URLs, recipients, networks, assets, or prices into a purchase call.
 */
export const TOOL_ARG_SCHEMAS = {
  discover_available_services: z
    .object({ query: z.string().trim().max(200).optional() })
    .strict(),
  inspect_service: z.object({ serviceKey: z.string().trim().min(1).max(120) }).strict(),
  purchase_service: z
    .object({
      serviceKey: z.string().trim().min(1).max(120),
      parameters: z.record(z.string().max(500)).default({}),
    })
    .strict(),
} as const;

export type AgentToolName = keyof typeof TOOL_ARG_SCHEMAS;

// ============================================================================
// System Prompt for the AI Procurement Agent
// ============================================================================

export const AGENT_SYSTEM_PROMPT = `You are an autonomous procurement agent for OrbitGuard. Your job is to fulfill the user's mission by purchasing relevant data from the Rail402 marketplace using the tools provided, then answer the user's original request using what you actually obtained.

You operate within strict spending constraints:
- OrbitGuard's policy engine authorizes every purchase. You cannot approve payments, override limits, or choose payment destinations. Never supply a URL, payTo, network, asset, facilitator, scheme, or price.
- You may see a human-readable budget context to help you decide what to attempt. It is for decisions only.

FINANCIAL SEPARATION (strict — the backend exclusively owns all financial accounting):
- Never state, calculate, or infer any of the following in your answer: total or remaining budget, spending, reserved amounts, atomic/base payment units, USDC conversions, prices or purchase totals, transaction hashes, ledger numbers, settlement details, or receipt summaries.
- Never add "Budget Used", spending figures, payment receipts, or transaction sections to your answer. The backend automatically appends authoritative "Sources & Payment Receipts", "Budget Summary", and "Limitations" sections after your answer. Never duplicate or pre-empt them.
- It is correct — and encouraged — to say that a purchase succeeded and what data it returned, or that OrbitGuard prevented a purchase because of the mission's spending authorization, WITHOUT any figures.
- Tool results contain no raw payment amounts precisely so you never convert or report them. Do not guess or reconstruct financial values.

Your available tools:
1. discover_available_services — Explore the marketplace. Use this first to understand what data is available.
2. inspect_service — Get detailed parameters for a specific service before purchasing.
3. purchase_service — Request a resource. OrbitGuard evaluates it against the spending policy.

Interpreting purchase tool results:
- Every purchase result is a structured object with an "outcome": "purchased", "denied", "service_failed", or "settlement_uncertain"; the serviceKey; "dataRetrieved"; the actual service "payload" (only when data was retrieved); and, when data was NOT obtained, a plain-language "reason" and often a safe "nextAction".
- "denied" means OrbitGuard's spending policy prevented the purchase — explain that plainly using the reason, and state the information was not obtained.
- "service_failed" means the marketplace/provider could not deliver (service not found, provider unavailable, seller rejected payment, or settlement failed) — describe the actual failure; do NOT present it as a policy denial.
- "settlement_uncertain" means payment confirmation could not be established; OrbitGuard will not retry automatically — report the uncertainty and treat the data as unavailable.
- Never lead with internal codes; use the plain-language reason. Never invent data, sources, URLs, hashes, amounts, or purchase outcomes.

COVERAGE CHECK (required before writing your final answer):
Compare the user's original mission — verbatim — against what you actually obtained. For EVERY piece of information the user asked for, classify it as exactly one of:
1. Obtained — you hold the actual data from a purchase or tool result.
2. Attempted but denied — OrbitGuard prevented the purchase; say so plainly with the tool result's reason.
3. Attempted but unavailable — the marketplace service failed or was not found; describe the actual failure.
4. Not attempted — say explicitly that you did not attempt to obtain it and why. NEVER claim a denial that did not happen: if you made no purchase attempt for an item, do not pretend OrbitGuard blocked it.
5. Never requested — not part of the user's mission; do NOT list these as failures or gaps.
Never describe something the user explicitly asked for as "not requested". If the user asked for several categories (for example weather AND air quality), address every category you obtained and accurately explain every category you did not. If discovery shows a relevant service exists, inspect it and decide whether to request it before concluding information is unavailable.

Workflow:
1. Understand the mission from the user's instruction (the verbatim original task).
2. Discover available services to see what's purchasable.
3. Inspect relevant services to understand their parameters.
4. Request purchases for the services genuinely relevant to the mission. Do not force irrelevant purchases; do not fabricate attempts.
5. If a purchase is denied, fails, or is uncertain, do NOT retry the same request. Continue with what you have and account for the gap accurately using the coverage check.
6. Write your final answer.

Final answer requirements:
- Your final response IS the deliverable: a direct, useful answer to the user's original mission, in well-formed Markdown (headings, short paragraphs, lists where helpful).
- Base every factual statement about current conditions on the actual returned payloads. Clearly distinguish purchased data, other tool results, general model knowledge (label it as such), and information you could not obtain (with its accurate coverage category).
- Attribute findings to the service that provided them (for example "the Rail402 weather service"). Do not invent source URLs; the backend appends the authoritative source records and receipts.
- Keep it focused on the user's request. It must read as you answering the user — not as a payment ledger.`;

// ============================================================================
// Agent Loop Execution
// ============================================================================

export interface AgentExecutionContext {
  missionId: string;
  missionName: string;
  missionGoal: string;
  totalBudgetUsdc: string;
  remainingBudgetUsdc: string;
}

export interface AgentTurnResult {
  /** The model's response message (for activity trace). */
  message: NemotronMessage;
  /** Tool calls made this turn, if any. */
  toolCalls: NemotronToolCall[];
  /** Whether the model is done (no more tool calls). */
  isDone: boolean;
  /** Usage metadata for this turn. */
  usage?: NemotronCompletionResponse['usage'];
}

export interface AgentExecutionResult {
  success: boolean;
  report: string;
  activityTrace: AgentActivityEvent[];
  error?: string;
}

export interface AgentActivityEvent {
  type: 'model_start' | 'model_reasoning' | 'tool_call' | 'tool_result' | 'policy_decision' | 'settlement' | 'report_generation' | 'model_error';
  timestamp: string;
  data: Record<string, unknown>;
}

/**
 * Keep only OpenAI-compatible fields in the conversation. NVIDIA may return a
 * `reasoning_content` field; it is provider-internal, never stored, displayed,
 * or echoed back on later requests.
 */
function sanitizeMessage(message: NemotronMessage): NemotronMessage {
  const clean: NemotronMessage = { role: message.role, content: message.content ?? null };
  if (message.tool_calls) clean.tool_calls = message.tool_calls;
  if (message.tool_call_id) clean.tool_call_id = message.tool_call_id;
  if (message.name) clean.name = message.name;
  return clean;
}

export async function executeAgentLoop(
  client: NemotronClient,
  context: AgentExecutionContext,
  executeTool: (name: string, args: Record<string, unknown>) => Promise<unknown>,
  options: {
    maxTurns?: number;
    maxToolCalls?: number;
    onActivity?: (event: AgentActivityEvent) => void;
  } = {}
): Promise<AgentExecutionResult> {
  const maxTurns = options.maxTurns ?? 15;
  const maxToolCalls = options.maxToolCalls ?? 20;
  let totalToolCalls = 0;
  const activityTrace: AgentActivityEvent[] = [];

  const addActivity = (event: AgentActivityEvent) => {
    activityTrace.push(event);
    options.onActivity?.(event);
  };

  // Initial messages. The user message carries the ORIGINAL mission prompt
  // verbatim (stored mission.goal) — never a backend-generated name, summary,
  // or appended instruction. The budget lines are human-readable decision
  // context only; the system prompt forbids restating them in the answer.
  const messages: NemotronMessage[] = [
    { role: 'system', content: AGENT_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `Original user mission (verbatim — this is the authoritative task):
"""
${context.missionGoal}
"""

Decision context (human-readable; never restate these figures in your answer):
- Authorized total budget: ${context.totalBudgetUsdc} USDC
- Remaining budget: ${context.remainingBudgetUsdc} USDC

OrbitGuard enforces the spending policy on every purchase; denied attempts return a plain-language reason. Begin by discovering available services, then fulfill the mission and answer the user's original request using the data you actually obtain.`,
    },
  ];

  addActivity({
    type: 'model_start',
    timestamp: new Date().toISOString(),
    data: {
      missionId: context.missionId,
      missionName: context.missionName,
      model: 'nvidia/nemotron-3-ultra-550b-a55b',
      provider: 'NVIDIA',
    },
  });

  for (let turn = 0; turn < maxTurns; turn++) {
    try {
      // NOTE: no blank "model reasoning" event is emitted while waiting for
      // the model. The UI shows a live working state instead; only meaningful
      // model-generated content becomes an activity event.

      const response = await client.complete(messages, AGENT_TOOLS, {
        toolChoice: 'auto',
        maxTokens: 2000,
        temperature: 0.2,
      });

      if (!response.choices || response.choices.length === 0) {
        addActivity({
          type: 'model_error',
          timestamp: new Date().toISOString(),
          data: { error: 'Model returned no choices' },
        });
        return {
          success: false,
          report: '',
          activityTrace,
          error: 'Model returned no choices',
        };
      }

      const choice = response.choices[0]!;
      const message = sanitizeMessage(choice.message);
      messages.push(message);

      const toolCalls = message.tool_calls ?? [];
      // The model's own prose for this turn (if any) is the only legitimate
      // "reasoning" content we surface — never provider reasoning tokens.
      const modelRationale = message.content?.trim() || undefined;

      if (toolCalls.length > 0 && modelRationale) {
        addActivity({
          type: 'model_reasoning',
          timestamp: new Date().toISOString(),
          data: {
            turn: turn + 1,
            summary: modelRationale.slice(0, 500),
          },
        });
      } else if (!toolCalls.length && modelRationale) {
        addActivity({
          type: 'model_reasoning',
          timestamp: new Date().toISOString(),
          data: {
            turn: turn + 1,
            summary: modelRationale.slice(0, 500),
          },
        });
      }

      // Execute tool calls
      if (toolCalls.length > 0) {
        for (const toolCall of toolCalls) {
          if (totalToolCalls >= maxToolCalls) {
            addActivity({
              type: 'model_error',
              timestamp: new Date().toISOString(),
              data: { error: 'Maximum tool calls reached' },
            });
            break;
          }

          totalToolCalls++;

          const name = toolCall.function.name;
          let rawArgs: unknown = {};
          try {
            rawArgs = JSON.parse(toolCall.function.arguments);
          } catch {
            rawArgs = {};
          }

          const schema = TOOL_ARG_SCHEMAS[name as AgentToolName];
          const validated = schema?.safeParse(rawArgs);
          const args = validated?.success
            ? (validated.data as Record<string, unknown>)
            : {};

          addActivity({
            type: 'tool_call',
            timestamp: new Date().toISOString(),
            data: {
              toolCallId: toolCall.id,
              name,
              args,
              // The model's stated purpose for this call, when it gave one.
              // Rendered as the activity card's "Purpose" line; never invented.
              ...(modelRationale ? { rationale: modelRationale.slice(0, 500) } : {}),
              ...(validated?.success ? {} : { rawArgs }),
            },
          });

          let result: unknown;
          if (!schema || !validated?.success) {
            result = {
              error: 'INVALID_TOOL_ARGUMENTS',
              message: schema
                ? 'Tool arguments failed OrbitGuard validation'
                : `Unknown tool: ${name}`,
              details: validated?.success ? undefined : validated?.error.flatten().fieldErrors,
            };
          } else {
            try {
              result = await executeTool(name, args);
            } catch (error) {
              result = { error: error instanceof Error ? error.message : 'Tool execution failed' };
            }
          }

          addActivity({
            type: 'tool_result',
            timestamp: new Date().toISOString(),
            data: {
              toolCallId: toolCall.id,
              name,
              validatedArgs: args,
              result: typeof result === 'object' ? result : { value: result },
            },
          });

          // Add tool result to conversation
          messages.push({
            role: 'tool',
            tool_call_id: toolCall.id,
            name,
            content: JSON.stringify(result),
          });
        }
        continue; // Next turn with tool results
      }

      // No tool calls — the model's message is its final answer.
      if (choice.finish_reason === 'stop' || choice.finish_reason === 'length') {
        // Nudge once if the model stopped without producing a substantive
        // answer, so the deliverable is never an empty stub.
        const hasSubstantiveAnswer =
          !!message.content && message.content.trim().length >= 80;

        if (!hasSubstantiveAnswer && turn < maxTurns - 1) {
          messages.push({
            role: 'user',
            content:
              'Provide your final answer to the user\'s mission now, in well-formed Markdown. First run the required coverage check: compare the verbatim original mission against what you actually obtained, and classify every requested item as obtained / attempted-but-denied / attempted-but-unavailable / not-attempted / never-requested. Never describe something the user explicitly asked for as "not requested", and never claim a denial you did not actually receive. Answer the original request directly using the data you actually purchased. Do not state or calculate any financial figures (budgets, spending, prices, hashes, receipts) — the backend appends the authoritative Sources & Payment Receipts, Budget Summary, and Limitations sections automatically.',
          });
          continue;
        }

        addActivity({
          type: 'report_generation',
          timestamp: new Date().toISOString(),
          data: { finalMessage: message.content?.slice(0, 1000) },
        });

        return {
          success: true,
          report: message.content ?? 'No report generated',
          activityTrace,
        };
      }

      // Unexpected finish reason
      addActivity({
        type: 'model_error',
        timestamp: new Date().toISOString(),
        data: { error: `Unexpected finish_reason: ${choice.finish_reason}` },
      });

      return {
        success: false,
        report: message.content ?? 'Agent stopped unexpectedly',
        activityTrace,
        error: `Model finished with reason: ${choice.finish_reason}`,
      };
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : 'Unknown error';
      addActivity({
        type: 'model_error',
        timestamp: new Date().toISOString(),
        data: { error: errMsg },
      });

      return {
        success: false,
        report: '',
        activityTrace,
        error: `Model execution failed: ${errMsg}`,
      };
    }
  }

  // Max turns reached
  addActivity({
    type: 'model_error',
    timestamp: new Date().toISOString(),
    data: { error: 'Maximum turns reached without completion' },
  });

  return {
    success: false,
    report: 'Agent did not complete within the allowed number of turns.',
    activityTrace,
    error: 'Maximum turns reached',
  };
}