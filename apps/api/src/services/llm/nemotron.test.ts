import { describe, expect, it, vi } from 'vitest';
import {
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
