import { Popover } from '@base-ui/react/popover';
import { ArrowUp, MessagesSquare, Minus, Plus } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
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

type PopupTab = 'agent' | 'findings';

interface ReviewAgentPopupProps {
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
            className={styles.launcher}
            variant="primary"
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
        <Popover.Positioner className={styles.positioner} side="top" align="end" sideOffset={8}>
          <Popover.Popup
            className={styles.popup}
            data-review-agent-popup
            initialFocus={view.tab === 'agent' ? input : undefined}
            finalFocus={() =>
              !openingComment.current && !document.activeElement?.closest('[data-review-diff]')
            }
          >
            <header className={styles.header}>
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
