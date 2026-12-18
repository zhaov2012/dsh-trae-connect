/**
 * The card's 「网页登录」 control: sign in to Trae CN with a browser, with no
 * desktop app installed and no automation of the login itself.
 *
 * WHY THE USER LOGS IN PERSONALLY: TRAE's credential flow is a browser OAuth
 * (PKCE). The desktop app is only an Electron shell around it. This component
 * therefore asks the USER to do the one step that needs a human — pressing
 * 「授权」 on the Trae page — and takes care of everything else: building the
 * authorization URL, keeping the device identity, exchanging the code, and
 * storing the credential in the Host.
 *
 * TWO WAYS IN, because one of them always fails for somebody:
 *  - The browser opens on the machine that runs DSH. When the callback comes
 *    back to a loopback port, the Host finishes the login by itself.
 *  - The callback URL is pasted back by hand. This is the path for a headless
 *    box, an SSH session, a browser on another machine, or a machine where the
 *    loopback port could not be bound. The URL the browser lands on still
 *    carries the authorization code, so pasting it is enough.
 *
 * The component never sees a token: the Host's route answers with the state of
 * the attempt and the account name, and the credential stays in the Host's
 * store, exactly like every other sign-in path.
 *
 * @module dsh-trae-connect/client/TraeWebLogin
 */

import { createElement as h, useCallback, useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { TRAE_WEB_LOGIN_PATH } from '../status-paths.ts'
import type { TraePanel } from '../region.ts'
import type { TraeSettingsKey } from './locales.ts'
import { resolveRequestUrl } from './request-url.ts'

/** How often the attempt's state is read while the user is signing in. */
const POLL_INTERVAL_MS = 1_500

/** One started attempt, as the Host describes it. */
interface Attempt {
  sessionId: string
  authUrl: string
  callbackUrl: string
  expiresAtMs: number
}

/** What the component is doing, in the order it can happen. */
type Phase =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'pending', attempt: Attempt }
  | { kind: 'signed-in', accountName: string }
  | { kind: 'failed', message: string }

/** The Host's answer about one attempt. */
interface AttemptStatus {
  phase: 'pending' | 'signed-in' | 'failed' | 'expired' | 'cancelled'
  accountName?: string
  error?: string
}

export interface TraeWebLoginProps {
  t: (key: TraeSettingsKey, params?: Record<string, unknown>) => string
  /**
   * The panel this control belongs to.
   *
   * Only the domestic panel has a browser login: the flow signs in a PERSONAL
   * Trae CN account, and the enterprise panel bills tenant accounts only — a
   * browser login there would produce an account the panel refuses to serve.
   */
  panel: TraePanel
  /**
   * Called after a login succeeded, so the card re-reads the region's snapshot
   * and the new account appears without the page being closed and reopened.
   */
  onSignedIn?: () => void | Promise<unknown>
}

/** The route for one region, with the extra query a call needs. */
function routeOf(panel: TraePanel, params: Record<string, string>): string {
  const search = new URLSearchParams({ region: panel, ...params })
  return resolveRequestUrl(`${TRAE_WEB_LOGIN_PATH}?${search.toString()}`)
}

/** The message to show for a phase the Host reported. */
function failureText(t: TraeWebLoginProps['t'], status: AttemptStatus): string {
  if (status.error !== undefined && status.error !== '') return status.error
  if (status.phase === 'expired') return t('row.webLoginExpired')
  if (status.phase === 'cancelled') return t('row.webLoginCancelled')
  return t('row.webLoginFailed', { message: status.phase })
}

export function TraeWebLogin({ t, panel, onSignedIn }: TraeWebLoginProps): ReactElement {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [pasted, setPasted] = useState('')
  const [busy, setBusy] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  /** Read the attempt's state; `undefined` means the Host no longer knows it. */
  const readStatus = useCallback(async (sessionId: string): Promise<AttemptStatus | undefined> => {
    try {
      const response = await fetch(routeOf(panel, { sessionId }), {
        method: 'GET',
        headers: { accept: 'application/json' },
        credentials: 'same-origin',
      })
      const body = await response.json() as AttemptStatus & { error?: string }
      if (!response.ok) return undefined
      return body
    } catch {
      return undefined
    }
  }, [panel])

  /** Apply the Host's answer to the attempt. */
  const applyStatus = useCallback((status: AttemptStatus): void => {
    if (!mounted.current) return
    if (status.phase === 'signed-in') {
      setPhase({ kind: 'signed-in', accountName: status.accountName ?? '' })
      return
    }
    if (status.phase === 'pending') return
    setPhase({ kind: 'failed', message: failureText(t, status) })
  }, [t])

  // Poll while the user signs in. The loop stops on its own as soon as the
  // attempt leaves the pending phase, because the effect's dependency is the
  // attempt itself.
  useEffect(() => {
    if (phase.kind !== 'pending') return
    const sessionId = phase.attempt.sessionId
    let stopped = false
    const timer = setInterval(() => {
      void readStatus(sessionId).then(status => {
        if (stopped || status === undefined) return
        applyStatus(status)
      })
    }, POLL_INTERVAL_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [phase, readStatus, applyStatus])

  /** Start an attempt. `open` decides whether a browser is launched. */
  const start = async (open: boolean): Promise<void> => {
    setBusy(true)
    setPhase({ kind: 'starting' })
    try {
      const response = await fetch(routeOf(panel, {}), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ open }),
      })
      const body = await response.json() as Attempt & { error?: string }
      if (!mounted.current) return
      if (!response.ok || typeof body.sessionId !== 'string') {
        setPhase({ kind: 'failed', message: body.error ?? `HTTP ${response.status}` })
        return
      }
      setPasted('')
      setPhase({ kind: 'pending', attempt: body })
    } catch (error: unknown) {
      if (mounted.current) {
        setPhase({ kind: 'failed', message: error instanceof Error ? error.message : String(error) })
      }
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  /** Finish an attempt from a pasted callback URL. */
  const submitCallback = async (): Promise<void> => {
    if (phase.kind !== 'pending') return
    const url = pasted.trim()
    if (url === '') return
    setBusy(true)
    try {
      const response = await fetch(routeOf(panel, {}), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'callback', sessionId: phase.attempt.sessionId, callbackUrl: url }),
      })
      const body = await response.json() as AttemptStatus & { error?: string }
      if (!mounted.current) return
      if (!response.ok) {
        setPhase({ kind: 'failed', message: body.error ?? `HTTP ${response.status}` })
        return
      }
      applyStatus(body)
    } catch (error: unknown) {
      if (mounted.current) {
        setPhase({ kind: 'failed', message: error instanceof Error ? error.message : String(error) })
      }
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  /** Give up on the attempt. */
  const cancel = async (): Promise<void> => {
    if (phase.kind !== 'pending') return
    const sessionId = phase.attempt.sessionId
    setBusy(true)
    try {
      await fetch(routeOf(panel, { action: 'cancel', sessionId }), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({}),
      })
    } catch {
      // A cancel that could not be delivered is still a cancel as far as the
      // user is concerned: the attempt expires on its own.
    } finally {
      if (mounted.current) {
        setBusy(false)
        setPhase({ kind: 'failed', message: t('row.webLoginCancelled') })
      }
    }
  }

  // A successful login hands the new credential to the card.
  useEffect(() => {
    if (phase.kind !== 'signed-in') return
    void onSignedIn?.()
  }, [phase, onSignedIn])

  const attempt = phase.kind === 'pending' ? phase.attempt : undefined

  return (
    <div className="dsm-trae-web-login">
      <div className="dsm-trae-web-login-head">
        <span className="dsm-trae-web-login-label">{t('row.webLoginLabel')}</span>
        <span className="dsm-trae-web-login-hint">{t('row.webLoginHint')}</span>
      </div>
      <div className="dsm-trae-web-login-actions">
        <button
          type="button"
          className="dsm-btn dsm-btn-outline"
          disabled={busy}
          onClick={() => { void start(true) }}
        >
          {phase.kind === 'starting' ? t('row.webLoginStarting') : t('row.webLoginButton')}
        </button>
        {/* The second entry is the one that works on a machine with no
            browser: it starts the attempt without opening anything, so the
            URL can be copied to another machine and the callback pasted back. */}
        <button
          type="button"
          className="dsm-btn dsm-btn-outline"
          disabled={busy}
          onClick={() => { void start(false) }}
        >
          {t('row.webLoginNoBrowser')}
        </button>
      </div>
      {attempt === undefined
        ? null
        : <div className="dsm-trae-web-login-pending">
          <p className="dsm-trae-web-login-note" role="status">{t('row.webLoginPending')}</p>
          <label className="dsm-trae-web-login-url-label" htmlFor="dsm-trae-web-login-url">
            {t('row.webLoginAuthUrl')}
          </label>
          <input
            id="dsm-trae-web-login-url"
            className="dsm-trae-web-login-url"
            type="text"
            readOnly
            value={attempt.authUrl}
          />
          <a className="dsm-trae-web-login-link" href={attempt.authUrl} target="_blank" rel="noreferrer">
            {t('row.webLoginOpen')}
          </a>
          <p className="dsm-trae-web-login-note">{t('row.webLoginCallbackHint')}</p>
          <label className="dsm-trae-web-login-url-label" htmlFor="dsm-trae-web-login-paste">
            {t('row.webLoginPasteLabel')}
          </label>
          <input
            id="dsm-trae-web-login-paste"
            className="dsm-trae-web-login-url"
            type="text"
            value={pasted}
            placeholder={t('row.webLoginPastePlaceholder')}
            onChange={event => { setPasted(event.target.value) }}
          />
          <div className="dsm-trae-web-login-actions">
            <button
              type="button"
              className="dsm-btn dsm-btn-outline"
              disabled={busy || pasted.trim() === ''}
              onClick={() => { void submitCallback() }}
            >
              {t('row.webLoginSubmit')}
            </button>
            <button
              type="button"
              className="dsm-btn dsm-btn-outline"
              disabled={busy}
              onClick={() => { void cancel() }}
            >
              {t('row.webLoginCancel')}
            </button>
          </div>
        </div>}
      {phase.kind === 'signed-in'
        ? <p className="dsm-trae-web-login-ok" role="status">
          {t('row.webLoginSignedIn', { account: phase.accountName })}
        </p>
        : null}
      {phase.kind === 'failed'
        ? <p className="dsm-trae-web-login-error" role="status">{phase.message}</p>
        : null}
    </div>
  )
}
