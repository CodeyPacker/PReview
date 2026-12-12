import { Dialog } from '@base-ui/react/dialog';
import type { ReviewKeys, ReviewLeader, ReviewAction } from '../../shared/contracts/settings.ts';
import { Button } from '../components/Button/Button.tsx';
import {
  reviewActionLabels,
  reviewShortcutLabel,
  reviewMotionRows,
} from '../lib/reviewShortcuts.ts';
import { isMac } from '../lib/platform.ts';
import dialog from './ReviewDialog.module.css';
import styles from './ReviewShortcutHelp.module.css';

export function ReviewShortcutHelp({
  leader,
  keys,
  onClose,
}: {
  leader: ReviewLeader;
  keys: ReviewKeys;
  onClose: () => void;
}) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className={dialog.backdrop} />
        <Dialog.Popup className={`${dialog.popup} ${styles.popup}`}>
          <Dialog.Title className="title-2">Review shortcuts</Dialog.Title>
          <Dialog.Description className={dialog.description}>
            Shortcuts pause while typing or using a dialog. Approval targets the highlighted tree
            file when the tree has focus.
          </Dialog.Description>
          <div className={styles.body}>
            <table className={styles.table} aria-label="Review shortcuts">
              <tbody>
                {reviewMotionRows.map(([key, action]) => (
                  <tr key={key}>
                    <th scope="row">{key}</th>
                    <td>{action}</td>
                  </tr>
                ))}
                {(Object.keys(keys) as ReviewAction[]).map((action) => (
                  <tr key={action}>
                    <th scope="row">{reviewShortcutLabel(leader, keys[action], isMac)}</th>
                    <td>{reviewActionLabels[action]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className={dialog.actions}>
            <Button size="sm" onClick={onClose}>
              Done
            </Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
