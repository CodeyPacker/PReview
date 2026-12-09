import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createToolGate } from './gate.ts';

let root: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'preview-gate-')));
  mkdirSync(join(root, '.git', 'hooks'), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const decide = async (tool: string, path: string) => {
  const gate = createToolGate({
    root,
    onQuestion: () => Promise.resolve({ behavior: 'deny', message: '' }),
  });
  const result = await gate(tool, { file_path: path }, {
    signal: new AbortController().signal,
  } as Parameters<typeof gate>[2]);
  return result?.behavior;
};

it("blocks writes to Git's own files", async () => {
  symlinkSync(join(root, '.git', 'hooks'), join(root, 'link'));
  expect(await decide('Write', '.git/hooks/pre-commit')).toBe('deny');
  expect(await decide('Edit', join(root, '.GIT', 'config'))).toBe('deny');
  expect(await decide('Write', 'link/pre-commit')).toBe('deny');
  expect(await decide('Write', '.gitignore')).toBe('allow');
  expect(await decide('Write', 'src/app.ts')).toBe('allow');
});
