/**
 * The CN provider: the one chat pool this build serves.
 *
 * These cases pin the properties that make the single-pool build safe:
 *  1. the CN region publishes exactly one provider, and the pool a turn
 *     reaches is decided by the PROVIDER, never per call;
 *  2. the consumer gateway's wire quirks are handled — a per-call
 *     `session_id`, and a refusal that arrives as HTTP 200 with an
 *     `event:error` first frame is NOT reinterpreted on the consumer route;
 *  3. a case-sensitive `config_name` mapping keeps `deepseek-v4.1-flash`
 *     usable: the Remote directory id is lowercase while the gateway's
 *     `config_name` is `DeepSeek-V4.1-Flash`.
 *
 * SCOPE NOTE (4.20.0). This file used to be `enterprise-provider.spec.ts` and
 * pinned the second CN chat pool (the tenant gateway) beside the consumer one.
 * That pool is gone in a CN-only build, so its cases went with it; what stayed
 * here is everything that still describes a live gateway. The file was renamed
 * rather than emptied, because a file named after a pool that no longer exists
 * would misdescribe what it guards.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import z from '@deepseek-ai/schemastery'
import {
  displayNameOfTraeProvider,
  regionOfTraeProvider,
  routeOfTraeProvider,
  TRAE_PROVIDER,
  TRAE_PROVIDER_IDS,
  TRAE_PROVIDER_ROUTES,
} from '../src/adapter.ts'
import { TraeCatalog } from '../src/catalog.ts'
import { createTraeShim, type TraeShim, type TraeShimRoute } from '../src/shim.ts'
import { TraeSoloBridge } from '../src/solo-bridge.ts'
import { TraeSoloUpstreamClient } from '../src/solo.ts'
import type { TraeChatResult, TraeUpstreamClient } from '../src/upstream.ts'
import type { TraeCredential } from '../src/auth.ts'
import type { TraeIdentity } from '../src/identity.ts'

const credential: TraeCredential = {
  accessToken: 'test-token-not-a-real-credential',
  userId: 'tenant-user',
  userRegion: 'cn',
  edition: 'cn',
  host: 'https://trae.cn',
} as TraeCredential

const identity: TraeIdentity = {
  machineId: 'machine',
  deviceId: 'device',
  platform: 'darwin',
  deviceBrand: 'MacBookPro17,1',
  deviceCpu: 'Apple',
  osVersion: 'macOS 26.3.1',
  appVersion: '3.3.72',
  buildVersion: '20260630',
} as TraeIdentity

/** Client bound to a recording `fetchImpl`, so the wire body is observable. */
function recordingClient(respond?: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; body: Record<string, unknown> }[] = []
  const client = new TraeSoloUpstreamClient({
    credential: async () => credential,
    identity: async () => identity,
    log: () => {},
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> })
      return respond?.(String(url), init as RequestInit) ?? new Response('event:output\ndata:{"response":"PONG"}\n\n', {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    },
  })
  return { client, calls }
}

function sse(body: string): Response {
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

const ASK = JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], model: 'glm-5.3-flash' })

describe('provider ids', () => {
  it('publishes exactly one provider on the CN region', () => {
    expect(TRAE_PROVIDER_IDS.cn).toEqual([TRAE_PROVIDER])
  })

  it('maps the provider to its billing pool', () => {
    expect(routeOfTraeProvider(TRAE_PROVIDER)).toBe('solo')
    expect(routeOfTraeProvider('not-a-trae-provider')).toBeUndefined()
    expect(TRAE_PROVIDER_ROUTES).not.toHaveProperty('trae-enterprise-vision')
  })

  it('keeps the provider in the cn region and gives it its own name', () => {
    expect(regionOfTraeProvider(TRAE_PROVIDER)).toBe('cn')
    expect(displayNameOfTraeProvider(TRAE_PROVIDER)).toBe('Trae')
  })
})

describe('the consumer route wire shape', () => {
  it('stamps a per-call session_id on every request', async () => {
    const { client, calls } = recordingClient()
    const result = await client.chatStream(ASK, undefined, 'solo_work_remote')
    expect(result.ok).toBe(true)
    expect(calls).toHaveLength(1)
    expect(typeof calls[0]!.body['session_id']).toBe('string')
    expect((calls[0]!.body['session_id'] as string).length).toBeGreaterThan(8)
  })

  it('gives every call its own session_id', async () => {
    // Measured 2026-12-04 on the live CN consumer gateway: a body carrying one
    // is accepted, and a new-user promo model (minimax-m4) REQUIRES it. So the
    // id is stamped for every call, and what must hold is that it is fresh.
    const { client, calls } = recordingClient()
    await client.chatStream(ASK)
    await client.chatStream(ASK)
    expect(calls[0]!.body['session_id']).not.toBe(calls[1]!.body['session_id'])
  })

  it('reads the ROSTER from the gateway it is pinned to', async () => {
    const asked: string[] = []
    const client = new TraeSoloUpstreamClient({
      credential: async () => credential,
      identity: async () => identity,
      log: () => {},
      fetchImpl: async (url) => {
        asked.push(new URL(String(url)).host)
        return new Response(JSON.stringify({ config_info_list: [{ config_name: 'model-of-solo' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      },
    })
    await client.fetchModels()
    expect(new Set(asked)).toEqual(new Set(['trae-api-cn.mchost.guru']))
  })
})

describe('consumer refusal handling', () => {
  const refusal = 'event:error\ndata:{"code":4001,"message":"We\'re sorry, the param is invalid. Please try with a valid param.","extra":null}\n\n'

  it('does not reinterpret a consumer 200 (the consumer gateway never refuses that way)', async () => {
    const { client } = recordingClient(() => sse(refusal))
    const result = await client.chatStream(ASK)
    expect(result.ok).toBe(true)
  })
})

describe('case-sensitive config_name mapping', () => {
  /** Bridge over a fixed catalog + resolver, recording what reaches the wire. */
  function bridgeWith(catalogRows: Parameters<TraeCatalog['set']>[0], resolver?: (id: string) => { configName: string, function?: string } | undefined) {
    const sent: Record<string, unknown>[] = []
    const upstream: TraeUpstreamClient = {
      async chatStream(bodyJson): Promise<TraeChatResult> {
        sent.push(JSON.parse(bodyJson) as Record<string, unknown>)
        return { ok: true, response: sse('event:output\ndata:{"response":"PONG"}\n\n') }
      },
    }
    const catalog = new TraeCatalog('cn')
    catalog.set(catalogRows)
    return { sent, bridge: new TraeSoloBridge(upstream, catalog, resolver) }
  }

  it('resolves a lowercase request to the row\'s canonical id when nothing maps it', async () => {
    // The discovered row IS the wire id, so the merge emits no wireConfigName.
    const { sent, bridge } = bridgeWith([{ id: 'DeepSeek-V4.1-Flash', name: 'DeepSeek-V4.1-Flash', input: ['text'] }])
    await bridge.chatStream(JSON.stringify({ messages: [], model: 'deepseek-v4.1-flash' }))
    expect(sent[0]!['model']).toBe('DeepSeek-V4.1-Flash')
  })

  it('prefers the row\'s wireConfigName when the merge supplied one', async () => {
    const { sent, bridge } = bridgeWith([{ id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', input: ['text'], wireConfigName: 'DeepSeek-V4.1-Flash', wireFunction: 'solo_work_remote' }])
    await bridge.chatStream(JSON.stringify({ messages: [], model: 'DEEPSEEK-V4.1-FLASH' }))
    expect(sent[0]!['model']).toBe('DeepSeek-V4.1-Flash')
    expect(sent[0]!['function']).toBe('solo_work_remote')
  })

  it('never rewrites a model whose id is already correct', async () => {
    const { sent, bridge } = bridgeWith([{ id: 'glm-5.3-flash', name: 'GLM-5.3-Flash', input: ['text'] }])
    await bridge.chatStream(JSON.stringify({ messages: [], model: 'glm-5.3-flash' }))
    expect(sent[0]!['model']).toBe('glm-5.3-flash')
  })
})

describe('settings schema keeps the wire mapping', () => {
  /** The model row schema as the settings channel rebuilds it. */
  const model = z.object({
    id: z.string().required(),
    name: z.string().required(),
    wireFunction: z.string(),
    wireConfigName: z.string(),
  })

  it('survives a settings round-trip (the 4001 root cause when it is missing)', () => {
    const row = { id: 'deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash', wireFunction: 'solo_work_remote', wireConfigName: 'DeepSeek-V4.1-Flash' }
    const parsed = model(row) as unknown as Record<string, unknown>
    expect(parsed['wireConfigName']).toBe('DeepSeek-V4.1-Flash')
    expect(parsed['wireFunction']).toBe('solo_work_remote')
  })
})

describe('shim dispatches by bearer', () => {
  let shim: TraeShim | undefined
  beforeEach(async () => { shim = undefined })

  async function start(): Promise<{ shim: TraeShim; seen: string[] }> {
    const seen: string[] = []
    const mk = (label: string): TraeUpstreamClient => ({
      async chatStream(): Promise<TraeChatResult> {
        seen.push(label)
        return { ok: true, response: sse(`event:output\ndata:{"response":"${label}"}\n\n`) }
      },
    })
    const routes: TraeShimRoute[] = [{ label: 'solo', client: mk('solo') }, { label: 'enterprise', client: mk('enterprise') }]
    const started = createTraeShim({ catalog: new TraeCatalog('cn'), routes, logger: { warn() {}, error() {} } })
    await started.ready
    shim = started
    return { shim: started, seen }
  }

  async function call(base: string, token: string): Promise<{ status: number; text: string }> {
    const response = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ model: 'glm-5.3-flash', messages: [] }),
    })
    return { status: response.status, text: await response.text() }
  }

  it('gives each route its own secret and routes accordingly', async () => {
    const { shim: started, seen } = await start()
    try {
      const solo = started.tokenOf('solo')
      const enterprise = started.tokenOf('enterprise')
      expect(solo).not.toBe(enterprise)
      expect((await call(started.baseUrl(), solo)).text).toContain('solo')
      expect((await call(started.baseUrl(), enterprise)).text).toContain('enterprise')
      expect(seen).toEqual(['solo', 'enterprise'])
    } finally { await started.close() }
  })

  it('rejects an unknown bearer instead of falling back to a pool', async () => {
    const { shim: started, seen } = await start()
    try {
      const bogus = 'x'.repeat(started.tokenOf('solo').length)
      expect((await call(started.baseUrl(), bogus)).status).toBe(401)
      expect(seen).toEqual([])
    } finally { await started.close() }
  })

  it('keeps the single-client form working (one route, token())', async () => {
    const upstream: TraeUpstreamClient = {
      async chatStream(): Promise<TraeChatResult> { return { ok: true, response: sse('event:output\ndata:{"response":"only"}\n\n') } },
    }
    const started = createTraeShim({ catalog: new TraeCatalog('cn'), client: upstream })
    await started.ready
    try {
      expect(started.tokenOf('solo')).toBe(started.token())
      expect((await call(started.baseUrl(), started.token())).text).toContain('only')
    } finally { await started.close() }
  })
})
