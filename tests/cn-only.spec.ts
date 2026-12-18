import { describe, expect, it } from 'vitest'
import {
  REGION_GATEWAYS,
  TRAE_PANELS,
  assertSupportedRegion,
  isSupportedRegion,
  panelOfKey,
  panelOfProvider,
  providerOfPanel,
  regionOfCredential,
  regionOfHost,
  regionOfPanel,
  regionOfUserRegion,
} from '../src/region.ts'
import { TRAE_PROVIDER, TRAE_PROVIDER_IDS, TRAE_PROVIDERS, routeOfTraeProvider } from '../src/adapter.ts'
import { APP_NAMES, traeStorageCandidates } from '../src/paths.ts'

/**
 * CN-only contract.
 *
 * This fork serves the Trae DOMESTIC (CN) service and nothing else: no
 * international (trae.ai / SG) bucket and no enterprise (tenant) pool. The
 * foreign regions are still RECOGNISED — a credential that claims them is
 * refused locally with a clear verdict instead of being shipped to the wrong
 * gateway (issue #66) — but they are never served, never published as a
 * provider, and never offered as a tab.
 */
describe('CN-only panels', () => {
  it('publishes exactly one panel', () => {
    expect(TRAE_PANELS).toEqual(['cn'])
  })

  it('maps the cn panel onto the consumer provider', () => {
    expect(providerOfPanel('cn')).toBe(TRAE_PROVIDER)
    expect(panelOfProvider(TRAE_PROVIDER)).toBe('cn')
  })

  it('knows no foreign provider id', () => {
    expect(panelOfProvider('trae-global')).toBeUndefined()
    expect(panelOfProvider('trae-enterprise')).toBeUndefined()
  })

  it('rejects a foreign settings key', () => {
    expect(panelOfKey('cn')).toBe('cn')
    expect(panelOfKey('ai')).toBeUndefined()
    expect(panelOfKey('enterprise')).toBeUndefined()
  })

  it('draws every panel on the cn bucket', () => {
    expect(regionOfPanel('cn')).toBe('cn')
  })
})

describe('CN-only providers', () => {
  it('publishes the consumer provider for the cn bucket only', () => {
    expect(TRAE_PROVIDER_IDS.cn).toEqual([TRAE_PROVIDER])
    expect(TRAE_PROVIDERS.cn).toBe(TRAE_PROVIDER)
    expect(Object.keys(TRAE_PROVIDER_IDS)).toEqual(['cn'])
  })

  it('routes every known provider to the consumer pool', () => {
    expect(routeOfTraeProvider(TRAE_PROVIDER)).toBe('solo')
    expect(routeOfTraeProvider('trae-enterprise')).toBeUndefined()
    expect(routeOfTraeProvider('trae-global')).toBeUndefined()
  })
})

describe('CN-only gateways', () => {
  it('serves the cn gateway set only', () => {
    expect(Object.keys(REGION_GATEWAYS)).toEqual(['cn'])
    expect(REGION_GATEWAYS.cn.chat).toBe('https://trae-api-cn.mchost.guru')
  })
})

describe('foreign credentials are refused, never misrouted', () => {
  it('does not serve the international or US buckets', () => {
    expect(isSupportedRegion('cn')).toBe(true)
    expect(isSupportedRegion('ai')).toBe(false)
    expect(isSupportedRegion('us')).toBe(false)
  })

  it('throws a local verdict for an unsupported region', () => {
    expect(() => assertSupportedRegion('ai')).toThrow()
    expect(() => assertSupportedRegion('us')).toThrow()
  })

  it('still recognises the foreign claims', () => {
    expect(regionOfUserRegion('SG')).toBe('ai')
    expect(regionOfUserRegion({ region: 'SG' })).toBe('ai')
    expect(regionOfHost('https://growsg-normal.trae.ai')).toBe('ai')
    expect(regionOfHost('https://grow-normal.traeapi.us')).toBe('us')
  })

  it('refuses a foreign credential before any request is built', () => {
    expect(regionOfCredential({ edition: 'cn', userRegion: 'SG' })).toBe('ai')
    expect(regionOfCredential({ edition: 'cn', host: 'https://growsg-normal.trae.ai' })).toBe('ai')
    expect(regionOfCredential({ edition: 'cn', userRegion: 'CN' })).toBe('cn')
  })
})

describe('CN-only storage candidates', () => {
  it('probes the CN desktop editions only', () => {
    expect(Object.keys(APP_NAMES)).toEqual(['cn', 'solo'])
  })

  it('never yields a foreign edition', () => {
    const editions = new Set(traeStorageCandidates('darwin', '/home/u', {}).map(candidate => candidate.edition))
    expect([...editions].sort()).toEqual(['cn', 'solo'])
  })

  it('does not probe the international CLI home', () => {
    const paths = traeStorageCandidates('linux', '/home/u', { XDG_CONFIG_HOME: '/home/u/.config' })
      .map(candidate => candidate.path)
    expect(paths.some(path => path.includes('.trae/'))).toBe(false)
  })
})
