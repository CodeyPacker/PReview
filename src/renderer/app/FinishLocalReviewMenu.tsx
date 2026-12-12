import { Menu } from '@base-ui/react/menu';
import { Bot, ChevronDown, ClipboardCopy, GitPullRequest, Trash2 } from 'lucide-react';
import { Button } from '../components/Button/Button.tsx';
import { ProgressBar } from '../components/ProgressBar/ProgressBar.tsx';
import { plural } from '../lib/plural.ts';
import { Action } from './FinishReviewMenu.tsx';
import styles from './FinishReviewMenu.module.css';

export interface FinishLocalReviewMenuProps {
  variant?: 'primary' | 'plain';
  roundNumber?: number;
  filesApproved: number;
  filesTotal: number;
  draftCount: number;
  // Findings not sent to the agent yet.
  findingCount: number;
  // Findings not marked resolved, sent or not.
  openFindingCount: number;
  // False until the diff has loaded.
  ready: boolean;
  // False when the branch isn't checked out, so there is no folder to work in.
  hasFolder: boolean;
  hasGitHub: boolean;
  agentBusy: boolean;
  onSendToAgent: () => void;
  onCopyPrompt: () => void;
  onCreatePullRequest: () => void;
  onRemove: () => void;
}

const both = (drafts: number, findings: number) =>
  [drafts > 0 && plural(drafts, 'line comment'), findings > 0 && plural(findings, 'finding')]
    .filter(Boolean)
    .join(' and ');

// Everything that can end the review of a branch that isn't a pull request yet.
export function FinishLocalReviewMenu({
  variant = 'primary',
  roundNumber,
  filesApproved,
  filesTotal,
  draftCount,
  findingCount,
  openFindingCount,
  ready,
  hasFolder,
  hasGitHub,
  agentBusy,
  onSendToAgent,
  onCopyPrompt,
  onCreatePullRequest,
  onRemove,
}: FinishLocalReviewMenuProps) {
  const feedback = both(draftCount, findingCount);
  const open = both(draftCount, openFindingCount);
  const openTotal = draftCount + openFindingCount;

  let send = feedback
    ? `The agent fixes ${feedback} in your folder. Nothing is committed or pushed.`
    : 'Tell the agent what to do in your folder. Nothing is committed or pushed.';
  if (!hasFolder) send = 'Check the branch out in a folder first.';
  if (agentBusy) send = 'The agent is already working on this.';

  let ship = 'Commit what you reviewed, push it and open the pull request.';
  if (open) ship = `${open} ${openTotal === 1 ? 'is' : 'are'} still open.`;
  if (!hasGitHub) ship = 'This repository has no GitHub remote.';
  if (agentBusy) ship = 'Wait for the agent to finish, or stop it.';

  return (
    <Menu.Root>
      <Menu.Trigger
        render={<Button variant={variant} size="sm" iconEnd={<ChevronDown aria-hidden />} />}
      >
        Finish Review
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className={styles.positioner} align="end" sideOffset={4}>
          <Menu.Popup className={styles.popup}>
            <div className={styles.progress}>
              <div className={styles.progressHead}>
                {roundNumber !== undefined && (
                  <span className={styles.round}>Round {roundNumber}</span>
                )}
                <span className={styles.description}>
                  {filesApproved} of {plural(filesTotal, 'file')} approved
                </span>
              </div>
              <ProgressBar
                value={filesApproved}
                max={Math.max(filesTotal, 1)}
                aria-label="Files approved"
              />
            </div>
            <Menu.Group className={styles.group}>
              <Menu.GroupLabel className={styles.label}>Fix</Menu.GroupLabel>
              <Action
                icon={<Bot aria-hidden />}
                iconClassName={styles.accent}
                title="Send to Agent"
                description={send}
                disabled={!ready || !hasFolder || agentBusy}
                onClick={onSendToAgent}
              />
              <Action
                icon={<ClipboardCopy aria-hidden />}
                iconClassName={styles.info}
                title="Copy as Prompt"
                description={
                  feedback
                    ? 'Paste your feedback into the AI session that wrote the code.'
                    : 'Leave a comment or a finding first.'
                }
                disabled={!ready || !feedback}
                onClick={onCopyPrompt}
              />
            </Menu.Group>
            <Menu.Group className={styles.group}>
              <Menu.GroupLabel className={styles.label}>Ship</Menu.GroupLabel>
              <Action
                icon={<GitPullRequest aria-hidden />}
                iconClassName={styles.success}
                title="Create Pull Request"
                description={ship}
                warning={open !== '' && hasGitHub && !agentBusy}
                disabled={!ready || !hasGitHub || agentBusy || filesTotal === 0}
                onClick={onCreatePullRequest}
              />
            </Menu.Group>
            <div className={styles.group}>
              <Menu.Item className={styles.plain} onClick={onRemove}>
                <Trash2 aria-hidden />
                Remove from Inbox
              </Menu.Item>
            </div>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
