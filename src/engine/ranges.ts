import { UserError } from './types'

/**
 * Parses "1-3, 5, 8-" into groups of zero-based page indexes, one per comma.
 * Open-ended ranges run to the first or last page, and "5-3" counts down.
 */
export function parseRangeGroups(input: string, pageCount: number): number[][] {
  const parts = input.split(',').map((part) => part.trim()).filter(Boolean)
  if (parts.length === 0) throw new UserError('Enter at least one page, such as 1-3, 5.')

  return parts.map((part) => {
    const match = /^(\d*)\s*(-?)\s*(\d*)$/.exec(part)
    if (!match || (!match[1] && !match[3])) {
      throw new UserError(`"${part}" isn't a page range. Use a format like 1-3, 5.`)
    }
    const [, first, dash, last] = match
    const start = first ? Number(first) : 1
    const end = dash ? (last ? Number(last) : pageCount) : start
    for (const page of [start, end]) {
      if (page < 1 || page > pageCount) {
        throw new UserError(`Page ${page} doesn't exist. This file has ${pageCount} pages.`)
      }
    }
    const step = start <= end ? 1 : -1
    return Array.from({ length: Math.abs(end - start) + 1 }, (_, i) => start - 1 + i * step)
  })
}

/** Like parseRangeGroups, but flattened with repeats removed. Blank means every page. */
export function parsePages(input: string, pageCount: number): number[] {
  if (!input.trim()) return Array.from({ length: pageCount }, (_, i) => i)
  return [...new Set(parseRangeGroups(input, pageCount).flat())]
}

/** Formats zero-based indexes as a compact range string: [0,1,2,4] becomes "1-3, 5". */
export function formatPages(indexes: number[]): string {
  const sorted = [...new Set(indexes)].sort((a, b) => a - b)
  const runs: [number, number][] = []
  for (const index of sorted) {
    const run = runs.at(-1)
    if (run && run[1] === index - 1) run[1] = index
    else runs.push([index, index])
  }
  return runs.map(([a, b]) => (a === b ? `${a + 1}` : `${a + 1}-${b + 1}`)).join(', ')
}
