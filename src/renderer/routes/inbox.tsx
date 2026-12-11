import { createFileRoute, useNavigate } from '@tanstack/react-router';
import type { AgentTask } from '../../shared/contracts/agent-tasks.ts';
import { CircleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { agentIsBusy } from '../app/agentStatus.ts';
import { ClosePullRequestDialog } from '../app/ClosePullRequestDialog.tsx';
import { filterPullRequests } from '../app/filterPullRequests.ts';
import { groupPullRequests } from '../app/groupPullRequests.ts';
import { PullRequestList } from '../app/PullRequestList.tsx';
import { PullRequestSummary } from '../app/PullRequestSummary.tsx';
import { RemoveLocalReviewDialog } from '../app/RemoveLocalReviewDialog.tsx';
import { ReviewBranchDialog } from '../app/ReviewBranchDialog.tsx';
import { repositoryName } from '../app/repositoryName.ts';
import { useAgentTasks } from '../hooks/useAgentTasks.ts';
import { findAccount, useGitHubAuth } from '../hooks/useGitHubAuth.ts';
import {
  useDismissPullRequest,
  usePullRequests,
  useRefreshPullRequests,
} from '../hooks/usePullRequests.ts';
import { useSettings } from '../hooks/useSettings.ts';
import { useRepositories } from '../hooks/useRepositories.ts';
import styles from './inbox.module.css';

export const Route = createFileRoute('/inbox')({ component: InboxPage });

const ALL_REPOSITORIES = 'all';

function InboxPage() {
  const { data: auth } = useGitHubAuth();
  const { data: repositoryState } = useRepositories();
  const { data: pullRequestState } = usePullRequests(true);
  const { data: settings } = useSettings();
  const dismissPullRequest = useDismissPullRequest();
  const [showingDismissed, setShowingDismissed] = useState(false);
  const { mutate: refresh } = useRefreshPullRequests();
  const [search, setSearch] = useState('');
  const [repositoryValue, setRepositoryValue] = useState(ALL_REPOSITORIES);
  const navigate = useNavigate();
  const [selectedId, setSelectedId] = useState<number>();
  // The pull request the close dialog asks about, and the one to select once it is gone.
  const [closing, setClosing] = useState<{ id: number; number: number; nextId?: number }>();
  const [pickingBranch, setPickingBranch] = useState(false);
  // The local review the remove dialog asks about.
  const [removing, setRemoving] = useState<{ id: number; branch: string }>();
  const { data: agentTasks } = useAgentTasks();
  // The list is newest first, so the first task seen for a pull request is its latest.
  const latestTasks = useMemo(() => {
    const latest = new Map<number, AgentTask>();
    for (const task of agentTasks ?? []) {
      if (!latest.has(task.pullRequestId)) latest.set(task.pullRequestId, task);
    }
    return latest;
  }, [agentTasks]);
  const agentStatuses = useMemo(
    () => new Map([...latestTasks].map(([id, task]) => [id, task.status])),
    [latestTasks],
  );

  // Opening the Inbox syncs right away instead of waiting for the next poll.
  useEffect(() => refresh(), [refresh]);

  const dismissedUrls = useMemo(
    () => new Set(settings?.dismissedPullRequestUrls ?? []),
    [settings?.dismissedPullRequestUrls],
  );
  const dismissedCount =
    pullRequestState?.pullRequests.filter((pull) => dismissedUrls.has(pull.url)).length ?? 0;
  const allPullRequests = useMemo(
    () =>
      pullRequestState?.pullRequests.filter(
        (pull) => dismissedUrls.has(pull.url) === showingDismissed,
      ),
    [pullRequestState, dismissedUrls, showingDismissed],
  );
  const monitored = useMemo(
    () =>
      (repositoryState?.repositories ?? []).filter(
        (repository) =>
          repository.status === 'available' && repository.settings.monitored && repository.github,
      ),
    [repositoryState],
  );
  // Monitored repositories, and any other with a local review.
  const listed = useMemo(() => {
    const withLocal = new Set(
      allPullRequests?.filter((pull) => pull.local).map((pull) => pull.repositoryId),
    );
    return (repositoryState?.repositories ?? []).filter(
      (repository) => monitored.includes(repository) || withLocal.has(repository.id),
    );
  }, [allPullRequests, monitored, repositoryState]);
  const repositoryNames = useMemo(
    () => new Map(listed.map((repository) => [repository.id, repositoryName(repository)])),
    [listed],
  );
  const repositoryOptions = [
    { value: ALL_REPOSITORIES, label: 'All repositories' },
    ...listed.map((repository) => ({
      value: String(repository.id),
      label: repositoryName(repository),
    })),
  ];

  const groups = useMemo(
    () =>
      groupPullRequests(
        filterPullRequests(allPullRequests ?? [], repositoryNames, {
          search,
          repositoryId: repositoryValue === ALL_REPOSITORIES ? undefined : Number(repositoryValue),
        }),
      ),
    [allPullRequests, repositoryNames, search, repositoryValue],
  );
  // In the order the list shows them.
  const pullRequests = groups.flatMap((group) => group.pullRequests);
  // The list drops a closed pull request before the dialog hears back, so nextId steps in.
  const selected =
    pullRequests.find((pull) => pull.id === selectedId) ??
    pullRequests.find((pull) => pull.id === closing?.nextId) ??
    pullRequests[0];
  const reviewer = findAccount(
    auth,
    monitored.find((repository) => repository.id === selected?.repositoryId)?.account?.login,
  );
  const ownPullRequest =
    reviewer !== undefined &&
    reviewer.login.toLowerCase() === selected?.author?.login.toLowerCase();
  const errors = pullRequestState?.errors ?? [];

  let emptyMessage = 'No pull requests match.';
  if (allPullRequests && allPullRequests.length > 0) {
    // The filters hide them all.
  } else if (auth?.accounts.length === 0) {
    emptyMessage = 'Connect GitHub on the Integrations page to see pull requests.';
  } else if (monitored.length === 0) {
    emptyMessage = 'No monitored repositories. Turn on monitoring on the Integrations page.';
  } else if (allPullRequests?.length === 0) {
    emptyMessage = 'No open pull requests in your monitored repositories.';
  }

  if (showingDismissed && !allPullRequests?.length) emptyMessage = 'No dismissed pull requests.';

  return (
    <div className={styles.page}>
      {errors.length > 0 && (
        <ul className={styles.errors} role="alert">
          {errors.map(({ repositoryId, message }) => (
            <li key={repositoryId} className={styles.error}>
              <CircleAlert aria-hidden />
              {repositoryNames.get(repositoryId) ?? 'Repository'}: {message}
            </li>
          ))}
        </ul>
      )}
      {dismissPullRequest.isError && (
        <p role="alert" className={styles.dismissError}>
          Could not update the Inbox. Try again.
        </p>
      )}
      <div className={styles.workspace}>
        <PullRequestList
          groups={groups}
          dismissedCount={dismissedCount}
          showingDismissed={showingDismissed}
          onShowDismissedChange={(show) => {
            setShowingDismissed(show);
            setSelectedId(undefined);
          }}
          repositoryNames={repositoryNames}
          agentStatuses={agentStatuses}
          emptyMessage={emptyMessage}
          selectedId={selected?.id}
          onSelect={setSelectedId}
          onOpenReview={(id) =>
            void navigate({
              to: '/review/$pullRequestId',
              params: { pullRequestId: String(id) },
            })
          }
          search={search}
          onSearchChange={setSearch}
          repositoryOptions={repositoryOptions}
          repositoryValue={repositoryValue}
          onRepositoryChange={setRepositoryValue}
          syncing={pullRequestState?.syncing ?? false}
          onRefresh={() => refresh()}
          onReviewBranch={() => setPickingBranch(true)}
        />
        <PullRequestSummary
          pullRequest={selected}
          repositoryName={selected && repositoryNames.get(selected.repositoryId)}
          agentTask={selected && latestTasks.get(selected.id)}
          onOpenReview={() => {
            if (selected) {
              void navigate({
                to: '/review/$pullRequestId',
                params: { pullRequestId: String(selected.id) },
              });
            }
          }}
          onRemove={() => selected && setRemoving({ id: selected.id, branch: selected.title })}
          dismissed={showingDismissed}
          dismissing={dismissPullRequest.isPending || !settings}
          onDismissChange={
            selected && !selected.local
              ? () => {
                  const index = pullRequests.indexOf(selected);
                  const next = pullRequests[index + 1] ?? pullRequests[index - 1];
                  dismissPullRequest.mutate(
                    { url: selected.url, dismissed: !showingDismissed },
                    {
                      onSuccess: () => setSelectedId(next?.id),
                    },
                  );
                }
              : undefined
          }
          onClose={
            selected && ownPullRequest
              ? () => {
                  const index = pullRequests.indexOf(selected);
                  const next = pullRequests[index + 1] ?? pullRequests[index - 1];
                  setSelectedId(selected.id);
                  setClosing({ id: selected.id, number: selected.number, nextId: next?.id });
                }
              : undefined
          }
        />
      </div>
      {pickingBranch && (
        <ReviewBranchDialog
          onClose={() => setPickingBranch(false)}
          onStarted={(id) =>
            void navigate({ to: '/review/$pullRequestId', params: { pullRequestId: String(id) } })
          }
        />
      )}
      {removing && (
        <RemoveLocalReviewDialog
          pullRequestId={removing.id}
          branch={removing.branch}
          onClose={() => setRemoving(undefined)}
          onRemoved={() => setRemoving(undefined)}
        />
      )}
      {closing && (
        <ClosePullRequestDialog
          open
          onOpenChange={(open) => {
            if (!open) setClosing(undefined);
          }}
          pullRequestId={closing.id}
          number={closing.number}
          agentBusy={agentIsBusy(latestTasks.get(closing.id))}
          onClosed={() => {
            setSelectedId(closing.nextId);
            setClosing(undefined);
          }}
        />
      )}
    </div>
  );
}
