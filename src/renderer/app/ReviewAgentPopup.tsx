import { useQueryClient } from '@tanstack/react-query';
import { Popover } from '@base-ui/react/popover';
import { ArrowUp, Grip, GripHorizontal, MessagesSquare, Minus, Plus } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
  type PointerEvent,
  type KeyboardEvent,
} from 'react';
import type { AgentTask } from '../../shared/contracts/agent-tasks.ts';
import {
  findingCategoryLabels,
  type ReviewFinding,
} from '../../shared/contracts/review-findings.ts';
import type {
  ReviewLineReference,
  ReviewQuestionContext,
} from '../../shared/contracts/review-questions.ts';
import { Button } from '../components/Button/Button.tsx';
import { FindingItem } from '../components/FindingItem/FindingItem.tsx';
import { IconButton } from '../components/IconButton/IconButton.tsx';
import { Markdown } from '../components/Markdown/Markdown.tsx';
import { Tabs, TabPanel } from '../components/Tabs/Tabs.tsx';
import { ToggleGroup } from '../components/ToggleGroup/ToggleGroup.tsx';
import { AgentActivity } from './AgentActivity.tsx';
import styles from './ReviewAgentPopup.module.css';
import {
  agentSizeKey,
  clampAgentBox,
  defaultAgentSize,
  placeReviewAgent,
  resizeReviewAgent,
  type AgentBox,
  type SelectionBounds,
} from '../lib/reviewAgentPosition.ts';

type PopupTab = 'agent' | 'findings';

interface ReviewAgentPopupProps {
  inline?: boolean;
  selectionAnchor?: SelectionBounds;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hidden: boolean;
  pullRequestLabel: string;
  // The review is of a branch that isn't a pull request yet.
  local?: boolean;
  context?: ReviewQuestionContext;
  reference?: ReviewLineReference;
  onComment?: () => void;
  task?: AgentTask;
  agentsLoading: boolean;
  agentsError: boolean;
  findings: readonly ReviewFinding[];
  findingsLoading: boolean;
  findingsError: boolean;
  onOpenFinding: (selection: number | 'new') => void;
}

export function ReviewAgentPopup({
  inline = false,
  selectionAnchor,
  open,
  onOpenChange,
  hidden,
  pullRequestLabel,
  local = false,
  context,
  reference,
  onComment,
  task,
  agentsLoading,
  agentsError,
  findings,
  findingsLoading,
  findingsError,
  onOpenFinding,
}: ReviewAgentPopupProps) {
  const [view, setView] = useState<{ tab: PopupTab; reference?: ReviewLineReference }>({
    tab: 'agent',
    reference,
  });
  if (reference !== view.reference) setView({ tab: 'agent', reference });
  const [filter, setFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const input = useRef<HTMLInputElement>(null);
  const openingComment = useRef(false);
  const pendingComment = useRef<(() => void) | null>(null);
  const visible = open && !hidden;

  const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });
  const [box, setBox] = useState<AgentBox>(() => {
    let size = defaultAgentSize;
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(agentSizeKey) ?? 'null');
      if (
        saved &&
        typeof saved === 'object' &&
        'width' in saved &&
        'height' in saved &&
        typeof saved.width === 'number' &&
        Number.isFinite(saved.width) &&
        typeof saved.height === 'number' &&
        Number.isFinite(saved.height)
      )
        size = { width: saved.width, height: saved.height };
    } catch {
      /* Storage can be unavailable. The popup still works. */
    }
    return placeReviewAgent(undefined, size, viewport());
  });
  const popup = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ mode: 'move' | 'resize'; x: number; y: number; box: AgentBox } | null>(
    null,
  );
  const [moving, setMoving] = useState(false);
  const [placement, setPlacement] = useState({ visible, selectionAnchor });
  if (placement.visible !== visible || placement.selectionAnchor !== selectionAnchor) {
    setPlacement({ visible, selectionAnchor });
    if (visible) setBox((current) => placeReviewAgent(selectionAnchor, current, viewport()));
  }
  useEffect(() => {
    const fit = () => setBox((current) => clampAgentBox(current, viewport()));
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  const anchor = useMemo(
    () => ({
      getBoundingClientRect: () => DOMRect.fromRect({ x: box.x, y: box.y, width: 0, height: 0 }),
    }),
    [box.x, box.y],
  );
  function rememberSize(next: AgentBox) {
    try {
      localStorage.setItem(
        agentSizeKey,
        JSON.stringify({ width: next.width, height: next.height }),
      );
    } catch {
      /* Optional preference. */
    }
  }
  function begin(event: PointerEvent<HTMLElement>, mode: 'move' | 'resize') {
    if (event.button !== 0) return;
    if (
      mode === 'move' &&
      event.target instanceof Element &&
      event.target.closest('button:not([data-agent-move])')
    )
      return;
    event.preventDefault();
    const bounds = popup.current?.getBoundingClientRect();
    if (!bounds) return;
    gesture.current = {
      mode,
      x: event.clientX,
      y: event.clientY,
      box: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setMoving(true);
  }
  function move(event: PointerEvent<HTMLElement>) {
    const start = gesture.current;
    if (!start) return;
    const dx = event.clientX - start.x,
      dy = event.clientY - start.y;
    setBox(
      start.mode === 'move'
        ? clampAgentBox({ ...start.box, x: start.box.x + dx, y: start.box.y + dy }, viewport())
        : resizeReviewAgent(
            start.box,
            { width: start.box.width + dx, height: start.box.height + dy },
            viewport(),
          ),
    );
  }
  function end() {
    if (gesture.current?.mode === 'resize') {
      const bounds = popup.current?.getBoundingClientRect();
      if (bounds)
        rememberSize({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
    }
    gesture.current = null;
    setMoving(false);
  }
  function adjust(event: KeyboardEvent<HTMLButtonElement>, mode: 'move' | 'resize') {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? 40 : 10;
    const dx = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0;
    const dy = event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0;
    const next =
      event.key === 'Home'
        ? clampAgentBox({ ...box, ...defaultAgentSize }, viewport())
        : mode === 'move'
          ? clampAgentBox({ ...box, x: box.x + dx, y: box.y + dy }, viewport())
          : resizeReviewAgent(box, { width: box.width + dx, height: box.height + dy }, viewport());
    setBox(next);
    if (mode === 'resize') rememberSize(next);
  }

  // A new selection can arrive while the popup is already open.
  useEffect(() => {
    if (!visible) return;
    openingComment.current = false;
    if (view.tab === 'agent') input.current?.focus({ preventScroll: true });
  }, [visible, reference, view.tab]);

  const shown = findings.filter((finding) => filter === 'all' || finding.resolution === filter);
  const needsReply = task?.question != null;
  const label = needsReply ? 'Open review agent, answer requested' : 'Open review agent';

  return (
    <Popover.Root
      open={visible}
      onOpenChange={(opened, details) => {
        // Monaco moves focus into the editor and can dispatch a click after selecting a range.
        // Neither should dismiss the popup for the new selection.
        const target =
          details.reason === 'outside-press'
            ? details.event.target
            : details.reason === 'focus-out' && details.event instanceof FocusEvent
              ? details.event.relatedTarget
              : null;
        if (!opened && target instanceof Element && target.closest('[data-review-diff]')) {
          details.cancel();
          return;
        }
        onOpenChange(opened);
      }}
      onOpenChangeComplete={(opened) => {
        if (opened) return;
        const comment = pendingComment.current;
        pendingComment.current = null;
        comment?.();
      }}
    >
      <Popover.Trigger
        render={
          <Button
            className={inline ? styles.inlineLauncher : styles.launcher}
            variant={inline ? 'plain' : 'primary'}
            size={inline ? 'sm' : 'md'}
            iconStart={<MessagesSquare aria-hidden />}
            aria-label={label}
            hidden={hidden}
          >
            Agent
            {needsReply && <span className={styles.dot} aria-hidden />}
          </Button>
        }
      />
      <Popover.Portal keepMounted>
        <Popover.Positioner
          className={styles.positioner}
          anchor={anchor}
          positionMethod="fixed"
          side="bottom"
          align="start"
          sideOffset={0}
          collisionPadding={0}
          collisionAvoidance={{ side: 'none', align: 'none' }}
          data-moving={moving || undefined}
        >
          <Popover.Popup
            ref={popup}
            style={{ width: box.width, height: box.height }}
            className={styles.popup}
            data-review-agent-popup
            initialFocus={view.tab === 'agent' ? input : undefined}
            finalFocus={() =>
              !openingComment.current && !document.activeElement?.closest('[data-review-diff]')
            }
          >
            <header
              className={styles.header}
              onPointerDown={(event) => begin(event, 'move')}
              onPointerMove={move}
              onPointerUp={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId))
                  event.currentTarget.releasePointerCapture(event.pointerId);
              }}
              onLostPointerCapture={end}
            >
              <IconButton
                className={styles.moveHandle}
                data-agent-move
                icon={<GripHorizontal aria-hidden />}
                variant="plain"
                label="Move review agent"
                title="Drag the header to move. Arrow keys also move the window."
                onKeyDown={(event) => adjust(event, 'move')}
              />
              <span className={styles.icon}>
                <MessagesSquare aria-hidden />
              </span>
              <div className={styles.identity}>
                <Popover.Title className={styles.heading}>Review agent</Popover.Title>
                <p className={styles.subtitle} title={pullRequestLabel}>
                  {pullRequestLabel}
                </p>
              </div>
              <Popover.Close
                render={
                  <IconButton icon={<Minus />} variant="plain" label="Minimize agent popup" />
                }
              />
            </header>
            <Tabs<PopupTab>
              className={styles.tabs}
              size="sm"
              aria-label="Agent and findings"
              value={view.tab}
              onValueChange={(tab) => setView({ tab, reference })}
              items={[
                { value: 'agent', label: 'Agent Activity' },
                { value: 'findings', label: 'Findings', count: findings.length },
              ]}
            >
              <TabPanel value="agent" className={styles.agentTab} keepMounted>
                <div className={styles.body}>
                  {agentsError && (
                    <p role="alert" className={styles.message}>
                      Could not load agent activity.
                    </p>
                  )}
                  {task ? (
                    <AgentActivity task={task} className={styles.agent} />
                  ) : (
                    <p className={styles.message}>
                      {agentsLoading
                        ? 'Loading agent activity…'
                        : `No agent run for this ${local ? 'branch' : 'pull request'} yet.`}
                    </p>
                  )}
                  {reference || context ? (
                    <ReviewLineQuestion
                      key={JSON.stringify(reference ?? context)}
                      context={reference ?? context!}
                      input={input}
                      subject={local ? 'branch' : 'pull request'}
                      onComment={
                        onComment &&
                        (() => {
                          openingComment.current = true;
                          pendingComment.current = onComment;
                          onOpenChange(false);
                        })
                      }
                    />
                  ) : (
                    <p className={styles.hint}>Loading pull request context…</p>
                  )}
                </div>
              </TabPanel>
              <TabPanel value="findings" className={styles.body} keepMounted>
                <div className={styles.findingActions}>
                  <ToggleGroup
                    aria-label="Finding status"
                    size="sm"
                    options={[
                      { value: 'all', label: 'All' },
                      { value: 'open', label: 'Open' },
                      { value: 'resolved', label: 'Resolved' },
                    ]}
                    value={filter}
                    onValueChange={setFilter}
                  />
                  <Button
                    size="sm"
                    iconStart={<Plus aria-hidden />}
                    onClick={() => onOpenFinding('new')}
                  >
                    Add finding
                  </Button>
                </div>
                {findingsError ? (
                  <p role="alert" className={styles.message}>
                    Could not load findings.
                  </p>
                ) : findingsLoading ? (
                  <p className={styles.message}>Loading findings…</p>
                ) : shown.length === 0 ? (
                  <p className={styles.message}>
                    {findings.length === 0 ? 'No findings yet.' : 'No findings match this filter.'}
                  </p>
                ) : (
                  <ul className={styles.list}>
                    {shown.map((finding) => (
                      <li key={finding.id}>
                        <FindingItem
                          compact
                          category={finding.category}
                          title={finding.description.split('\n', 1)[0]}
                          meta={`${findingCategoryLabels[finding.category]} · ${finding.publishedAt === null ? 'Not published' : 'Published'}`}
                          resolution={finding.resolution}
                          validation={finding.validation}
                          onClick={() => onOpenFinding(finding.id)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </TabPanel>
            </Tabs>
            <IconButton
              className={styles.resizeHandle}
              icon={<Grip aria-hidden />}
              variant="plain"
              label="Resize review agent"
              title="Drag to resize. Arrow keys resize, Home resets the size."
              onPointerDown={(event) => begin(event, 'resize')}
              onPointerMove={move}
              onPointerUp={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId))
                  event.currentTarget.releasePointerCapture(event.pointerId);
              }}
              onLostPointerCapture={end}
              onKeyDown={(event) => adjust(event, 'resize')}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function ReviewLineQuestion({
  context,
  input,
  subject,
  onComment,
}: {
  context: ReviewLineReference | ReviewQuestionContext;
  input: RefObject<HTMLInputElement | null>;
  subject: 'branch' | 'pull request';
  onComment?: () => void;
}) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string>();
  const [messages, setMessages] = useState<{ question: string; answer: string }[]>([]);
  const bottom = useRef<HTMLDivElement>(null);
  const reference = 'side' in context ? context : undefined;
  const file =
    reference?.side === 'original' ? (reference.previousPath ?? context.path) : context.path;
  const label = reference
    ? 'Ask Claude about these lines'
    : file
      ? 'Ask Claude about this file'
      : `Ask Claude about this ${subject}`;

  useEffect(() => {
    if (messages.length) bottom.current?.scrollIntoView({ block: 'nearest' });
  }, [messages]);

  const queryClient = useQueryClient();
  async function ask(event: FormEvent) {
    event.preventDefault();
    const text = question.trim();
    if (!text || asking) return;
    setAsking(true);
    setError(undefined);
    try {
      const answer = await window.preview.reviewQuestions.ask({
        ...context,
        question: text,
        history: messages.slice(-4),
      });
      void queryClient.invalidateQueries({ queryKey: ['progression'] });
      setMessages((previous) => [...previous, { question: text, answer }]);
      setQuestion('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message.replace(/^.*?Error: /, '') : 'Try again.');
    } finally {
      setAsking(false);
    }
  }

  return (
    <section
      className={styles.question}
      aria-label={reference ? 'Ask about selected lines' : 'Ask a review question'}
    >
      <div className={styles.reference}>
        <code title={file}>
          {file ?? (subject === 'branch' ? 'Branch' : 'Pull request')}
          {reference &&
            `:${reference.first}${reference.first !== reference.last ? `–${reference.last}` : ''}`}
        </code>
        {reference?.side === 'original' && <span>Before</span>}
      </div>
      {onComment && (
        <Button variant="plain" size="sm" onClick={onComment}>
          Leave a line comment
        </Button>
      )}
      <div className={styles.answers} role="log" aria-label="Line questions and answers">
        {messages.map((message, index) => (
          <article key={index}>
            <p className="headline">{message.question}</p>
            <Markdown>{message.answer}</Markdown>
          </article>
        ))}
      </div>
      {error && (
        <p role="alert" className={styles.message}>
          {error}
        </p>
      )}
      <form className={styles.composer} onSubmit={(event) => void ask(event)}>
        <input
          ref={input}
          aria-label={label}
          placeholder={
            reference
              ? 'Ask about these lines…'
              : file
                ? 'Ask about this file…'
                : `Ask about this ${subject}…`
          }
          value={question}
          maxLength={2000}
          readOnly={asking}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <IconButton
          type="submit"
          variant="primary"
          size="sm"
          icon={<ArrowUp />}
          label="Ask Claude"
          disabled={!question.trim() || asking}
        />
      </form>
      {asking && (
        <p className={styles.message} role="status">
          Waiting for Claude…
        </p>
      )}
      <div ref={bottom} />
    </section>
  );
}
