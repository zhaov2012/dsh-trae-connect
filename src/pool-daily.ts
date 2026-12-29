/**
 * The pool's DAILY automatic account choice ("每天自动切到剩余积分最多的那个账号").
 *
 * 与 `src/account-pool.ts` 的分工：
 *   - `account-pool.ts` 的 `rankPool` 是「通用候选排序」（快过期优先），卡片用它排
 *     表格行，出池/冷却判定 `exclusionOf` 也由它统一定义；
 *   - 本模块只管「自动选号」这一条产品规则：**每天选一个常驻账号**（剩余 General
 *     积分最多），一旦选出当天不再因别人分高而换来换去；只有当日账号失效/冷却中
 *     或跨天才重选。
 *
 * 纯逻辑，不碰网络、不碰文件系统；持久化在 `account-pool-store.ts` 的可选 `daily`
 * 字段里（格式版本仍为 1）。
 *
 * @module dsh-trae-connect/pool-daily
 */

import { exclusionOf, type TraePoolAccount, type TraePoolMember } from './account-pool.ts'

/**
 * 日界时区偏移（分钟）：国内版 Trae 的「今天」是 UTC+8，与上游请求头
 * `timezone: 'Asia/Shanghai'`（`src/solo-remote.ts`）一致。显式带偏移而不依赖本机
 * 时区，是为了在 UTC 机器上部署时也不会在 UTC 零点切号。
 */
export const POOL_DAILY_TZ_OFFSET_MINUTES = 8 * 60

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/

/** 当天持久化的选号结果；不含任何凭据。 */
export interface TraePoolDailyPick {
  /** 'YYYY-MM-DD'，按 {@link POOL_DAILY_TZ_OFFSET_MINUTES} 划分。 */
  dayKey: string
  accountId: string
  pickedAtMs: number
  /** 选出时看到的剩余可花积分（展示/诊断用，可缺省）。 */
  creditsTotal?: number
}

export interface TraePoolDailyDecision {
  pick: TraePoolDailyPick | undefined
  /** Whether `pick` differs from `stored` and should be persisted. */
  changed: boolean
}

/** 把 epoch ms 投影成 UTC+8（或指定偏移）的日历日键。 */
export function poolDayKeyOf(
  nowMs: number,
  tzOffsetMinutes: number = POOL_DAILY_TZ_OFFSET_MINUTES,
): string {
  const shifted = new Date(nowMs + tzOffsetMinutes * 60_000)
  const year = String(shifted.getUTCFullYear()).padStart(4, '0')
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const day = String(shifted.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 仅供持久层校验落盘字段形状。 */
export function isTraePoolDailyPick(value: unknown): value is TraePoolDailyPick {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return typeof candidate['dayKey'] === 'string'
    && DAY_KEY_RE.test(candidate['dayKey'])
    && typeof candidate['accountId'] === 'string'
    && candidate['accountId'] !== ''
    && typeof candidate['pickedAtMs'] === 'number'
    && (candidate['creditsTotal'] === undefined || typeof candidate['creditsTotal'] === 'number')
}

/**
 * 在候选里挑「剩余积分最多」的可用账号。
 *
 * 排序键按优先级：
 *   1. 未被排除（复用 `exclusionOf`：冷却中的限流、失效凭据、套餐门都不算可用）；
 *   2. `credits.total`（可花的 General 桶，不是包含 Work 的更宽口径）大者优先，
 *      未知积分按 0 算——绝不让「余额读不出来」排在「确定有余额」前面；
 *   3. 凭据过期时间更晚者（与 `rankPool` 的收尾一致）；
 *   4. account id 字典序小者（保证全序，两次运行不会选出不同结果）。
 */
export function pickDailyAccount(
  members: readonly TraePoolMember[],
  nowMs: number,
): TraePoolAccount | undefined {
  let best: TraePoolMember | undefined
  for (const member of members) {
    if (exclusionOf(member.probe, nowMs) !== undefined) continue
    if (best === undefined || compareCandidates(member, best) < 0) best = member
  }
  return best?.account
}

function compareCandidates(left: TraePoolMember, right: TraePoolMember): number {
  const leftScore = left.credits?.total ?? 0
  const rightScore = right.credits?.total ?? 0
  if (leftScore !== rightScore) return rightScore - leftScore
  const leftExpiry = left.tokenExpiresAtMs ?? 0
  const rightExpiry = right.tokenExpiresAtMs ?? 0
  if (leftExpiry !== rightExpiry) return rightExpiry - leftExpiry
  return left.account.id < right.account.id ? -1 : left.account.id > right.account.id ? 1 : 0
}

/**
 * 决定今天该用哪个账号：
 *   - 已存的选号属于今天、仍是候选成员、且当前可用 → 沿用（哪怕别人现在分更高）；
 *   - 跨天、或当日账号已不可用（限流冷却中 / 退出登录 / 移出池）→ 重新挑一个并落盘；
 *   - 一个可用候选都没有 → 不给出选号；不为「清空旧记录」单独写一次盘（避免每次
 *     轮询都写文件，跨天或旧账号恢复可用时自然会被上面的分支处理）。
 */
export function resolveDailyPick(
  stored: TraePoolDailyPick | undefined,
  members: readonly TraePoolMember[],
  nowMs: number,
  tzOffsetMinutes: number = POOL_DAILY_TZ_OFFSET_MINUTES,
): TraePoolDailyDecision {
  const dayKey = poolDayKeyOf(nowMs, tzOffsetMinutes)
  if (stored !== undefined && stored.dayKey === dayKey) {
    const current = members.find(member => member.account.id === stored.accountId)
    if (current !== undefined && exclusionOf(current.probe, nowMs) === undefined) {
      return { pick: stored, changed: false }
    }
  }
  const winner = pickDailyAccount(members, nowMs)
  if (winner === undefined) return { pick: undefined, changed: false }
  const total = members.find(member => member.account.id === winner.id)?.credits?.total
  return {
    pick: {
      dayKey,
      accountId: winner.id,
      pickedAtMs: nowMs,
      ...total === undefined ? {} : { creditsTotal: total },
    },
    changed: true,
  }
}
