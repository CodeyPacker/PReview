import { Dialog } from '@base-ui/react/dialog';
import { CircleAlert } from 'lucide-react';
import { useState } from 'react';
import type { PullRequestCommit } from '../../shared/contracts/pull-request-files.ts';
import type { PullRequest } from '../../shared/contracts/pull-requests.ts';
import { Button } from '../components/Button/Button.tsx';
import { Checkbox } from '../components/Checkbox/Checkbox.tsx';
import { TextField } from '../components/TextField/TextField.tsx';
import { useCreatePullRequest } from '../hooks/useLocalReviews.ts';
import { plural } from '../lib/plural.ts';
import styles from './ReviewDialog.module.css';

export interface CreatePullRequestDialogProps {
  pullRequest: PullRequest;
  repository: string;
  // The version on show, which is what gets committed.
  headSha: string;
  commits: readonly PullRequestCommit[];
  onClose: () => void;
}

// "inbox-keyboard-nav" → "Inbox keyboard nav". A prefix such as "feat/" is left out.
function titleFrom(branch: string): string {
  const words = branch.slice(branch.lastIndexOf('/') + 1).replace(/[-_]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Turns a local branch into a pull request.
export function CreatePullRequestDialog({
  pullRequest,
  repository,
  headSha,
  commits,
  onClose,
}: CreatePullRequestDialogProps) {
  const create = useCreatePullRequest();
  const { headBranch, baseBranch } = pullRequest;
  const uncommitted = pullRequest.local?.uncommittedFiles ?? 0;
  const onBase = headBranch === baseBranch;
  const [title, setTitle] = useState(
    commits.length === 1 ? commits[0]!.subject : onBase ? '' : titleFrom(headBranch),
  );
  const [description, setDescription] = useState(
    commits.length > 1 ? commits.map((commit) => `- ${commit.subject}`).join('\n') : '',
  );
  // Follows the title until it is edited.
  const [message, setMessage] = useState<string>();
  const [newBranch, setNewBranch] = useState('');
  const [draft, setDraft] = useState(false);
  const commitMessage = message ?? title;
  const complete =
    title.trim() !== '' &&
    (uncommitted === 0 || commitMessage.trim() !== '') &&
    (!onBase || newBranch.trim() !== '');
  const rejection = create.data?.status === 'rejected' ? create.data.message : undefined;

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !create.isPending && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.popup}>
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              if (!complete || create.isPending) return;
              create.mutate(
                {
                  pullRequestId: pullRequest.id,
                  headSha,
                  title,
                  description,
                  commitMessage,
                  ...(onBase && { newBranch }),
                  draft,
                },
                {
                  onSuccess: (result) => {
                    if (result.status === 'created') onClose();
                  },
                },
              );
            }}
          >
            <Dialog.Title className="title-2">Create Pull Request</Dialog.Title>
            <Dialog.Description className={styles.description}>
              {repository} · {onBase ? newBranch.trim() || 'new branch' : headBranch} → {baseBranch}
            </Dialog.Description>
            {onBase && (
              <TextField
                label="New branch"
                hint={`Your work is on ${baseBranch}, so it moves to a new branch first.`}
                value={newBranch}
                onChange={(event) => setNewBranch(event.target.value)}
              />
            )}
            <TextField
              label="Title"
              value={title}
              maxLength={256}
              onChange={(event) => setTitle(event.target.value)}
            />
            <TextField
              multiline
              rows={4}
              label="Description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
            {uncommitted > 0 && (
              <TextField
                label={`Commit message for ${plural(uncommitted, 'uncommitted file')}`}
                value={commitMessage}
                onChange={(event) => setMessage(event.target.value)}
              />
            )}
            <Checkbox label="Open as draft" checked={draft} onCheckedChange={setDraft} />
            {(rejection || create.isError) && (
              <p className={styles.error} role="alert">
                <CircleAlert aria-hidden />
                {rejection ?? 'Could not reach GitHub. Try again.'}
              </p>
            )}
            <div className={styles.actions}>
              <Button variant="plain" type="button" disabled={create.isPending} onClick={onClose}>
                Cancel
              </Button>
              <Button
                variant="primary"
                type="submit"
                loading={create.isPending}
                disabled={!complete}
              >
                Create Pull Request
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
