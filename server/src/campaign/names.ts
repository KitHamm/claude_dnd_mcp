const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j]!;
      prev[j] = Math.min(up + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length]!;
}

/**
 * Match a name against existing rows. `exact` ignores case and punctuation ("Net-Mender" = "net mender").
 * `similar` are different names that are close enough to be a likely mistake: one contains the other,
 * or they differ by a letter or two ("Corwin" / "Corwen").
 */
export function matchName<T extends { name: string }>(rows: T[], name: string): { exact?: T; similar: T[] } {
  const n = norm(name);
  const exact = rows.find((r) => norm(r.name) === n);
  if (exact) return { exact, similar: [] };
  const similar = rows.filter((r) => {
    const m = norm(r.name);
    if (n.length >= 3 && m.length >= 3 && (m.includes(n) || n.includes(m))) return true;
    return levenshtein(n, m) <= Math.max(1, Math.floor(Math.min(n.length, m.length) / 5));
  });
  return { similar };
}

/** Drop null and undefined fields so tool output stays compact. */
export function compact<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0)),
  ) as Partial<T>;
}
