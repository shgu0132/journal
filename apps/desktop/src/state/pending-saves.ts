/*
 * Work that has to reach the disk before the journal locks. Locking wipes the
 * keys, so anything still unsaved by then would be lost.
 */
const flushers = new Set<() => Promise<void>>();

export function onBeforeLock(flush: () => Promise<void>): () => void {
  flushers.add(flush);
  return () => flushers.delete(flush);
}

/** Save everything pending. Gives up after `limitMs`, so an unreachable folder can't keep the journal open. */
export async function flushPendingSaves(limitMs = 5000): Promise<void> {
  const all = Promise.allSettled([...flushers].map((f) => f()));
  await Promise.race([all, new Promise((r) => setTimeout(r, limitMs))]);
}
