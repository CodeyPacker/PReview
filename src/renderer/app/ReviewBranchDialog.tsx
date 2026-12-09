import { Dialog } from '@base-ui/react/dialog';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { CircleAlert } from 'lucide-react';
import { useState } from 'react';
import type { LocalBranch } from '../../shared/contracts/local-reviews.ts';
import { Button } from '../components/Button/Button.tsx';
import { SearchField } from '../components/SearchField/SearchField.tsx';
import { Select } from '../components/Select/Select.tsx';
import { useLocalBranches, useStartLocalReview } from '../hooks/useLocalReviews.ts';
import { useAddFolder, useRepositories, useWatchedFolders } from '../hooks/useRepositories.ts';
import { plural } from '../lib/plural.ts';
import { relativeTime } from './relativeTime.ts';
import { repositoryName } from './repositoryName.ts';
import styles from './ReviewBranchDialog.module.css';
import dialog from './ReviewDialog.module.css';

const ALL_REPOSITORIES = 'all';

export interface ReviewBranchDialogProps {
  onClose: () => void;
  // Called with the review once the branch is in the Inbox.
  onStarted: (pullRequestId: number) => void;
}

const keyOf = (branch: LocalBranch) => `${branch.repositoryId}:${branch.branch}`;

function changesOf({ commits, uncommittedFiles }: LocalBranch): string {
  return [
    commits > 0 && plural(commits, 'commit'),
    uncommittedFiles > 0 && plural(uncommittedFiles, 'uncommitted file'),
  ]
    .filter(Boolean)
    .join(', ');
}

// Picks a branch on this computer to review before it is a pull request.
export function ReviewBranchDialog({ onClose, onStarted }: ReviewBranchDialogProps) {
  const folders = useWatchedFolders();
  const { data: repositoryState } = useRepositories();
  const repositories = repositoryState?.repositories ?? [];
  const available = repositories.filter((repository) => repository.status === 'available');
  const hasFolders = (folders.data?.length ?? 0) > 0;
  const branches = useLocalBranches(
    hasFolders,
    available.map((repository) => repository.id),
  );
  const addFolder = useAddFolder();
  const start = useStartLocalReview();
  const [search, setSearch] = useState('');
  const [repositoryValue, setRepositoryValue] = useState(ALL_REPOSITORIES);
  const [chosenKey, setChosenKey] = useState<string>();
  // The base picked for the chosen branch.
  const [base, setBase] = useState<{ key: string; name: string }>();

  const names = new Map(repositories.map((item) => [item.id, repositoryName(item)]));
  const all = branches.data?.branches ?? [];
  const query = search.trim().toLowerCase();
  const shown = all.filter(
    (branch) =>
      (repositoryValue === ALL_REPOSITORIES || String(branch.repositoryId) === repositoryValue) &&
      `${branch.branch} ${names.get(branch.repositoryId) ?? ''}`.toLowerCase().includes(query),
  );
  const chosen = shown.find((branch) => keyOf(branch) === chosenKey) ?? shown[0];
  const baseBranch = chosen && (base?.key === keyOf(chosen) ? base.name : chosen.baseBranch);
  const bases = branches.data?.bases.find((item) => item.repositoryId === chosen?.repositoryId);
  const loading =
    folders.isPending ||
    (hasFolders && (branches.isPending || (repositoryState?.scanning && all.length === 0)));
  const error =
    start.data?.status === 'rejected'
      ? start.data.message
      : start.isError
        ? 'Could not start the review. Try again.'
        : undefined;

  let content;
  if (loading) {
    content = (
      <>
        <Dialog.Title className="title-2">Review a Branch</Dialog.Title>
        <p className={dialog.description} role="status">
          Looking for branches…
        </p>
        <div className={dialog.actions}>
          <Button variant="plain" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </>
    );
  } else if (!hasFolders) {
    content = (
      <>
        <Dialog.Title className="title-2">Add the folder where you keep your code</Dialog.Title>
        <Dialog.Description className={dialog.description}>
          PReview looks for Git repositories in it. You do not need to connect GitHub to review a
          branch.
        </Dialog.Description>
        <div className={dialog.actions}>
          <Button variant="plain" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={addFolder.isPending}
            onClick={() => addFolder.mutate(undefined)}
          >
            Add Folder
          </Button>
        </div>
      </>
    );
  } else if (branches.isError || all.length === 0) {
    content = (
      <>
        <Dialog.Title className="title-2">
          {branches.isError ? 'Could not read your branches' : 'No branches to review'}
        </Dialog.Title>
        <Dialog.Description className={dialog.description}>
          {branches.isError
            ? 'Close this and try again.'
            : 'Every branch in your folders matches main or already has a pull request.'}
        </Dialog.Description>
        <div className={dialog.actions}>
          <Button onClick={onClose}>Close</Button>
        </div>
      </>
    );
  } else {
    content = (
      <form
        className={dialog.form}
        onSubmit={(event) => {
          event.preventDefault();
          if (!chosen || !baseBranch || start.isPending) return;
          start.mutate(
            { repositoryId: chosen.repositoryId, branch: chosen.branch, baseBranch },
            {
              onSuccess: (result) => {
                if (result.status === 'started') onStarted(result.pullRequestId);
              },
            },
          );
        }}
      >
        <Dialog.Title className="title-2">Review a Branch</Dialog.Title>
        <Dialog.Description className={dialog.description}>
          Branches on this computer with changes that are not in a pull request yet.
        </Dialog.Description>
        <div className={styles.filters}>
          <SearchField
            aria-label="Find a branch"
            placeholder="Find a branch…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <Select
            aria-label="Repository of the branches"
            value={repositoryValue}
            onValueChange={setRepositoryValue}
            options={[
              { value: ALL_REPOSITORIES, label: 'All repositories' },
              ...[...new Set(all.map((branch) => branch.repositoryId))].map((id) => ({
                value: String(id),
                label: names.get(id) ?? 'Repository',
              })),
            ]}
          />
        </div>
        {shown.length === 0 ? (
          <p className={dialog.description}>No branches match.</p>
        ) : (
          <RadioGroup
            className={styles.branches}
            aria-label="Branch"
            value={chosen ? keyOf(chosen) : ''}
            onValueChange={(value) => setChosenKey(String(value))}
          >
            {shown.map((branch) => (
              <label key={keyOf(branch)} className={styles.branch}>
                <Radio.Root value={keyOf(branch)} className={styles.radio}>
                  <Radio.Indicator className={styles.radioDot} />
                </Radio.Root>
                <span className={styles.text}>
                  <span className={styles.name}>{branch.branch}</span>
                  <span className={styles.meta}>
                    {names.get(branch.repositoryId) ?? 'Repository'} · {changesOf(branch)}
                  </span>
                </span>
                <span className={styles.meta}>{relativeTime(branch.changedAt)}</span>
              </label>
            ))}
          </RadioGroup>
        )}
        {error && (
          <p className={dialog.error} role="alert">
            <CircleAlert aria-hidden />
            {error}
          </p>
        )}
        <div className={styles.footer}>
          {chosen && baseBranch && (
            <div className={styles.base}>
              <span>Compare with</span>
              <Select
                size="sm"
                aria-label="Compare with"
                value={baseBranch}
                onValueChange={(name) => setBase({ key: keyOf(chosen), name })}
                options={bases?.names ?? [baseBranch]}
              />
            </div>
          )}
          <div className={dialog.actions}>
            <Button variant="plain" type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" loading={start.isPending} disabled={!chosen}>
              Start Review
            </Button>
          </div>
        </div>
      </form>
    );
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className={dialog.backdrop} />
        <Dialog.Popup className={dialog.popup}>{content}</Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
