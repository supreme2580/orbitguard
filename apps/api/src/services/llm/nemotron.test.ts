import { describe, expect, it, vi } from 'vitest';
import {
  AGENT_SYSTEM_PROMPT,
  executeAgentLoop,
  NemotronClient,
  type AgentExecutionContext,
  type NemotronCompletionResponse,
} from './nemotron';

const context: AgentExecutionContext = {
  missionId: 'mission-1',
  missionName: 'Lagos brief',
  missionGoal: 'Find current weather and air quality for Lagos.',
  totalBudgetUsdc: '0.01',
  remainingBudgetUsdc: '0.01',
};

function completion(message: Record<string, unknown>): NemotronCompletionResponse {
  return {
    id: 'chatcmpl-test',
    object: 'chat.completion',
    created: 0,
    model: 'nvidia/nemotron-3-ultra-550b-a55b',
    choices: [{ index: 0, message: message as any, finish_reason: 'tool_calls' }],
  };
}

function finalCompletion(content: string): NemotronCompletionResponse {
  return {
    id: 'chatcmpl-final',
    object: 'chat.completion',
    created: 0,
    model: 'nvidia/nemotron-3-ultra-550b-a55b',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
  };
}

function toolCall(name: string, args: unknown, id = `call-${name}`) {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [
      {
        id,
        type: 'function' as const,
        function: { name, arguments: JSON.stringify(args) },
      },
    ],
  };
}

describe('Nemotron agent loop', () => {
  it('calls real tools with validated args and feeds results back to the model', async () => {
    const responses = [
      completion({
        ...toolCall('discover_available_services', { query: 'weather and air quality Lagos' }),
        reasoning_content: 'secret_reasoning_must_never_be_persisted',
      }),
      completion(toolCall('purchase_service', { serviceKey: 'weather', parameters: { city: 'Lagos' } }, 'call-buy')),
      finalCompletion(
        '# Lagos weather\n\nThe weather service was purchased and returned current conditions for Lagos. Air quality was not available within the remaining budget, so no verified air-quality reading is provided.'
      ),
    ];
    const complete = vi.fn(async (_messages: unknown[]) => responses.shift()!);
    const client = { complete } as unknown as NemotronClient;
    const executed: Array<{ name: string; args: Record<string, unknown> }> = [];
    const executor = vi.fn(async (name: string, args: Record<string, unknown>) => {
      executed.push({ name, args });
      if (name === 'discover_available_services') return { count: 1, services: [{ serviceKey: 'weather' }] };
      return { success: true, status: 'settled', transactionHash: 'abc', amountUnits: 10000 };
    });

    const result = await executeAgentLoop(client, context, executor, { maxTurns: 5 });

    expect(result.success).toBe(true);
    expect(executed).toEqual([
      { name: 'discover_available_services', args: { query: 'weather and air quality Lagos' } },
      { name: 'purchase_service', args: { serviceKey: 'weather', parameters: { city: 'Lagos' } } },
    ]);
    expect(result.activityTrace.some((e) => e.type === 'tool_call')).toBe(true);
    expect(result.activityTrace.some((e) => e.type === 'settlement')).toBe(false);
    expect(complete).toHaveBeenCalledTimes(3);

    const finalRequest = JSON.stringify(complete.mock.calls[2]?.[0] ?? []);
    expect(finalRequest).toContain('call-buy');
    expect(finalRequest).toContain('settled');
    expect(finalRequest).not.toContain('secret_reasoning_must_never_be_persisted');
    expect(JSON.stringify(result.activityTrace)).not.toContain('secret_reasoning_must_never_be_persisted');
  });

  it('rejects invalid tool args before calling the backend executor', async () => {
    const responses = [
      completion(toolCall('purchase_service', { serviceKey: 'weather', parameters: { city: 42 } })),
      finalCompletion(
        'The purchase call was rejected because its arguments did not match the required format. No purchase was made and no data was obtained, so no weather information is reported.'
      ),
    ];
    const complete = vi.fn(async (_messages: unknown[]) => responses.shift()!);
    const client = { complete } as unknown as NemotronClient;
    const executor = vi.fn(async () => ({ success: true, status: 'settled' }));

    const result = await executeAgentLoop(client, context, executor, { maxTurns: 5 });

    expect(executor).not.toHaveBeenCalled();
    const toolResult = result.activityTrace.find((e) => e.type === 'tool_result');
    expect((toolResult?.data.result as { error?: string })?.error).toBe('INVALID_TOOL_ARGUMENTS');
    expect(result.success).toBe(true);
  });

  it('emits no blank model reasoning events and carries the model rationale on tool calls', async () => {
    const responses = [
      completion({
        role: 'assistant',
        content: 'I will look for weather services relevant to Lagos.',
        tool_calls: [
          {
            id: 'call-1',
            type: 'function' as const,
            function: {
              name: 'discover_available_services',
              arguments: JSON.stringify({ query: 'weather Lagos' }),
            },
          },
        ],
      }),
      finalCompletion(
        'Discovery found a weather service. I purchased it and used the returned payload to answer the mission; nothing else was obtainable within the budget.'
      ),
    ];
    const complete = vi.fn(async (_messages: unknown[]) => responses.shift()!);
    const client = { complete } as unknown as NemotronClient;
    const executor = vi.fn(async () => ({ count: 0, services: [] }));

    const result = await executeAgentLoop(client, context, executor, { maxTurns: 5 });

    expect(result.success).toBe(true);
    const reasoning = result.activityTrace.filter((e) => e.type === 'model_reasoning');
    for (const event of reasoning) {
      const summary = (event.data as { summary?: string }).summary;
      expect(summary).toBeTruthy();
      expect(summary!.trim().length).toBeGreaterThan(0);
    }
    const toolCall = result.activityTrace.find((e) => e.type === 'tool_call');
    expect((toolCall?.data as { rationale?: string }).rationale).toContain(
      'weather services relevant to Lagos'
    );
  });

  it('surfaces provider failures with no deterministic fallback', async () => {
    const complete = vi.fn(async () => {
      throw new Error('Nemotron request failed: HTTP 401 invalid key');
    });
    const client = { complete } as unknown as NemotronClient;
    const executor = vi.fn();

    const result = await executeAgentLoop(client, context, executor, { maxTurns: 5 });

    expect(result.success).toBe(false);
    expect(result.error).toContain('HTTP 401');
    expect(executor).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledTimes(1);
  });
});

describe('Mission framing and prompt guarantees', () => {
  const FINAL_ANSWER =
    'The weather service was purchased and the payload answered the mission. Air quality was not attempted because no relevant service was selected for this request.';

  it('sends the original mission prompt verbatim, separate from system instructions', async () => {
    const capturedMessages: Array<Record<string, unknown>> = [];
    const complete = vi.fn(async (messages: Array<Record<string, unknown>>) => {
      capturedMessages.push(...messages);
      return finalCompletion(FINAL_ANSWER);
    });
    const client = { complete } as unknown as NemotronClient;
    const executor = vi.fn(async () => ({}));

    const result = await executeAgentLoop(client, context, executor, { maxTurns: 2 });

    expect(result.success).toBe(true);
    // System instructions and the user task are separate messages.
    expect(capturedMessages[0]?.role).toBe('system');
    expect(capturedMessages[0]?.content).toBe(AGENT_SYSTEM_PROMPT);
    // The user message carries the EXACT stored goal — no rewritten mission
    // name, no backend summary, no appended instructions inside the task.
    const userMessage = String(capturedMessages[1]?.content ?? '');
    expect(userMessage).toContain(`"""\n${context.missionGoal}\n"""`);
    expect(userMessage).not.toContain(`Mission: ${context.missionName}`);
    // The verbatim goal appears exactly once as the authoritative task.
    expect(userMessage.split(context.missionGoal).length).toBe(2);
  });

  it('system prompt forbids model-side financial reporting and mandates the coverage check', () => {
    // Financial separation: the model must never compute or restate figures.
    expect(AGENT_SYSTEM_PROMPT).toContain('FINANCIAL SEPARATION');
    expect(AGENT_SYSTEM_PROMPT).toContain('Never state, calculate, or infer');
    expect(AGENT_SYSTEM_PROMPT).toContain('atomic/base payment units');
    expect(AGENT_SYSTEM_PROMPT).toContain('transaction hashes');
    expect(AGENT_SYSTEM_PROMPT).toContain('ledger numbers');
    // The backend owns the appended sections; the model must not duplicate them.
    expect(AGENT_SYSTEM_PROMPT).toContain('Sources & Payment Receipts');
    expect(AGENT_SYSTEM_PROMPT).toContain('Budget Summary');
    expect(AGENT_SYSTEM_PROMPT).toContain('Limitations');
    expect(AGENT_SYSTEM_PROMPT).toContain('Never duplicate or pre-empt them');
    // Coverage check: the five accuracy categories and the explicit rules that
    // caused the original failures.
    expect(AGENT_SYSTEM_PROMPT).toContain('COVERAGE CHECK');
    expect(AGENT_SYSTEM_PROMPT).toContain('Attempted but denied');
    expect(AGENT_SYSTEM_PROMPT).toContain('Attempted but unavailable');
    expect(AGENT_SYSTEM_PROMPT).toContain('Not attempted');
    expect(AGENT_SYSTEM_PROMPT).toContain('Never requested');
    expect(AGENT_SYSTEM_PROMPT).toContain('asked for as "not requested"');
    expect(AGENT_SYSTEM_PROMPT).toContain('NEVER claim a denial that did not happen');
    // Source attribution without invention.
    expect(AGENT_SYSTEM_PROMPT).toContain('Do not invent source URLs');
    expect(AGENT_SYSTEM_PROMPT).toContain('Never invent data, sources, URLs, hashes, amounts');
  });
});

describe('NemotronClient key redaction', () => {
  it('strips the API key from provider error messages before they propagate', async () => {
    const secret = 'nvapi-secret-test-key-0000000000';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 401,
        text: async () => `invalid token provided: ${secret}`,
      }))
    );
    const client = new NemotronClient({
      baseUrl: 'https://example.test/v1',
      apiKey: secret,
      model: 'test-model',
    });

    let message = '';
    try {
      await client.complete([{ role: 'user', content: 'hi' }]);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).toContain('[REDACTED]');
    expect(message).not.toContain(secret);
    vi.unstubAllGlobals();
  });
});
