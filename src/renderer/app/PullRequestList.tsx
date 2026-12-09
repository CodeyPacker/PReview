import { GitBranch, RefreshCw } from 'lucide-react';
import type { AgentTaskStatus } from '../../shared/contracts/agent-tasks.ts';
import { Button } from '../components/Button/Button.tsx';
import { IconButton } from '../components/IconButton/IconButton.tsx';
import { Panel } from '../components/Panel/Panel.tsx';
import { SearchField } from '../components/SearchField/SearchField.tsx';
import { Select } from '../components/Select/Select.tsx';
import { StatusPill } from '../components/StatusPill/StatusPill.tsx';
import { statusPresets } from '../components/StatusPill/statusPresets.ts';
import { cx } from '../lib/cx.ts';
import { toneClass } from '../styles/tones.ts';
import { agentStatus } from './agentStatus.ts';
import type { PullRequestGroup } from './groupPullRequests.ts';
import styles from './PullRequestList.module.css';
import { relativeTime } from './relativeTime.ts';
import { pullRequestLabel } from './repositoryName.ts';

export interface PullRequestListProps {
  className?: string;
  groups: readonly PullRequestGroup[];
  // Every open pull request, including ones the filters hide.
  openCount: number | undefined;
  repositoryNames: ReadonlyMap<number, string>;
  // The state of each pull request's latest agent task.
  agentStatuses: ReadonlyMap<number, AgentTaskStatus>;
  // Shown when there are no pull requests to list.
  emptyMessage: string;
  selectedId: number | undefined;
  onSelect: (id: number) => void;
  search: string;
  onSearchChange: (search: string) => void;
  repositoryOptions: { value: string; label: string }[];
  repositoryValue: string;
  onRepositoryChange: (value: string) => void;
  syncing: boolean;
  onRefresh: () => void;
  onReviewBranch: () => void;
}

export function PullRequestList({
  className,
  groups,
  openCount,
  repositoryNames,
  agentStatuses,
  emptyMessage,
  selectedId,
  onSelect,
  search,
  onSearchChange,
  repositoryOptions,
  repositoryValue,
  onRepositoryChange,
  syncing,
  onRefresh,
  onReviewBranch,
}: PullRequestListProps) {
  return (
    <Panel className={cx(styles.panel, className)} aria-label="Pull requests">
      <header className={styles.header}>
        <h1 className="title-2">Inbox</h1>
        {openCount !== undefined && <span className={styles.count}>{openCount} open</span>}
        <Button
          className={styles.reviewBranch}
          size="sm"
          iconStart={<GitBranch aria-hidden />}
          onClick={onReviewBranch}
        >
          Review Branch
        </Button>
        <IconButton
          className={cx(syncing && styles.syncing)}
          variant="plain"
          tone="neutral"
          icon={<RefreshCw aria-hidden />}
          label={syncing ? 'Syncing…' : 'Refresh'}
          disabled={syncing}
          focusableWhenDisabled
          onClick={onRefresh}
        />
      </header>
      <div className={styles.filters}>
        <SearchField
          aria-label="Filter pull requests"
          placeholder="Filter…"
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
        />
        <Select
          aria-label="Repository"
          options={repositoryOptions}
          value={repositoryValue}
          onValueChange={onRepositoryChange}
        />
      </div>
      {groups.length === 0 ? (
        <p className={styles.empty}>{emptyMessage}</p>
      ) : (
        <div className={styles.groups}>
          {groups.map(({ state, pullRequests }) => {
            const { tone, icon: StateIcon, label } = statusPresets[state];
            return (
              <section key={state} className={styles.group} aria-labelledby={`inbox-${state}`}>
                <h2 id={`inbox-${state}`} className={cx(styles.groupTitle, toneClass(tone))}>
                  <StateIcon aria-hidden />
                  {label}
                  <span className={styles.count}>{pullRequests.length}</span>
                </h2>
                <ul className={styles.list}>
                  {pullRequests.map((pull) => {
                    const agent = agentStatuses.get(pull.id);
                    return (
                      <li key={pull.id}>
                        <button
                          type="button"
                          className={styles.item}
                          aria-current={pull.id === selectedId}
                          onClick={() => onSelect(pull.id)}
                        >
                          <span className="headline">{pull.title}</span>
                          <span className={styles.meta}>
                            <span className={styles.repository}>
                              {pullRequestLabel(pull, repositoryNames.get(pull.repositoryId))}
                            </span>
                            <span>{relativeTime(pull.updatedAt)}</span>
                          </span>
                          {(pull.draft || agent) && (
                            <span className={styles.states}>
                              {pull.draft && <StatusPill size="sm" status="draft" />}
                              {agent && <StatusPill size="sm" status={agentStatus[agent]} />}
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
