import { Menu } from '@base-ui/react/menu';
import {
  Archive,
  ArchiveRestore,
  Ellipsis,
  ExternalLink,
  GitPullRequestClosed,
} from 'lucide-react';
import { IconButton } from '../components/IconButton/IconButton.tsx';
import type { ReactNode } from 'react';
import type { AgentTask } from '../../shared/contracts/agent-tasks.ts';
import type { PullRequestFile } from '../../shared/contracts/pull-request-files.ts';
import type { PullRequest } from '../../shared/contracts/pull-requests.ts';
import { Button } from '../components/Button/Button.tsx';
import { DiffStat } from '../components/DiffStat/DiffStat.tsx';
import { Markdown } from '../components/Markdown/Markdown.tsx';
import { Panel } from '../components/Panel/Panel.tsx';
import { StatusPill } from '../components/StatusPill/StatusPill.tsx';
import {
  localVersion,
  usePullRequestChangesSince,
  usePullRequestCommits,
  usePullRequestDescription,
  usePullRequestFiles,
} from '../hooks/usePullRequestFiles.ts';
import { cx } from '../lib/cx.ts';
import { plural } from '../lib/plural.ts';
import { AgentActivity } from './AgentActivity.tsx';
import styles from './PullRequestSummary.module.css';
import { relativeTime } from './relativeTime.ts';
import { localPlace, pullRequestLabel } from './repositoryName.ts';

// The files with the most changed lines, and the newest commits. The review has the rest.
const MAX_ROWS = 8;

export interface PullRequestSummaryProps {
  className?: string;
  pullRequest: PullRequest | undefined;
  repositoryName: string | undefined;
  // The pull request's latest agent task, if it has one.
  agentTask: AgentTask | undefined;
  onOpenReview: () => void;
  // Set only when you can close it from here, which is when you wrote it.
  onClose: (() => void) | undefined;
  onDismissChange?: () => void;
  dismissed?: boolean;
  dismissing?: boolean;
  // Takes a local review out of the Inbox.
  onRemove: () => void;
}

export function PullRequestSummary({
  className,
  pullRequest,
  repositoryName,
  agentTask,
  onOpenReview,
  onClose,
  onDismissChange,
  dismissed = false,
  dismissing = false,
  onRemove,
}: PullRequestSummaryProps) {
  if (!pullRequest) {
    return (
      <Panel className={className} padding="lg" aria-label="Summary">
        <p className={styles.muted}>Select a pull request to see its details.</p>
      </Panel>
    );
  }

  const { author, local } = pullRequest;
  return (
    <Panel
      className={cx(styles.panel, className)}
      padding="lg"
      aria-labelledby="inbox-pull-request-title"
    >
      <header className={styles.header}>
        <div className={styles.heading}>
          <span className={styles.context}>
            {pullRequestLabel(pullRequest, repositoryName)}
            {local && <StatusPill size="sm" status="local" />}
            {pullRequest.draft && <StatusPill size="sm" status="draft" />}
          </span>
          <h2 id="inbox-pull-request-title" className={styles.title}>
            {pullRequest.title}
          </h2>
          <div className={styles.context}>
            <span>
              {local ? (
                `Changed ${relativeTime(pullRequest.updatedAt)}`
              ) : (
                <>
                  {author?.login ?? 'An unknown author'}
                  {author?.bot && ' (automated)'} opened {relativeTime(pullRequest.createdAt)}
                </>
              )}
            </span>
            <span>
              <code className={styles.branch}>{pullRequest.headBranch}</code> →{' '}
              <code className={styles.branch}>{pullRequest.baseBranch}</code>
            </span>
            {local && <span>{localPlace(local)}</span>}
          </div>
        </div>
        <div className={styles.actions}>
          <Button variant="primary" onClick={onOpenReview}>
            Open Review
          </Button>
          {onDismissChange && (
            <Button
              iconStart={dismissed ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
              onClick={onDismissChange}
              disabled={dismissing}
              title={
                dismissed
                  ? 'Return this PR to your Inbox'
                  : 'Hide from your Inbox. The PR stays open on GitHub.'
              }
            >
              {dismissed ? 'Restore to Inbox' : 'Dismiss'}
            </Button>
          )}
          {local ? (
            <Button variant="destructive" onClick={onRemove}>
              Remove from Inbox
            </Button>
          ) : (
            <Menu.Root key={pullRequest.id}>
              <Menu.Trigger
                render={
                  <IconButton
                    variant="secondary"
                    tone="neutral"
                    icon={<Ellipsis aria-hidden />}
                    label="More pull request actions"
                  />
                }
              />
              <Menu.Portal>
                <Menu.Positioner className={styles.menuPositioner} align="end" sideOffset={4}>
                  <Menu.Popup className={styles.menu}>
                    <Menu.Item
                      className={styles.menuItem}
                      render={<a href={pullRequest.url} target="_blank" rel="noreferrer" />}
                    >
                      <ExternalLink aria-hidden />
                      Open in GitHub
                    </Menu.Item>
                    {onClose && (
                      <>
                        <Menu.Separator className={styles.menuSeparator} />
                        <Menu.Item
                          className={cx(styles.menuItem, styles.closeItem)}
                          onClick={onClose}
                        >
                          <GitPullRequestClosed aria-hidden />
                          Close pull request
                        </Menu.Item>
                      </>
                    )}
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          )}
        </div>
      </header>
      {/* The key starts each pull request scrolled to the top. */}
      <div key={pullRequest.id} className={styles.scroll}>
        <div className={styles.body}>
          {agentTask && (
            <AgentActivity key={agentTask.id} task={agentTask} className={styles.agent} />
          )}
          {local ? (
            <div className={styles.localChanges}>
              <UncommittedFiles pullRequest={pullRequest} branchSha={local.branchSha} />
              <Commits pullRequest={pullRequest} />
            </div>
          ) : (
            <>
              <Description pullRequest={pullRequest} />
              <div className={styles.changes}>
                <Files pullRequest={pullRequest} />
                <Commits pullRequest={pullRequest} />
              </div>
            </>
          )}
        </div>
      </div>
    </Panel>
  );
}

function Description({ pullRequest }: { pullRequest: PullRequest }) {
  const description = usePullRequestDescription(pullRequest.id, pullRequest.updatedAt, true);
  return (
    <section className={styles.description} aria-label="Description">
      {description.data === undefined ? (
        <Pending name="description" query={description} />
      ) : description.data.trim() === '' ? (
        <p className={styles.muted}>No description.</p>
      ) : (
        <Markdown>{description.data}</Markdown>
      )}
    </section>
  );
}

function Files({ pullRequest }: { pullRequest: PullRequest }) {
  const changes = usePullRequestFiles(
    pullRequest.id,
    pullRequest.headSha,
    pullRequest.baseBranch,
    localVersion(pullRequest),
  );
  if (!changes.data) {
    return (
      <Section title="Files changed">
        <Pending name="files" query={changes} />
      </Section>
    );
  }

  const { files } = changes.data;
  return <FileSection title={`${plural(files.length, 'file')} changed`} files={files} />;
}

// What a local review's folder has that its branch doesn't.
function UncommittedFiles({
  pullRequest,
  branchSha,
}: {
  pullRequest: PullRequest;
  branchSha: string;
}) {
  const changes = usePullRequestChangesSince(pullRequest.id, branchSha, pullRequest.headSha);
  if (!changes.data) {
    return (
      <Section title="Uncommitted changes">
        <Pending name="files" query={changes} />
      </Section>
    );
  }
  if (changes.data.files.length === 0) return null;
  return <FileSection title="Uncommitted changes" files={changes.data.files} />;
}

function FileSection({ title, files }: { title: string; files: readonly PullRequestFile[] }) {
  const largest = [...files]
    .sort((a, b) => b.additions + b.deletions - (a.additions + a.deletions))
    .slice(0, MAX_ROWS);
  const hidden = files.length - largest.length;
  return (
    <Section
      title={title}
      accessory={
        <DiffStat
          additions={files.reduce((total, file) => total + file.additions, 0)}
          deletions={files.reduce((total, file) => total + file.deletions, 0)}
        />
      }
    >
      {files.length > 0 && (
        <ul className={styles.rows}>
          {largest.map((file) => {
            const nameStart = file.path.lastIndexOf('/') + 1;
            return (
              <li key={file.path}>
                <span className={styles.path}>
                  <span className={styles.folder}>{file.path.slice(0, nameStart)}</span>
                  {file.path.slice(nameStart)}
                </span>
                <DiffStat additions={file.additions} deletions={file.deletions} />
              </li>
            );
          })}
          {hidden > 0 && (
            <li className={styles.more}>
              and {hidden} more {hidden === 1 ? 'file' : 'files'}
            </li>
          )}
        </ul>
      )}
    </Section>
  );
}

function Commits({ pullRequest }: { pullRequest: PullRequest }) {
  const commits = usePullRequestCommits(
    pullRequest.id,
    pullRequest.headSha,
    localVersion(pullRequest),
  );
  if (!commits.data) {
    return (
      <Section title="Commits">
        <Pending name="commits" query={commits} />
      </Section>
    );
  }

  // GitHub lists the oldest first.
  const newest = [...commits.data].reverse().slice(0, MAX_ROWS);
  const hidden = commits.data.length - newest.length;
  return (
    <Section title={`${commits.data.length} ${commits.data.length === 1 ? 'commit' : 'commits'}`}>
      {newest.length > 0 && (
        <ul className={styles.rows}>
          {newest.map((commit) => (
            <li key={commit.sha}>
              <span>{commit.subject}</span>
              <code className={styles.sha}>{commit.sha.slice(0, 7)}</code>
            </li>
          ))}
          {hidden > 0 && (
            <li className={styles.more}>
              and {hidden} earlier {hidden === 1 ? 'commit' : 'commits'}
            </li>
          )}
        </ul>
      )}
    </Section>
  );
}

interface SectionProps {
  title: string;
  accessory?: ReactNode;
  children: ReactNode;
}

function Section({ title, accessory, children }: SectionProps) {
  return (
    <section className={styles.section}>
      <div className={styles.sectionHeader}>
        <h3 className="headline">{title}</h3>
        {accessory}
      </div>
      {children}
    </section>
  );
}

interface PendingProps {
  name: string;
  query: { isError: boolean; isFetching: boolean; refetch: () => unknown };
}

// Stands in for a part that hasn't loaded, and offers another try when it failed.
function Pending({ name, query }: PendingProps) {
  if (!query.isError) {
    return (
      <p className={styles.muted} role="status">
        Loading {name}…
      </p>
    );
  }
  return (
    <div className={styles.loadError}>
      <p role="alert">Could not load the {name}.</p>
      <Button
        size="sm"
        variant="plain"
        loading={query.isFetching}
        onClick={() => void query.refetch()}
      >
        Try Again
      </Button>
    </div>
  );
}
