export type RowKey = PropertyKey | { readonly slot: number };

export function inferredRowKey(item: unknown): PropertyKey | undefined {
  if (item === null || typeof item !== "object") return;
  const id = (item as { id?: unknown }).id;
  if (typeof id === "string" || typeof id === "number" || typeof id === "symbol") {
    return id;
  }
}

export function resolveRowKeys(
  items: readonly unknown[],
  anonymousKey: (item: unknown) => RowKey
): RowKey[] {
  const keys = items.map(inferredRowKey);
  const seen = new Set<PropertyKey>();
  const duplicates = new Set<PropertyKey>();
  for (const value of keys) {
    if (value === undefined) continue;
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return keys.map((value, index) =>
    value === undefined || duplicates.has(value) ? anonymousKey(items[index]) : value
  );
}
