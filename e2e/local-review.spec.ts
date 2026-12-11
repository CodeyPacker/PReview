import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A repository with a branch that has one commit and one uncommitted file, and the app.
async function setUp() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'preview-local-e2e-')));
  const code = join(root, 'code');
  const folder = join(code, 'hello');
  mkdirSync(folder, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
      cwd: folder,
      encoding: 'utf8',
    });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(folder, 'app.ts'), 'const a = 1;\nconst b = 2;\n');
  git('add', '.');
  git('commit', '-qm', 'first');
  git('switch', '-qc', 'keyboard-nav');
  writeFileSync(join(folder, 'keys.ts'), 'export const keys = [];\n');
  git('add', '.');
  git('commit', '-qm', 'add keys');
  writeFileSync(join(folder, 'app.ts'), 'const a = 1;\nconst b = 3;\n');

  const app = await electron.launch({
    args: ['.', `--user-data-dir=${join(root, 'data')}`],
    env: {
      ...process.env,
      PREVIEW_HIDE_WINDOW: process.env.SHOW_E2E_WINDOW || process.env.CI ? '0' : '1',
    },
  });
  const page = await app.firstWindow();
  await page.getByRole('button', { name: 'Not now' }).click();
  await app.evaluate(({ dialog }, path) => {
    (dialog as { showOpenDialog: unknown }).showOpenDialog = () =>
      Promise.resolve({ canceled: false, filePaths: [path] });
  }, code);
  const close = async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  };
  return { app, page, folder, git, close };
}

// Adds a finding to the only review, and reads it into the page.
async function addFinding(page: Page) {
  await page.evaluate(async () => {
    const { pullRequests } = await window.preview.pullRequests.list();
    await window.preview.reviewFindings.create({
      pullRequestId: pullRequests[0]!.id,
      category: 'bug',
      description: 'Arrow keys skip a row',
      steps: '',
      newScreenshots: [],
    });
  });
  await page.reload();
}

const openInbox = (page: Page) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Inbox' }).click();

const shot = (page: Page, name: string) =>
  page.screenshot({ path: test.info().outputPath(`${name}.png`) });

// Reviews a real branch from start to finish, with no GitHub account.
test('reviews a local branch', async () => {
  const { page, folder, git, close } = await setUp();
  try {
    await openInbox(page);
    await page.getByRole('button', { name: 'Review Branch' }).click();
    await page.getByRole('button', { name: 'Add Folder' }).click();
    await expect(page.getByText('hello · 1 commit, 1 uncommitted file')).toBeVisible();
    await shot(page, '1-picker');
    await page.getByRole('button', { name: 'Start Review' }).click();

    const files = page.getByRole('region', { name: 'Changed files' });
    await expect(files.getByRole('button', { name: /app\.ts/ })).toBeVisible();
    await expect(files.getByRole('button', { name: /keys\.ts/ })).toBeVisible();
    await expect(page.getByText('const b = 3;').first()).toBeVisible();
    await shot(page, '2-changes');

    await files.getByRole('combobox', { name: 'Commit' }).click();
    await page.getByRole('option', { name: 'Uncommitted changes' }).click();
    await expect(files.getByRole('button', { name: /keys\.ts/ })).toBeHidden();
    await files.getByRole('combobox', { name: 'Commit' }).click();
    await page.getByRole('option', { name: 'All changes' }).click();

    // An edit waits until the reviewer asks for it.
    writeFileSync(join(folder, 'new.ts'), 'export {};\n');
    await expect(page.getByText('1 file changed on disk')).toBeVisible({ timeout: 20_000 });
    await expect(files.getByRole('button', { name: /new\.ts/ })).toBeHidden();
    await shot(page, '3-changed-on-disk');
    await page.getByRole('button', { name: 'Show Changes' }).click();
    await expect(files.getByRole('button', { name: /new\.ts/ })).toBeVisible();

    await addFinding(page);
    await page.getByRole('button', { name: 'Finish Review' }).click();
    await expect(page.getByText('This repository has no GitHub remote.')).toBeVisible();
    await shot(page, '4-finish-menu');
    // Keeps the test off the computer's own clipboard.
    await page.evaluate(() => {
      navigator.clipboard.writeText = (text) => {
        document.body.dataset.copied = text;
        return Promise.resolve();
      };
    });
    await page.getByRole('menuitem', { name: /Copy as Prompt/ }).click();
    await expect(page.getByText('Prompt copied')).toBeVisible();
    await expect(page.locator('body')).toHaveAttribute('data-copied', /Bug: Arrow keys skip a row/);

    await page.getByRole('tab', { name: 'Summary' }).click();
    await expect(page.getByText('2 uncommitted files')).toBeVisible();
    await shot(page, '5-summary');
    await openInbox(page);
    await expect(page.getByRole('heading', { name: /Local/ })).toBeVisible();
    await expect(page.getByText('Uncommitted changes')).toBeVisible();
    await shot(page, '6-inbox');

    // Merged into main, so nothing is left to review.
    await page.getByRole('button', { name: 'Open Review', exact: true }).click();
    git('add', '.');
    git('commit', '-qm', 'the rest');
    git('branch', '-f', 'main', 'keyboard-nav');
    await expect(page.getByText('No changes to review')).toBeVisible({ timeout: 20_000 });
    await shot(page, '7-nothing-left');
    await page.getByRole('button', { name: 'Remove from Inbox' }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Inbox' })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Local/ })).toBeHidden();
  } finally {
    await close();
  }
});

// The agent, GitHub and the undo are mocked. Their own tests use real Git repositories.
test('sends a local branch to the agent, undoes its edits and creates a pull request', async () => {
  const { app, page, git, close } = await setUp();
  try {
    git('remote', 'add', 'origin', 'https://github.com/octo/hello.git');
    await openInbox(page);
    await page.getByRole('button', { name: 'Review Branch' }).click();
    await page.getByRole('button', { name: 'Add Folder' }).click();
    await expect(page.getByText('octo/hello · 1 commit, 1 uncommitted file')).toBeVisible();
    await page.getByRole('button', { name: 'Start Review' }).click();
    await expect(page.getByRole('button', { name: /app\.ts/ }).first()).toBeVisible();
    const id = await page.evaluate(
      async () => (await window.preview.pullRequests.list()).pullRequests[0]!.id,
    );

    await app.evaluate(({ ipcMain }, pullRequestId) => {
      const calls: Record<string, unknown> = {};
      Object.assign(globalThis, { calls });
      const task = {
        id: 1,
        pullRequestId,
        status: 'completed',
        attempts: 1,
        error: null,
        queue: null,
        report: {
          items: [{ id: 'C1', outcome: 'fixed', note: 'Renamed it.' }],
          tests: [],
          summary: 'Fixed it.',
        },
        costUsd: null,
        question: null,
        push: null,
        ci: null,
        edits: { files: 2, undone: false },
        createdAt: new Date().toISOString(),
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
      };
      const mock = (channel: string, answer: (input: unknown) => unknown) => {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, (_event, input: unknown) => {
          calls[channel] = input;
          return answer(input);
        });
      };
      mock('agentTasks.list', () => [task]);
      mock('agentTasks.listActivity', () => []);
      mock('agentTasks.changes', () => []);
      mock('pullRequestReviews.submit', () => ({ status: 'submitted' }));
      mock('localReviews.undoEdits', () => {
        task.edits.undone = true;
        return { status: 'undone' };
      });
      mock('localReviews.createPullRequest', () => ({
        status: 'rejected',
        message: 'GitHub said no.',
      }));
    }, id);
    const calls = () =>
      app.evaluate(() => (globalThis as unknown as { calls: Record<string, unknown> }).calls);

    // Reloads, so the mocked task shows right away.
    await addFinding(page);
    await openInbox(page);
    await expect(page.getByText('The edits are in your folder, uncommitted.')).toBeVisible();
    await shot(page, '1-agent-done');
    await page.getByRole('button', { name: 'Undo Edits' }).click();
    await shot(page, '2-undo');
    await page.getByRole('dialog').getByRole('button', { name: 'Undo Edits' }).click();
    await expect(page.getByText('You undid these edits.')).toBeVisible();
    expect((await calls())['localReviews.undoEdits']).toEqual({ taskId: 1 });

    await page.getByRole('button', { name: 'Open Review', exact: true }).click();
    await page.getByRole('button', { name: 'Finish Review' }).click();
    await page.getByRole('menuitem', { name: /Send to Agent/ }).click();
    await expect(page.getByRole('dialog')).toContainText(
      'The agent works on 1 finding in your folder.',
    );
    await shot(page, '3-send');
    await page.getByRole('dialog').getByRole('button', { name: 'Submit' }).click();
    await expect(page.getByRole('dialog')).toContainText('Its edits stay there, uncommitted');
    expect((await calls())['pullRequestReviews.submit']).toMatchObject({
      pullRequestId: id,
      verdict: 'comment',
      sendToAgent: true,
    });
    await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Open Review', exact: true }).click();

    await page.getByRole('button', { name: 'Finish Review' }).click();
    await page.getByRole('menuitem', { name: /Create Pull Request/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Create Pull Request' });
    await expect(dialog.getByLabel('Title')).toHaveValue('add keys');
    await dialog.getByLabel('Title').fill('Add keyboard navigation');
    await expect(dialog.getByLabel('Commit message for 1 uncommitted file')).toHaveValue(
      'Add keyboard navigation',
    );
    await dialog.getByText('Open as draft').click();
    await dialog.getByRole('button', { name: 'Create Pull Request' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('GitHub said no.');
    await shot(page, '4-create');
    expect((await calls())['localReviews.createPullRequest']).toMatchObject({
      pullRequestId: id,
      title: 'Add keyboard navigation',
      commitMessage: 'Add keyboard navigation',
      draft: true,
    });
  } finally {
    await close();
  }
});
