// Shares one cron run's time between workspaces, so a workspace with a big backlog can't use it all
// and the ones listed last still get their turn as the number of clients grows.

export type DrainTotals = { processed: number; accepted: number; tested: number; retrying: number; failed: number; needsReview: number }
type DrainResult = DrainTotals & { more: boolean }

const emptyTotals = (): DrainTotals => ({ processed: 0, accepted: 0, tested: 0, retrying: 0, failed: 0, needsReview: 0 })

/** Starts the list at `seed` and wraps around, so a changing seed means no workspace is always last. */
export function rotate<T>(items: T[], seed: number): T[] {
  if (!items.length) return items
  const start = ((seed % items.length) + items.length) % items.length
  return [...items.slice(start), ...items.slice(0, start)]
}

/**
 * Drains each workspace with an equal share of the time left. A workspace that finishes early leaves its
 * time to the rest; one that still has events waiting gets another turn if time remains after the round.
 */
export async function drainFairly(
  workspaces: string[],
  drain: (accountId: string, deadline: number) => Promise<DrainResult>,
  { deadline, minShareMs = 2_000, now = Date.now }: { deadline: number; minShareMs?: number; now?: () => number },
) {
  const totals = emptyTotals()
  const failed = new Set<string>()
  let pending = [...workspaces]
  while (pending.length && now() < deadline) {
    const unfinished: string[] = []
    for (const [index, workspace] of pending.entries()) {
      const left = deadline - now()
      if (left <= 0) {
        unfinished.push(...pending.slice(index))
        break
      }
      const share = Math.max(minShareMs, Math.floor(left / (pending.length - index)))
      try {
        const result = await drain(workspace, Math.min(deadline, now() + share))
        for (const key of Object.keys(totals) as (keyof DrainTotals)[]) totals[key] += result[key]
        if (result.more) unfinished.push(workspace)
      } catch {
        // One workspace's bad credentials must not stop delivery for the others.
        failed.add(workspace)
      }
    }
    // Stop when nothing is left, or nothing progressed (only failures), to avoid spinning.
    if (unfinished.length === pending.length && unfinished.every(id => failed.has(id))) break
    pending = unfinished.filter(id => !failed.has(id))
  }
  return { totals, failedWorkspaces: failed.size, unfinished: pending.length }
}
