import { describe, expect, it } from 'vitest'
import { drainFairly, rotate } from './fair-drain'

const done = { processed: 1, accepted: 1, tested: 0, retrying: 0, failed: 0, needsReview: 0 }

describe('fair conversion drain', () => {
  it('rotates the starting workspace', () => {
    expect(rotate(['a', 'b', 'c'], 1)).toEqual(['b', 'c', 'a'])
    expect(rotate(['a', 'b', 'c'], 5)).toEqual(['c', 'a', 'b'])
    expect(rotate([], 3)).toEqual([])
  })

  it('gives each workspace an equal share instead of letting the first use all the time', async () => {
    let clock = 0
    const shares: Record<string, number> = {}
    const result = await drainFairly(['big', 'small', 'last'], async (id, until) => {
      shares[id] ??= until - clock
      // The big backlog uses its whole share; the others finish at once.
      if (id === 'big') { clock = until; return { ...done, more: true } }
      return { ...done, more: false }
    }, { deadline: 30_000, now: () => clock })
    expect(shares.big).toBe(10_000)
    expect(shares.small).toBe(10_000)
    expect(shares.last).toBe(20_000)
    expect(result.totals.processed).toBeGreaterThanOrEqual(3)
  })

  it('returns to unfinished workspaces while time remains and keeps going past failures', async () => {
    let clock = 0
    const calls: string[] = []
    const result = await drainFairly(['broken', 'busy'], async (id) => {
      calls.push(id)
      clock += 1_000
      if (id === 'broken') throw new Error('bad token')
      return { ...done, more: calls.filter(call => call === 'busy').length < 3 }
    }, { deadline: 40_000, now: () => clock })
    expect(calls).toEqual(['broken', 'busy', 'busy', 'busy'])
    expect(result).toMatchObject({ failedWorkspaces: 1, unfinished: 0 })
  })
})
