export function isValidPathShape(p: string): boolean {
  if (!p || typeof p !== 'string') return false;
  if (p.includes('\0')) return false;
  if (p.includes('..')) return false;
  // Absolute POSIX: starts with /
  if (p.startsWith('/')) return true;
  // Windows drive absolute: e.g. C:\ or C:/
  if (/^[a-zA-Z]:[/\\]/.test(p)) return true;
  // UNC: \\server\share or //server/share
  if (p.startsWith('\\\\') || p.startsWith('//')) {
    const parts = p.slice(2).split(/[\\/]/);
    return (
      parts.length >= 2 &&
      parts[0].length > 0 &&
      parts[1].length > 0 &&
      !parts[0].includes(' ') &&
      !parts[1].includes(' ')
    );
  }
  return false;
}

export function normalizePathForComparison(p: string): string {
  let norm = p.replace(/\\/g, '/');
  const isUnc = norm.startsWith('//');
  if (isUnc) {
    norm = '//' + norm.slice(2).replace(/\/+/g, '/');
  } else {
    norm = norm.replace(/\/+/g, '/');
  }
  if (/^[a-zA-Z]:/.test(norm)) {
    norm = norm[0].toUpperCase() + norm.slice(1);
    if (norm.length === 2) norm += '/';
  }
  if (norm.length > 1 && norm.endsWith('/')) {
    if (!/^[a-zA-Z]:\/$/.test(norm)) {
      norm = norm.slice(0, -1);
    }
  }
  return norm;
}

export function isPathContained(candidate: string, root: string): boolean {
  if (!isValidPathShape(candidate) || !isValidPathShape(root)) return false;
  const c = normalizePathForComparison(candidate);
  const r = normalizePathForComparison(root);
  if (r === '/') return c.startsWith('/');
  if (r.endsWith('/')) return c === r.slice(0, -1) || c.startsWith(r);
  return c === r || c.startsWith(r + '/');
}
