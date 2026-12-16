/**
 * Rail402 Bazaar discovery adapter tests.
 *
 * All HTTP is mocked with fixtures shaped like the LIVE responses captured
 * from https://testnet.rail402.dev on 2026-12-16. Nothing here touches the
 * network or the signer: these tests prove discovery parsing, network/asset
 * filtering, trust passthrough, pagination plumbing and graceful degradation
 * for an unavailable or malformed facilitator.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Rail402Client, Rail402ClientError } from './rail402.client';
import { Rail402Provider } from './rail402.provider';
import { normalizeDiscoveredService, normalizeServices, serviceKeyFromItem } from './rail402.discovery';
import type { DiscoveryItem } from './rail402.schemas';

const NETWORK = 'stellar:testnet';
const USDC_SAC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const TESTNET_BASE = 'https://testnet.rail402.dev';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeItem(overrides: Partial<DiscoveryItem> & { resource?: string } = {}): DiscoveryItem {
  const resource = overrides.resource ?? 'https://demo.rail402.dev/weather';
  return {
    resource,
    type: 'http',
    x402Version: 2,
    accepts: [
      {
        scheme: 'exact',
        network: NETWORK,
        amount: '10000',
        asset: USDC_SAC,
        payTo: 'GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP',
        maxTimeoutSeconds: 300,
        extra: { areFeesSponsored: true },
      },
    ],
    lastUpdated: '2026-12-06T19:22:55.512Z',
    description: 'Current weather for a city',
    mimeType: 'application/json',
    extensions: {
      bazaar: {
        info: { input: { type: 'http', method: 'GET', queryParams: { city: 'Lagos' } } },
      },
    },
    rail402: {
      method: 'GET',
      trust: 'domain_verified',
      settlements: 790,
      listings: [
        {
          id: '96eab768-fe71-47c4-9325-8907a4d6da78',
          network: NETWORK,
          version: 6,
          trust: 'domain_verified',
          owner: 'GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP',
          settlements: 790,
          firstCataloged: '2026-09-29T14:52:57.854Z',
          lastSettled: '2026-12-16T09:06:09.282Z',
        },
      ],
      options: [
        {
          listing: '96eab768-fe71-47c4-9325-8907a4d6da78',
          name: 'USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
          symbol: 'USDC',
          decimals: 7,
          receivable: true,
        },
      ],
    },
    ...overrides,
  } as DiscoveryItem;
}

function listResponse(items: DiscoveryItem[], pagination = { limit: 100, offset: 0, total: items.length }) {
  return { x402Version: 2, items, pagination };
}

describe('Rail402Client', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('parses /health', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ status: 'ok', version: '0.5.12', state: 'healthy' }));
    const client = new Rail402Client({ baseUrl: TESTNET_BASE, network: NETWORK });
    const health = await client.health();
    expect(health.status).toBe('ok');
    expect(health.version).toBe('0.5.12');
    expect(fetchMock.mock.calls[0]![0]).toBe(`${TESTNET_BASE}/health`);
  });

  it('parses /ready', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ready: true, checks: { database: { ok: true } } }));
    const client = new Rail402Client({ baseUrl: TESTNET_BASE, network: NETWORK });
    const ready = await client.ready();
    expect(ready.ready).toBe(true);
  });

  it('parses /supported kinds (exact + stellar:testnet present)', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        kinds: [
          { x402Version: 2, scheme: 'exact', network: NETWORK, extra: { areFeesSponsored: true } },
          { x402Version: 2, scheme: 'upto', network: NETWORK },
        ],
        extensions: ['bazaar'],
      })
    );
    const client = new Rail402Client({ baseUrl: TESTNET_BASE, network: NETWORK });
    const supported = await client.supported();
    const exact = supported.kinds.find((k) => k.scheme === 'exact' && k.network === NETWORK);
    expect(exact).toBeDefined();
    expect(supported.extensions).toContain('bazaar');
  });

  it('scopes discovery to the configured network and passes documented params', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(listResponse([])));
    const client = new Rail402Client({ baseUrl: TESTNET_BASE, network: NETWORK });
    await client.listResources({ limit: 25, offset: 5, type: 'http', scheme: 'exact' });
    const url = new URL(fetchMock.mock.calls[0]![0] as string);
    expect(url.pathname).toBe('/discovery/resources');
    expect(url.searchParams.get('network')).toBe(NETWORK);
    expect(url.searchParams.get('limit')).toBe('25');
    expect(url.searchParams.get('offset')).toBe('5');
    expect(url.searchParams.get('type')).toBe('http');
    expect(url.searchParams.get('scheme')).toBe('exact');
  });

  it('passes search params including the network filter', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ x402Version: 2, resources: [], pagination: { limit: 0, cursor: null } })
    );
    const client = new Rail402Client({ baseUrl: TESTNET_BASE, network: NETWORK });
    await client.searchResources({ query: 'weather data', limit: 10, maxPrice: '0.01' });
    const url = new URL(fetchMock.mock.calls[0]![0] as string);
    expect(url.pathname).toBe('/discovery/search');
    expect(url.searchParams.get('query')).toBe('weather data');
    expect(url.searchParams.get('network')).toBe(NETWORK);
    expect(url.searchParams.get('maxPrice')).toBe('0.01');
  });

  it('returns an empty catalog gracefully', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(listResponse([])));
    const client = new Rail402Client({ baseUrl: TESTNET_BASE, network: NETWORK });
    const response = await client.listResources();
    expect(response.items).toEqual([]);
  });

  it('throws a typed error on a malformed catalog body', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ nonsense: true }));
    const client = new Rail402Client({ baseUrl: TESTNET_BASE, network: NETWORK });
    try {
      await client.listResources();
      expect.unreachable('malformed body should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(Rail402ClientError);
      expect((error as Rail402ClientError).code).toBe('rail402_malformed_response');
    }
  });

  it('throws a typed retryable error when the facilitator is unavailable', async () => {
    fetchMock.mockRejectedValueOnce(new Error('socket hang up'));
    const client = new Rail402Client({ baseUrl: TESTNET_BASE, network: NETWORK });
    await expect(client.health()).rejects.toMatchObject({
      name: 'Rail402ClientError',
      code: 'rail402_unreachable',
      retryable: true,
    });
  });

  it('preserves documented discovery error codes (400 invalid parameter)', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { error: { code: 'discovery_invalid_parameter', reason: 'Unsupported parameter: foo.', retryable: false } },
        400
      )
    );
    const client = new Rail402Client({ baseUrl: TESTNET_BASE, network: NETWORK });
    await expect(client.listResources()).rejects.toMatchObject({
      code: 'discovery_invalid_parameter',
      status: 400,
    });
  });

  it('marks 429 rate limits as retryable', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { code: 'rate_limited', retryable: true } }, 429)
    );
    const client = new Rail402Client({ baseUrl: TESTNET_BASE, network: NETWORK });
    await expect(client.listResources()).rejects.toMatchObject({
      code: 'rate_limited',
      retryable: true,
    });
  });
});

describe('Rail402 discovery normalization', () => {
  it('normalizes a live-shaped weather item', () => {
    const service = normalizeDiscoveredService(makeItem(), NETWORK, USDC_SAC);
    expect(service).not.toBeNull();
    expect(service?.serviceKey).toBe('weather');
    expect(service?.resourceUrl).toBe('https://demo.rail402.dev/weather');
    expect(service?.priceUnits).toBe(10000);
    expect(service?.trust).toBe('domain_verified');
    expect(service?.settlements).toBe(790);
    expect(service?.payTo).toBe('GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP');
    expect(service?.scheme).toBe('exact');
    expect(service?.network).toBe(NETWORK);
  });

  it('skips items whose payment option is on another network', () => {
    const pubnetItem = makeItem({
      accepts: [
        {
          scheme: 'exact',
          network: 'stellar:pubnet',
          amount: '10000',
          asset: 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75',
          payTo: 'GDHHQIRALXCYTDSSLTY5JX5RXRINF2VRDUT5TF2436QNJINY7Z54PQA2',
          maxTimeoutSeconds: 300,
        },
      ],
    });
    expect(normalizeDiscoveredService(pubnetItem, NETWORK, USDC_SAC)).toBeNull();
  });

  it('skips items priced in a non-USDC asset', () => {
    const test6Item = makeItem({
      accepts: [
        {
          scheme: 'exact',
          network: NETWORK,
          amount: '1000000',
          asset: 'CDS45IRSWVDBV4JM2FPZ52EYXYO54J6DJL35GOSXOTRA4BYM6FFRK2BK',
          payTo: 'GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP',
          maxTimeoutSeconds: 300,
        },
      ],
    });
    expect(normalizeDiscoveredService(test6Item, NETWORK, USDC_SAC)).toBeNull();
  });

  it('skips non-exact schemes (upto stays out of the MVP)', () => {
    const uptoItem = makeItem({
      accepts: [
        {
          scheme: 'upto',
          network: NETWORK,
          amount: '10000',
          asset: USDC_SAC,
          payTo: 'GBSVTVRQ4AEFRNGH2MIOOWZSAVLZKOKNKI4UAGSMBZSNRP4I3FL3ELYP',
          maxTimeoutSeconds: 300,
        },
      ],
    });
    expect(normalizeDiscoveredService(uptoItem, NETWORK, USDC_SAC)).toBeNull();
  });

  it('passes trust levels through verbatim (never relabels)', () => {
    for (const trust of ['settled', 'origin_verified', 'domain_verified'] as const) {
      const item = makeItem();
      item.rail402!.trust = trust;
      item.rail402!.listings![0]!.trust = trust;
      const service = normalizeDiscoveredService(item, NETWORK, USDC_SAC);
      expect(service?.trust).toBe(trust);
    }
  });

  it('skips items without a trust classification', () => {
    const item = makeItem();
    delete (item.rail402 as { trust?: string }).trust;
    expect(normalizeDiscoveredService(item, NETWORK, USDC_SAC)).toBeNull();
  });

  it('skips items with a non-atomic amount', () => {
    const item = makeItem();
    item.accepts[0]!.amount = '1.5';
    expect(normalizeDiscoveredService(item, NETWORK, USDC_SAC)).toBeNull();
  });

  it('derives MCP tool slugs from the tool name', () => {
    const mcpItem = makeItem({
      resource: 'https://demo.rail402.dev/mcp',
      type: 'mcp',
    });
    mcpItem.rail402!.toolName = 'air_quality';
    delete mcpItem.rail402!.method;
    const service = normalizeDiscoveredService(mcpItem, NETWORK, USDC_SAC);
    expect(service?.serviceKey).toBe('air_quality');
    expect(service?.toolName).toBe('air_quality');
    expect(service?.method).toBe('air_quality');
  });

  it('keeps multiple MCP tools published under one resource URL', () => {
    const forecast = makeItem({ resource: 'https://demo.rail402.dev/mcp', type: 'mcp' });
    forecast.rail402!.toolName = 'forecast';
    const air = makeItem({ resource: 'https://demo.rail402.dev/mcp', type: 'mcp' });
    air.rail402!.toolName = 'air_quality';
    const normalized = normalizeServices([forecast, air], NETWORK, USDC_SAC);
    expect(normalized.map((s) => s.serviceKey)).toEqual(['forecast', 'air_quality']);
  });

  it('serviceKeyFromItem sanitizes dynamic route segments', () => {
    const item = makeItem({ resource: 'https://playground.rail402.dev/lab/sell/forecast/:city' });
    expect(serviceKeyFromItem(item)).toBe('forecast');
  });
});

describe('Rail402Provider', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists only purchasable Testnet USDC exact resources', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        listResponse([
          makeItem(),
          makeItem({ resource: 'https://demo.rail402.dev/translate' }),
          makeItem({
            resource: 'https://demo-mainnet.rail402.dev/weather',
            accepts: [
              {
                scheme: 'exact',
                network: 'stellar:pubnet',
                amount: '10000',
                asset: 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75',
                payTo: 'GDHHQIRALXCYTDSSLTY5JX5RXRINF2VRDUT5TF2436QNJINY7Z54PQA2',
              },
            ],
          }),
        ])
      )
    );
    const provider = new Rail402Provider(TESTNET_BASE, NETWORK, USDC_SAC);
    const services = await provider.list();
    // pubnet item filtered out; the two testnet USDC exact items remain.
    expect(services).toHaveLength(2);
    expect(services.map((s) => s.serviceKey)).toEqual(['weather', 'translate']);
  });

  it('searches with the natural-language query', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ x402Version: 2, resources: [makeItem()], pagination: { limit: 1, cursor: null } })
    );
    const provider = new Rail402Provider(TESTNET_BASE, NETWORK, USDC_SAC);
    const services = await provider.search('current weather for Lagos', 5);
    expect(services).toHaveLength(1);
    const url = new URL(fetchMock.mock.calls[0]![0] as string);
    expect(url.searchParams.get('query')).toBe('current weather for Lagos');
  });

  it('health() degrades gracefully when the facilitator is down', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network down'));
    const provider = new Rail402Provider(TESTNET_BASE, NETWORK, USDC_SAC);
    const health = await provider.health();
    expect(health.healthy).toBe(false);
    expect(health.error).toContain('network down');
  });

  it('discover() with no query lists the catalog; with a query it searches', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(listResponse([makeItem()])))
      .mockResolvedValueOnce(
        jsonResponse({ x402Version: 2, resources: [makeItem()], pagination: { limit: 1, cursor: null } })
      );
    const provider = new Rail402Provider(TESTNET_BASE, NETWORK, USDC_SAC);
    const listed = await provider.discover();
    const searched = await provider.discover({ query: 'air quality' });
    expect(listed).toHaveLength(1);
    expect(searched).toHaveLength(1);
    expect(new URL(fetchMock.mock.calls[1]![0] as string).pathname).toBe('/discovery/search');
  });
});