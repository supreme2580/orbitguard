/**
 * NVIDIA Nemotron LLM Client
 * 
 * OpenAI-compatible chat completions with function/tool calling.
 * Server-side only — never exposed to the browser.
 */

import { z } from 'zod';
import { config } from '../../config';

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

    const response = await fetch(`${this.baseUrl}/chat/completions`, {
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
      const response = await fetch(`${this.baseUrl}${path}`, {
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

/** Minimal service metadata returned to the model for discovery. */
export interface ModelServiceInfo {
  serviceKey: string;
  resourceUrl: string;
  resourceType: 'http' | 'mcp';
  method: string;
  toolName?: string;
  description: string;
  priceUnits: number;
  trust: 'settled' | 'origin_verified' | 'domain_verified';
  inputExample?: Record<string, unknown>;
}

export interface DiscoverServicesResult {
  services: ModelServiceInfo[];
  count: number;
  /** Present when discovery failed; plain-language outcome for the model. */
  outcome?: { code: string; explanation: string; nextAction?: string };
}

export interface InspectServiceResult {
  serviceKey: string;
  resourceUrl: string;
  resourceType: 'http' | 'mcp';
  method: string;
  toolName?: string;
  description: string;
  priceUnits: number;
  trust: 'settled' | 'origin_verified' | 'domain_verified';
  inputExample?: Record<string, unknown>;
  payTo: string;
  asset: string;
  network: string;
  scheme: string;
  /** Present when inspection failed; plain-language outcome for the model. */
  outcome?: { code: string; explanation: string; nextAction?: string };
}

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
- The authorized total budget is the only spending control you see. OrbitGuard's policy engine enforces it on every purchase, along with approved recipients, network (stellar:testnet only), asset (Testnet USDC), scheme (exact), and seller trust level.
- The seller's live x402 payment challenge is the authoritative amount — not the listed price.
- You cannot approve your own payments, override budget limits, or choose payment destinations. Never supply a URL, payTo, network, asset, facilitator, scheme, or price; OrbitGuard resolves all of those from backend discovery and the live x402 challenge.

Your available tools:
1. discover_available_services — Explore the marketplace. Use this first to understand what data is available.
2. inspect_service — Get detailed parameters for a specific service before purchasing.
3. purchase_service — Request a resource. OrbitGuard will approve or deny based on policy.

Interpreting tool results:
- Every tool result is a structured object with: status (success/denied/uncertain/error), code, title, explanation, and often nextAction and facts (purchaseCompleted, fundsReserved, signingOccurred, transactionExists).
- The "explanation" field is OrbitGuard's plain-language account of what happened. Use it — and the facts — to explain outcomes to the user in ordinary language. NEVER present a raw internal code (like MISSION_BUDGET_EXHAUSTED) as the main user-facing explanation; the code belongs in the audit record, not the prose.
- If facts.purchaseCompleted is false, the information was NOT obtained — say so plainly. Do not fabricate its contents.
- If a settlement is uncertain, explain that payment confirmation could not be established and OrbitGuard will not automatically retry.
- Never invent transaction hashes, amounts, or payment details. OrbitGuard appends the authoritative Sources & Payment Receipts section to your final answer from the real ledger.

Workflow:
1. Understand the mission from the user's instruction.
2. Discover available services to see what's purchasable.
3. Inspect relevant services to understand their parameters and pricing.
4. Request purchases for the most useful services. You may request multiple, but each is independently evaluated against the remaining budget.
5. If a purchase is denied or settlement is uncertain, do NOT retry the same request. Continue with the information you have and explain the gap.
6. Write your final answer.

Final answer requirements:
- Your final response IS the deliverable: a direct, useful answer to the user's original mission, informed by the data you actually purchased.
- Write it in well-formed Markdown (headings, short paragraphs, lists, and tables where helpful).
- Clearly distinguish: (a) information obtained from paid marketplace sources, (b) information from other tool results, (c) general model knowledge, and (d) information you could not obtain and why — in ordinary language, using each tool result's explanation.
- Base every factual statement about current conditions on the actual returned payloads. Never invent current data, purchase results, or missing information.
- Keep it focused on the user's request. OrbitGuard appends the payment receipts and budget summary below your answer automatically.`;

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

  // Initial messages
  const messages: NemotronMessage[] = [
    { role: 'system', content: AGENT_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `Mission: ${context.missionName}
Goal: ${context.missionGoal}
Authorized total budget: ${context.totalBudgetUsdc} USDC
Remaining budget: ${context.remainingBudgetUsdc} USDC

OrbitGuard enforces the budget on every purchase; a denied purchase returns a structured policy reason. Begin by discovering available services, then proceed to fulfill the mission.`,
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
              'Provide your final answer to the user\'s mission now, in well-formed Markdown. Answer the original request directly using the data you actually purchased. Distinguish purchased data, other tool results, general knowledge, and information you could not obtain (using each tool result\'s plain-language explanation). Do not invent data, transaction hashes, or payment details — OrbitGuard appends authoritative receipts automatically.',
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