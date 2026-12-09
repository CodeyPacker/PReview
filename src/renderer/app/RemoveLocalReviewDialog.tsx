import { Dialog } from '@base-ui/react/dialog';
import { CircleAlert } from 'lucide-react';
import { Button } from '../components/Button/Button.tsx';
import { useRemoveLocalReview } from '../hooks/useLocalReviews.ts';
import styles from './ReviewDialog.module.css';

export interface RemoveLocalReviewDialogProps {
  pullRequestId: number;
  branch: string;
  onClose: () => void;
  onRemoved: () => void;
}

// Asks before removing a branch from the Inbox, because the feedback on it goes too.
export function RemoveLocalReviewDialog({
  pullRequestId,
  branch,
  onClose,
  onRemoved,
}: RemoveLocalReviewDialogProps) {
  const remove = useRemoveLocalReview();
  const rejection = remove.data?.status === 'rejected' ? remove.data.message : undefined;
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.popup}>
          <Dialog.Title className="title-2">Remove {branch} from the Inbox?</Dialog.Title>
          <Dialog.Description className={styles.description}>
            Your comments, findings and file approvals for it are deleted. The branch and its files
            stay.
          </Dialog.Description>
          {(rejection || remove.isError) && (
            <p className={styles.error} role="alert">
              <CircleAlert aria-hidden />
              {rejection ?? 'Could not remove it. Try again.'}
            </p>
          )}
          <div className={styles.actions}>
            <Button variant="plain" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="outline"
              tone="danger"
              loading={remove.isPending}
              onClick={() =>
                remove.mutate(pullRequestId, {
                  onSuccess: (result) => {
                    if (result.status === 'removed') onRemoved();
                  },
                })
              }
            >
              Remove
            </Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
