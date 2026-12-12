// A folder/file query can omit parent and intervening folders, but keeps folder names scoped.
export function matchesRepositoryFile(path: string, query: string): boolean {
  const normalized = query.trim().toLowerCase().replaceAll('\\', '/').replace(/^\.\//, '');
  const candidate = path.toLowerCase().replaceAll('\\', '/');
  if (!normalized.includes('/')) return candidate.includes(normalized);
  const parts = normalized.split('/').filter(Boolean);
  const pathParts = candidate.split('/');
  const name = pathParts.pop() ?? '';
  const filename = normalized.endsWith('/') ? '' : (parts.pop() ?? '');
  if (!name.includes(filename)) return false;
  let from = 0;
  for (const folder of parts) {
    const index = pathParts.indexOf(folder, from);
    if (index === -1) return false;
    from = index + 1;
  }
  return true;
}
