import { useEffect, useEffectEvent } from 'react';
import type { ReviewAction, ReviewKeys, ReviewLeader } from '../../shared/contracts/settings.ts';
import { matchesReviewLeader } from '../lib/reviewShortcuts.ts';

export function isTypingOrInOverlay(target: EventTarget | null, allowTyping = false): boolean {
  if (target instanceof Element) {
    if (target.closest('[data-review-agent-popup]')) return true;
    const editable = target.closest(
      'input, textarea, select, [role="textbox"], [contenteditable]:not([contenteditable="false"])',
    );
    // Monaco's read-only input is focusable. It must not require a click before J/K works,
    // and focusing it must not turn the shortcuts off either. Its find input still blocks them.
    const readOnlyInput =
      editable?.closest('[data-review-diff]') &&
      editable.matches('.native-edit-context, .inputarea');
    if (editable && !readOnlyInput && !allowTyping) return true;
  }
  return [
    ...document.querySelectorAll(
      '[role="dialog"]:not([data-review-agent-popup]), [role="alertdialog"], [role="menu"], [role="listbox"]',
    ),
  ].some(
    (element) =>
      element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden',
  );
}

export function useReviewShortcuts(
  leader: ReviewLeader,
  keys: ReviewKeys,
  actions: Record<ReviewAction, () => void>,
  scroll: {
    start: (direction: -1 | 1) => void;
    stop: () => void;
    cancel: () => void;
  },
  // What Escape does, if anything. Fields and open dialogs keep their own use of the key.
  onEscape?: () => void,
  enabled = true,
) {
  const performAction = useEffectEvent((action: ReviewAction) => actions[action]());
  const startScroll = useEffectEvent((direction: -1 | 1) => scroll.start(direction));
  const stopScroll = useEffectEvent(() => scroll.stop());
  const cancelScroll = useEffectEvent(() => scroll.cancel());
  const pressEscape = useEffectEvent((event: KeyboardEvent) => {
    if (!onEscape) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) onEscape();
  });

  useEffect(() => {
    if (!enabled) return;
    let scrollingKey: string | undefined;
    const cancel = () => {
      scrollingKey = undefined;
      cancelScroll();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || isTypingOrInOverlay(event.target)) {
        cancel();
        return;
      }
      if (event.key === 'Escape') {
        cancel();
        pressEscape(event);
        return;
      }
      const key = event.key.toLowerCase();
      if (
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.shiftKey &&
        (key === 'j' || key === 'k') &&
        event.target instanceof Element &&
        event.target.closest('[data-review-diff]')
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (scrollingKey !== key) {
          scrollingKey = key;
          startScroll(key === 'j' ? 1 : -1);
        }
        return;
      }
      if (scrollingKey) cancel();
      // Fixed navigation motions take precedence over configurable review actions.
      if (
        event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.shiftKey &&
        ['h', 'j', 'k', 'l', 'd', 'u'].includes(key)
      )
        return;
      if (
        event.code === 'KeyF' &&
        event.shiftKey &&
        (event.ctrlKey || event.metaKey || event.altKey)
      )
        return;
      if (!matchesReviewLeader(event, leader)) return;
      const chordKey = /^Key[A-Z]$/.test(event.code) ? event.code.slice(3).toLowerCase() : key;
      const action = (Object.keys(keys) as ReviewAction[]).find((name) => keys[name] === chordKey);
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      // A held approval key must not approve a succession of files.
      if (!event.repeat) performAction(action);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === scrollingKey) {
        scrollingKey = undefined;
        stopScroll();
      }
    };
    const onFocus = (event: FocusEvent) => {
      if (
        isTypingOrInOverlay(event.target) ||
        !(event.target instanceof Element) ||
        !event.target.closest('[data-review-diff]')
      )
        cancel();
    };
    const onVisibility = () => {
      if (document.hidden) cancel();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', cancel);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('pointerdown', cancel, true);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancel();
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('pointerdown', cancel, true);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [leader, keys, enabled]);
}
