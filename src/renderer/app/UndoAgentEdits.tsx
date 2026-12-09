import { Dialog } from '@base-ui/react/dialog';
import { CircleAlert } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../components/Button/Button.tsx';
import { useUndoAgentEdits } from '../hooks/useLocalReviews.ts';
import { plural } from '../lib/plural.ts';
import styles from './ReviewDialog.module.css';

// Puts the files an agent changed in the user's folder back, after asking.
export function UndoAgentEdits({ taskId, files }: { taskId: number; files: number }) {
  const [open, setOpen] = useState(false);
  const undo = useUndoAgentEdits();
  const rejection = undo.data?.status === 'rejected' ? undo.data.message : undefined;
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) undo.reset();
      }}
    >
      <Dialog.Trigger render={<Button size="sm" />}>Undo Edits</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.popup}>
          <Dialog.Title className="title-2">Undo the agent’s edits?</Dialog.Title>
          <Dialog.Description className={styles.description}>
            {plural(files, 'file')} in your folder {files === 1 ? 'goes' : 'go'} back to how{' '}
            {files === 1 ? 'it was' : 'they were'} before the agent started. This also undoes
            anything you changed while it worked.
          </Dialog.Description>
          {(rejection || undo.isError) && (
            <p className={styles.error} role="alert">
              <CircleAlert aria-hidden />
              {rejection ?? 'Could not undo the edits. Try again.'}
            </p>
          )}
          <div className={styles.actions}>
            <Dialog.Close render={<Button variant="plain" />}>Cancel</Dialog.Close>
            <Button
              variant="outline"
              tone="danger"
              loading={undo.isPending}
              onClick={() =>
                undo.mutate(taskId, {
                  onSuccess: (result) => {
                    if (result.status === 'undone') setOpen(false);
                  },
                })
              }
            >
              Undo Edits
            </Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
