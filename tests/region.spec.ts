import { describe, expect, it } from 'vitest'
import {
  REGION_GATEWAYS,
  regionOfCredential,
  regionOfEdition,
  regionOfHost,
  regionOfUserRegion,
} from '../src/region.ts'
import { regionEnabled, regionStateOf } from '../src/index.ts'
import { nextRegionEnabled, nextRegionSlots, regionEnabledOf } from '../src/status-paths.ts'

describe('regionOfEdition', () => {
  it('maps every edition this build scans onto the CN bucket', () => {
    expect(regionOfEdition('cn')).toBe('cn')
    expect(regionOfEdition('solo')).toBe('cn')
  })
})

describe('regionOfUserRegion', () => {
  it('reads the desktop object shape {region: "CN"|"SG"}', () => {
    expect(regionOfUserRegion({ region: 'CN', _aiRegion: 'CN' })).toBe('cn')
    expect(regionOfUserRegion({ region: 'SG', _aiRegion: 'SG' })).toBe('ai')
  })

  it('accepts bare strings and is case-blind (app logs spell "sg" lowercase)', () => {
    expect(regionOfUserRegion('CN')).toBe('cn')
    expect(regionOfUserRegion('sg')).toBe('ai')
    expect(regionOfUserRegion('SG')).toBe('ai')
    expect(regionOfUserRegion('  ai ')).toBe('ai')
  })

  it('returns undefined for absent or unrecognized claims', () => {
    expect(regionOfUserRegion(undefined)).toBeUndefined()
    expect(regionOfUserRegion('')).toBeUndefined()
    expect(regionOfUserRegion('eu')).toBeUndefined()
    expect(regionOfUserRegion({})).toBeUndefined()
    expect(regionOfUserRegion([1])).toBeUndefined()
  })
})

describe('regionOfHost', () => {
  it('routes trae.ai hosts to ai and trae.cn hosts to cn', () => {
    expect(regionOfHost('https://growsg-normal.trae.ai')).toBe('ai')
    expect(regionOfHost('https://api-sg-central.trae.ai/')).toBe('ai')
    expect(regionOfHost('coresg-normal.trae.ai')).toBe('ai')
    expect(regionOfHost('https://api.trae.cn')).toBe('cn')
    expect(regionOfHost('https://www.trae.com.cn')).toBe('cn')
  })

  it('returns undefined for empty or foreign hosts', () => {
    expect(regionOfHost(undefined)).toBeUndefined()
    expect(regionOfHost('')).toBeUndefined()
    expect(regionOfHost('https://example.com')).toBeUndefined()
  })
})

describe('regionOfCredential', () => {
  it('prefers the userRegion claim over host and edition', () => {
    // The desktop international credential: an SG claim on an SG host.
    expect(regionOfCredential({ edition: 'cn', host: 'https://api-sg-central.trae.ai', userRegion: 'SG' })).toBe('ai')
    // A CN claim wins even when later levels disagree.
    expect(regionOfCredential({ edition: 'solo', host: 'https://growsg-normal.trae.ai', userRegion: 'cn' })).toBe('cn')
  })

  it('falls back to the host suffix, then the edition label', () => {
    expect(regionOfCredential({ edition: 'cn', host: 'https://api-sg-central.trae.ai' })).toBe('ai')
    expect(regionOfCredential({ edition: 'solo', host: 'https://api.trae.cn' })).toBe('cn')
    // CLI tokens carry neither claim nor usable host: the edition decides.
    expect(regionOfCredential({ edition: 'cn', host: 'https://api.trae.cn' })).toBe('cn')
    expect(regionOfCredential({ edition: 'solo' })).toBe('cn')
    // A foreign credential never becomes `cn` by accident: the US cluster is
    // recognised from its host alone, with no claim to lean on.
    expect(regionOfCredential({ edition: 'cn', host: 'https://grow-normal.traeapi.us' })).toBe('us')
  })
})

describe('REGION_GATEWAYS', () => {
  it('publishes the CN gateways only', () => {
    expect(Object.keys(REGION_GATEWAYS)).toEqual(['cn'])
    expect(REGION_GATEWAYS.cn.chat).toBe('https://trae-api-cn.mchost.guru')
    expect(REGION_GATEWAYS.cn.remote).toContain('solo.trae.cn')
    expect(REGION_GATEWAYS.cn.pay).toBe('https://api.trae.cn')
  })

  it('names no foreign host at all', () => {
    // A map that lists a gateway is a map that invites a request to it, so the
    // foreign clusters must not even be named here.
    const serialized = JSON.stringify(REGION_GATEWAYS)
    expect(serialized).not.toContain('trae.ai')
    expect(serialized).not.toContain('traeapi.us')
    expect(serialized).not.toContain('enterprise')
  })
})

describe('regionStateOf (config bucket migration)', () => {
  it('returns the explicit region slot when present', () => {
    const config = {
      regions: {
        cn: { enabledModelIds: ['glm-5.2'] },
      },
      enabledModelIds: ['legacy'],
    }
    expect(regionStateOf(config, 'cn')).toEqual({ enabledModelIds: ['glm-5.2'] })
  })

  it('reads the pre-split flat fields as the CN region', () => {
    const legacy = {
      lastCatalog: [{ id: 'glm-5.2', name: 'GLM-5.2' }],
      enabledModelIds: ['glm-5.2'],
      imageModelIds: ['glm-5.2'],
      contextBudgets: { 'glm-5.2': 200_000 },
    }
    // Pre-split configs were always captured from the CN endpoint, so the flat
    // fields are the CN state exactly.
    expect(regionStateOf(legacy, 'cn')).toEqual(legacy)
  })

  it('never lets a stale foreign slot leak into the CN state', () => {
    // The international slot is gone from this build, but an old profile can
    // still carry one: it must never be read as the CN state. The literal is
    // cast because the shape is deliberately OUTSIDE the current type — that
    // is exactly the case a migrated profile presents.
    const stale = {
      regions: { ai: { enabledModelIds: ['gpt-5.4'] } },
      enabledModelIds: ['glm-5.2'],
    }
    expect(regionStateOf(stale as never, 'cn')).toEqual({ enabledModelIds: ['glm-5.2'] })
  })

  it('ignores absent flat fields instead of materializing undefined keys', () => {
    const state = regionStateOf({}, 'cn')
    expect('lastCatalog' in state).toBe(false)
    expect('enabledModelIds' in state).toBe(false)
    expect('imageModelIds' in state).toBe(false)
    expect('contextBudgets' in state).toBe(false)
  })
})

describe('nextRegionSlots (card save merge)', () => {
  it('writes only the signed-in region and carries every other slot untouched', () => {
    const existing = {
      cn: { enabledModelIds: ['glm-5.2'], lastCatalog: [], imageModelIds: [], contextBudgets: { 'glm-5.2': 200_000 } },
      ai: { enabledModelIds: ['gpt-5.4'], lastCatalog: [], imageModelIds: [], contextBudgets: {} },
    }
    const next = nextRegionSlots(existing, 'cn', {
      lastCatalog: [{ id: 'gemini-3.1-pro', name: 'Gemini-3.1-Pro-Preview', input: ['text'] }],
      enabledModelIds: ['gemini-3.1-pro'],
      imageModelIds: [],
      contextBudgets: {},
    })
    // The cn slot is the new write.
    expect(next['cn']).toMatchObject({ enabledModelIds: ['gemini-3.1-pro'] })
    // A stale foreign slot is carried byte-for-byte: this build never writes
    // it, but it must not lose the user's data either.
    expect(next['ai']).toEqual(existing['ai'])
  })

  it('tolerates an absent or malformed stored regions value', () => {
    expect(nextRegionSlots(undefined, 'cn', { enabledModelIds: [] })).toEqual({ cn: { enabledModelIds: [] } })
    expect(nextRegionSlots('garbage', 'cn', { enabledModelIds: [] })).toEqual({ cn: { enabledModelIds: [] } })
    expect(nextRegionSlots([1, 2], 'cn', { enabledModelIds: [] })).toEqual({ cn: { enabledModelIds: [] } })
  })
})

/**
 * Issue #11: a user who never uses one side must be able to switch that
 * provider off entirely. The switch is OPT-OUT — only an explicit `false`
 * disables — so every configuration written before it existed (including the
 * pre-region-split flat fields, which have no `enabled` key at all) keeps both
 * providers running exactly as before.
 */
describe('region enable switch', () => {
  it('defaults to enabled for absent slots, empty configs and legacy flat fields', () => {
    expect(regionEnabled({}, 'cn')).toBe(true)
    expect(regionEnabled({ regions: { cn: {} } }, 'cn')).toBe(true)
    // A pre-split config has no slot and no `enabled`: still on.
    expect(regionEnabled({ enabledModelIds: ['glm-5.2'] }, 'cn')).toBe(true)
  })

  it('disables only the slot carrying an explicit false', () => {
    expect(regionEnabled({ regions: { cn: { enabled: false } } }, 'cn')).toBe(false)
    expect(regionEnabled({ regions: { cn: { enabled: true } } }, 'cn')).toBe(true)
    // A stale foreign slot never switches the CN provider off. Cast: the shape
    // is outside the current type on purpose, since only a migrated profile
    // can carry it.
    expect(regionEnabled({ regions: { cn: { enabled: true }, ai: { enabled: false } } } as never, 'cn')).toBe(true)
  })

  it('reads the same rule from the card side (regionEnabledOf)', () => {
    // The card cannot import regionEnabled (it takes a whole Config), so the
    // two halves read the rule through different functions. They must agree on
    // every shape, or the checkbox would show a state the Host disagrees with.
    const shapes: unknown[] = [
      undefined,
      {},
      { cn: {} },
      { cn: { enabled: true } },
      { cn: { enabled: false } },
      { ai: { enabled: false } },
      'garbage',
      [1, 2],
    ]
    for (const regions of shapes) {
      expect(regionEnabledOf(regions, 'cn')).toBe(regionEnabled({ regions: regions as never }, 'cn'))
    }
  })

  it('toggles only the flag and preserves the region\'s model state', () => {
    const existing = {
      cn: { enabled: true, enabledModelIds: ['glm-5.2'], imageModelIds: ['glm-5.2'], contextBudgets: { 'glm-5.2': 200_000 }, lastCatalog: [{ id: 'glm-5.2', name: 'GLM-5.2' }] },
      ai: { enabledModelIds: ['gpt-5.4'] },
    }
    const off = nextRegionEnabled(existing, 'cn', false)
    // The flag flips; every other field of that slot survives the round trip —
    // switching a provider off must never discard the user's model picks.
    expect(off['cn']).toEqual({ ...existing.cn, enabled: false })
    // A stale foreign slot is carried byte-for-byte.
    expect(off['ai']).toEqual(existing.ai)
    // And switching back on restores the same slot.
    expect(nextRegionEnabled(off, 'cn', true)['cn']).toEqual(existing.cn)
  })

  it('toggles a panel that has no slot yet without inventing sibling fields', () => {
    const off = nextRegionEnabled(undefined, 'cn', false)
    expect(off).toEqual({ cn: { enabled: false } })
    expect(regionEnabledOf(off, 'cn')).toBe(false)
    // A stale foreign slot keeps its own flag: the toggle never reaches it.
    const withStale = nextRegionEnabled({ ai: { enabled: true } }, 'cn', false)
    expect(withStale['ai']).toEqual({ enabled: true })
  })

  /**
   * REGRESSION (shipped bug): the card passed the WHOLE settings section where
   * the `regions` map was expected. `regionEnabledOf` then looked up
   * `section['cn']` — absent — and answered `true` no matter what was stored, so
   * the checkbox stayed checked and clicking it appeared to do nothing even
   * though the write had actually succeeded. Both shapes must now agree.
   */
  it('reads the on/off flag from the whole settings section AND from the regions map', () => {
    // CN-only build: the `ai` slot below is deliberately outside the type (a
    // migrated profile can still carry one), so the shape is cast. Its presence
    // is the point — a stale sibling must not change the CN answer.
    const section = {
      authFile: '/tmp/x.json',
      edition: 'auto',
      accounts: { cn: 'a', ai: 'b' },
      regions: { cn: { enabled: false, enabledModelIds: ['glm-5.2'] }, ai: { enabled: true } },
    }
    // The `regions` map (what the Host and the fixed card pass).
    expect(regionEnabledOf(section.regions, 'cn')).toBe(false)
    // The whole section (what the buggy card passed). Must NOT silently be true.
    expect(regionEnabledOf(section, 'cn')).toBe(false)
    // A section whose `regions` key is absent still reads as "everything on".
    expect(regionEnabledOf({ authFile: '/tmp/x.json' }, 'cn')).toBe(true)
  })

  /**
   * REGRESSION (ported from the sibling workbuddy plugin, its 5.5.x line): the
   * old rule was "has a `regions` key ⇒ the caller passed the whole section".
   * But the `regions` MAP can carry a `regions` key of its OWN — an earlier
   * build wrote sibling field names into it (`accounts`, `regions` and
   * `cliBridge` were all found sitting beside `cn` in a live profile). Hopping
   * there reads a DIFFERENT, older copy of the same panel, so a saved flag (or
   * a saved pool order) read back as absent and looked unsaved while the file
   * still held it.
   *
   * The shallow copy is the truth here; the nested one is the stale duplicate.
   * The shape decides: a map's keys ARE panel ids.
   */
  it('does NOT hop a layer when the regions MAP itself carries a stale `regions` key', () => {
    const dirtyMap = {
      regions: { cn: { enabled: true } }, // stale duplicate
      cliBridge: { enabled: false },
      cn: { enabled: false }, // the real slot
    }
    expect(regionEnabledOf(dirtyMap, 'cn'), 'must read the shallow slot').toBe(false)
    // The whole section still hops, because none of ITS OWN keys is a panel id.
    expect(regionEnabledOf({ regions: dirtyMap, authFile: '/tmp/x.json' }, 'cn')).toBe(false)
  })

  it('returns the regions map (not the whole section) from a toggle', () => {
    // `settingsScope.set('regions', ...)` writes the returned value verbatim, so
    // returning the whole section here would nest the document one level deep.
    const section = { authFile: '/tmp/x.json', regions: { cn: { enabledModelIds: ['glm-5.2'] } } }
    const fromSection = nextRegionEnabled(section, 'cn', false)
    const fromMap = nextRegionEnabled(section.regions, 'cn', false)
    expect(fromSection).toEqual({ cn: { enabledModelIds: ['glm-5.2'], enabled: false } })
    // Both call styles must produce the identical map, and never a 'regions' key.
    expect(fromSection).toEqual(fromMap)
    expect('regions' in fromSection).toBe(false)
    // Round trip: what we wrote reads back as disabled.
    expect(regionEnabledOf(fromSection, 'cn')).toBe(false)
  })
})
