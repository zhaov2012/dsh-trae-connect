/**
 * The second step of a row's Delete: a bubble that asks before it acts.
 *
 * Deleting an account is irreversible in a way the row itself cannot show. It
 * erases THIS plugin's credential copy AND signs the account out of the Trae
 * desktop app (`storage.json`), and the account's pool membership, its draft
 * selection and the serving binding go with it. One click on one button in a
 * column of similar buttons is one mis-click away from losing a working
 * account, so the button only ARMS a bubble; the delete happens when the user
 * confirms inside it.
 *
 * The bubble is portaled to `document.body` and fixed-positioned, so the pool
 * card's own overflow cannot clip it, and it hangs off its trigger with the
 * same geometry the composer panel uses (`useAnchoredPosition`).
 *
 * WHY IT IS MOUNTED ONLY WHILE OPEN (the shell keeps such bubbles in the DOM
 * and toggles opacity): a bubble that stays in the DOM while it is closed is
 * still in the accessibility tree, and its buttons are still focusable — which
 * is both an `aria-hidden`-with-focusable-children violation and a keyboard
 * trap. Mounting it on open keeps the closed state out of the tree entirely;
 * the entry animation replaces the transition the always-mounted bubble would
 * have had, and the bubble is still measurable when it opens (the placement
 * measures it in the same commit that mounts it).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPosition, useDismissOnOutsidePointer } from './popover.ts'
import type { TraeSettingsKey } from './locales.ts'

/** The card's translator: a key, optionally with parameters. */
export type DeleteConfirmT = (key: TraeSettingsKey, params?: Record<string, unknown> | undefined) => string

export interface DeleteConfirmProps {
  /** The account the bubble names, so the question is not a bare 「delete?」. */
  accountName: string
  /** The trigger's caption (idle or in-flight). */
  caption: string
  /** The trigger's accessible name, which spells out what the delete does. */
  ariaLabel: string
  /** True when the row is not actionable at all (busy, or settings read-only). */
  disabled: boolean
  /** True while the delete is in flight. */
  deleting: boolean
  /** True when THIS row's bubble is the open one. */
  open: boolean
  /** Open this row's bubble. */
  onOpen: () => void
  /** Close the bubble without deleting. */
  onClose: () => void
  /** The user confirmed: delete. */
  onConfirm: () => void
  t: DeleteConfirmT
  /** Override the bubble question when the action is a non-destructive removal. */
  question?: string
}

export function DeleteConfirm({ accountName, caption, ariaLabel, disabled, deleting, open, onOpen, onClose, onConfirm, t, question }: DeleteConfirmProps): ReactElement {
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const bubbleRef = useRef<HTMLDivElement | null>(null)
  const [arrowLeft, setArrowLeft] = useState<number | undefined>(undefined)
  // A signal for the shared hook: when the trigger MOVES, the bubble has to
  // be placed again. The hook re-places on scroll and resize, but it cannot
  // see the anchor move (the roster is polled, rows come and go, the save bar
  // appears) — so the button's box is watched here and the signal is bumped.
  const [reposition, setReposition] = useState(0)
  // Whether the bubble has been open at least once, so the close path knows
  // this is a close and not the initial mount.
  const wasOpenRef = useRef(false)

  // The bubble hangs ABOVE the button: the row's action column is at the right
  // edge of the card, so a bubble below it would fall out of the panel.
  const position = useAnchoredPosition({
    open,
    anchorRef: triggerRef,
    panelRef: bubbleRef,
    side: 'top',
    align: 'end',
    gap: 9,
    margin: 12,
  }, reposition)

  const requestClose = useCallback((next: boolean) => { if (!next) onClose() }, [onClose])
  useDismissOnOutsidePointer(triggerRef, open, requestClose, bubbleRef)

  // Escape is the keyboard's way out of the bubble. The panel is portaled to
  // `document.body` and traps no focus, so this listener is the only way out
  // for a keyboard user.
  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
  }, [open, onClose])

  // Move the focus into the bubble so a keyboard user is INSIDE the question
  // rather than back on the row behind it — and put it back on the button when
  // the bubble closes.
  //
  // The bubble is portaled and UNMOUNTED when it closes, so the focused node
  // disappears and the browser drops the focus to `<body>`: a keyboard user
  // would be stranded at the top of the document with no idea what happened.
  // The ARIA dialog rule is to give the focus back to the invoking element —
  // but only if the focus was actually lost. If it is somewhere else already
  // (the user clicked another control), that control owns it now.
  useEffect(() => {
    if (open) {
      wasOpenRef.current = true
      bubbleRef.current?.focus()
      return
    }
    if (!wasOpenRef.current) return
    wasOpenRef.current = false
    const active = document.activeElement
    if (active === null || active === document.body) triggerRef.current?.focus()
  }, [open])

  /**
   * The arrow points at the button that armed the bubble.
   *
   * The bubble is aligned to the button's RIGHT edge (it hangs off the row's
   * action column, which sits at the card's right edge), so the arrow's offset
   * is the distance from the bubble's left edge to the button's centre — kept
   * inside the bubble so it never hangs over the edge.
   */
  useLayoutEffect(() => {
    if (!open) {
      setArrowLeft(undefined)
      return undefined
    }
    const place = (): void => {
      const trigger = triggerRef.current
      const bubble = bubbleRef.current
      if (trigger === null || bubble === null) return
      const bubbleRect = bubble.getBoundingClientRect()
      // A zero measurement means the bubble is not laid out yet (or jsdom):
      // leave the arrow at its default rather than pinning it to an edge.
      if (bubbleRect.width === 0) return
      const triggerRect = trigger.getBoundingClientRect()
      const centre = triggerRect.left + triggerRect.width / 2
      const limit = Math.max(0, bubbleRect.width - 18)
      setArrowLeft(Math.min(Math.max(centre - bubbleRect.left, 9), limit))
    }
    place()
    // No scroll/resize listeners here: the shared hook re-places the bubble on
    // both, and a re-place changes `position`, which re-runs this effect with
    // the button's CURRENT box.
    return undefined
  }, [open, position])

  /**
   * Keep the bubble on its button.
   *
   * The bubble is fixed-positioned, so it does not move with the page: if the
   * rows above it are re-ordered, a bar appears, or the roster changes, the
   * button moves and the bubble stays where it was — hanging over a DIFFERENT
   * row while still naming the account the user asked about. The shared hook
   * cannot see that (it re-places on scroll and resize, not on the anchor
   * moving), so the button's box is watched here.
   *
   * The watch is a frame loop, not an observer: a row can move without
   * changing size, and no event reports that.
   */
  useEffect(() => {
    if (!open) return undefined
    const trigger = triggerRef.current
    if (trigger === null) return undefined
    // A button with no box cannot move — jsdom has no layout at all, and a
    // hidden button is not on screen. Nothing to watch, and nothing to keep
    // awake where there are no frames to run.
    const start = trigger.getBoundingClientRect()
    if (start.width === 0 && start.height === 0) return undefined
    if (typeof requestAnimationFrame !== 'function') return undefined
    let frame = 0
    let lastTop = start.top
    let lastLeft = start.left
    const watch = (): void => {
      const current = triggerRef.current
      if (current !== null) {
        const rect = current.getBoundingClientRect()
        if (rect.top !== lastTop || rect.left !== lastLeft) {
          lastTop = rect.top
          lastLeft = rect.left
          setReposition(value => value + 1)
        }
      }
      frame = requestAnimationFrame(watch)
    }
    frame = requestAnimationFrame(watch)
    return () => { cancelAnimationFrame(frame) }
  }, [open])

  const style: CSSProperties = position ?? { visibility: 'hidden', left: 0, top: 0 }

  return (
    <span className="dsm-trae-pool-delete-wrap">
      <button
        ref={triggerRef}
        type="button"
        className="dsm-btn dsm-btn-outline-danger dsm-trae-pool-delete"
        disabled={disabled || deleting}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => { if (open) { onClose() } else { onOpen() } }}
      >
        {caption}
      </button>
      {open
        ? createPortal(
            <div
              ref={bubbleRef}
              className="dsm-trae-pool-confirm"
              role="dialog"
              tabIndex={-1}
              aria-label={question ?? t('row.poolDeleteConfirmQuestion', { accountName })}
              style={style}
            >
              <span className="dsm-trae-pool-confirm-text">{question ?? t('row.poolDeleteConfirmQuestion', { accountName })}</span>
              <button
                type="button"
                className="dsm-trae-pool-confirm-cancel"
                onClick={onClose}
              >
                {t('row.poolDeleteConfirmCancel')}
              </button>
              <button
                type="button"
                className="dsm-trae-pool-confirm-ok"
                aria-label={t('row.poolDeleteConfirmOkAria', { accountName })}
                onClick={onConfirm}
              >
                {t('row.poolDeleteConfirmOk')}
              </button>
              <span className="dsm-trae-pool-confirm-arrow" style={arrowLeft === undefined ? undefined : { left: arrowLeft }} aria-hidden="true" />
            </div>,
            document.body,
          )
        : null}
    </span>
  )
}
