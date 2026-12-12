import { useEffect, useEffectEvent } from 'react';
import { useHotkeys } from '@tanstack/react-hotkeys';
import { isTypingOrInOverlay } from './useReviewShortcuts.ts';

// Discrete shortcuts use the shared hotkey manager. Held J/K scrolling keeps its frame loop.
export function useReviewMotions({
  enabled,
  onRepositorySearch,
  onFocusFiles,
  onFocusCode,
  onPageScroll,
  onBoundary,
  onChangeJump,
  onHelp,
}: {
  enabled: boolean;
  onRepositorySearch: () => void;
  onFocusFiles: () => void;
  onFocusCode: () => void;
  onPageScroll: (direction: -1 | 1) => void;
  onBoundary: (edge: 'first' | 'last') => void;
  onChangeJump: (direction: -1 | 1) => void;
  onHelp: () => void;
}) {
  function handle(event: KeyboardEvent, action: () => void, allowTyping = false) {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      isTypingOrInOverlay(event.target, allowTyping)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    action();
  }
  function navigateFiles(event: KeyboardEvent, direction: -1 | 1) {
    if (!(event.target instanceof Element)) return;
    const panel = event.target.closest('#review-files');
    if (!panel) return;
    const rows = [
      ...panel.querySelectorAll<HTMLElement>(
        '[role="treeitem"], ul > li > button[title], ul > li > [data-file-row] > button[title]',
      ),
    ];
    const current = event.target.closest('[role="treeitem"], [data-file-row], button[title]');
    const index = rows.findIndex((row) => row === current || current?.contains(row));
    if (index < 0) return;
    handle(event, () => rows[Math.max(0, Math.min(rows.length - 1, index + direction))]?.focus());
  }
  const boundary = useEffectEvent(onBoundary);
  const changeJump = useEffectEvent(onChangeJump);
  const help = useEffectEvent(onHelp);
  useEffect(() => {
    if (!enabled) return;
    let firstG: { time: number; target: EventTarget | null } | undefined;
    function keydown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        isTypingOrInOverlay(event.target) ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey
      ) {
        firstG = undefined;
        return;
      }
      const target = event.target instanceof Element ? event.target : undefined;
      const inTree = !!target?.closest('#review-files');
      const inCode = !!target?.closest('[data-review-diff]');
      if (event.key === '?') {
        firstG = undefined;
        if (!event.repeat) handle(event, help);
        return;
      }
      if (!inTree && !inCode) {
        firstG = undefined;
        return;
      }
      if (inCode && !event.shiftKey && (event.key === '[' || event.key === ']')) {
        firstG = undefined;
        handle(event, () => changeJump(event.key === ']' ? 1 : -1));
        return;
      }
      let edge: 'first' | 'last' | undefined;
      if (event.key.toLowerCase() === 'g' && event.shiftKey) edge = 'last';
      else if (event.key === 'g' && !event.repeat) {
        if (firstG?.target === event.target && performance.now() - firstG.time < 600)
          edge = 'first';
        else firstG = { time: performance.now(), target: event.target };
        if (!edge) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      } else {
        firstG = undefined;
        return;
      }
      firstG = undefined;
      if (!edge || event.repeat) return;
      handle(event, () => {
        if (inTree)
          target?.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: edge === 'first' ? 'Home' : 'End',
              bubbles: true,
              cancelable: true,
            }),
          );
        else boundary(edge);
      });
    }
    const reset = () => {
      firstG = undefined;
    };
    window.addEventListener('keydown', keydown, true);
    window.addEventListener('blur', reset);
    document.addEventListener('focusin', reset);
    document.addEventListener('pointerdown', reset, true);
    return () => {
      window.removeEventListener('keydown', keydown, true);
      window.removeEventListener('blur', reset);
      document.removeEventListener('focusin', reset);
      document.removeEventListener('pointerdown', reset, true);
    };
  }, [enabled]);
  useHotkeys(
    [
      ...(['Control+Shift+[KeyF]', 'Shift+Meta+[KeyF]', 'Alt+Shift+[KeyF]'] as const).map(
        (hotkey) => ({
          hotkey,
          callback: (event: KeyboardEvent) => handle(event, onRepositorySearch, true),
          options: { requireReset: true },
        }),
      ),
      {
        hotkey: 'Control+H',
        callback: (event) =>
          handle(
            event,
            onFocusFiles,
            event.target instanceof Element && !!event.target.closest('#review-files'),
          ),
        options: { requireReset: true },
      },
      {
        hotkey: 'Control+L',
        callback: (event) =>
          handle(
            event,
            onFocusCode,
            event.target instanceof Element && !!event.target.closest('#review-files'),
          ),
        options: { requireReset: true },
      },
      { hotkey: 'J', callback: (event) => navigateFiles(event, 1) },
      { hotkey: 'K', callback: (event) => navigateFiles(event, -1) },
      { hotkey: 'Control+J', callback: (event) => navigateFiles(event, 1) },
      { hotkey: 'Control+K', callback: (event) => navigateFiles(event, -1) },
      { hotkey: 'Control+D', callback: (event) => handle(event, () => onPageScroll(1)) },
      { hotkey: 'Control+U', callback: (event) => handle(event, () => onPageScroll(-1)) },
    ],
    {
      enabled,
      target: window,
      capture: true,
      ignoreInputs: false,
      preventDefault: false,
      stopPropagation: false,
    },
  );
}
