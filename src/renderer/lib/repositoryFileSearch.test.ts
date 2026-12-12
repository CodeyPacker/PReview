import { describe, expect, it } from 'vitest';
import { matchesRepositoryFile } from './repositoryFileSearch.ts';

describe('repository file search', () => {
  it('finds a folder and filename beneath parent directories', () => {
    expect(matchesRepositoryFile('src/jump/list.js', 'jump/list.js')).toBe(true);
    expect(matchesRepositoryFile('jump/list.js', 'jump/list.js')).toBe(true);
  });
  it('finds a file in a nested directory within the requested folder', () => {
    expect(matchesRepositoryFile('src/jump/utils/list.js', 'jump/list.js')).toBe(true);
    expect(matchesRepositoryFile('src/other/list.js', 'jump/list.js')).toBe(false);
    expect(matchesRepositoryFile('src/longjump/list.js', 'jump/list.js')).toBe(false);
  });
  it('matches folders in their requested order', () => {
    expect(matchesRepositoryFile('src/jump/utils/list.js', 'jump/utils/list.js')).toBe(true);
    expect(matchesRepositoryFile('src/utils/jump/list.js', 'jump/utils/list.js')).toBe(false);
  });
  it('accepts either slash style, case differences, and a relative-path prefix', () => {
    expect(matchesRepositoryFile('src/Jump/List.js', ' ./JUMP/list.js ')).toBe(true);
    expect(matchesRepositoryFile('src/jump/list.js', 'jump\\list.js')).toBe(true);
  });
  it('keeps plain filename searches and partial filenames', () => {
    expect(matchesRepositoryFile('src/jump/list.js', 'list')).toBe(true);
    expect(matchesRepositoryFile('src/jump/list.js', 'jump/li')).toBe(true);
    expect(matchesRepositoryFile('src/jump/list.js', 'jump/other')).toBe(false);
  });
  it('allows a folder-only query and an empty query', () => {
    expect(matchesRepositoryFile('src/jump/utils/list.js', 'jump/')).toBe(true);
    expect(matchesRepositoryFile('src/other/jump.js', 'jump/')).toBe(false);
    expect(matchesRepositoryFile('src/jump/list.js', '')).toBe(true);
  });
});
