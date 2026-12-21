import { describe, expect, it } from 'vitest'
import { formatPages, parsePages, parseRangeGroups } from '../../src/engine/ranges'

describe('page ranges', () => {
  it('makes one group for each comma', () => {
    expect(parseRangeGroups('1-3, 5', 10)).toEqual([[0, 1, 2], [4]])
  })
  it('supports open-ended and descending ranges', () => {
    expect(parseRangeGroups('-2, 9-, 4-2', 10)).toEqual([[0, 1], [8, 9], [3, 2, 1]])
  })
  it('treats blank as every page and removes repeats', () => {
    expect(parsePages('  ', 3)).toEqual([0, 1, 2])
    expect(parsePages('1-3, 2, 3', 3)).toEqual([0, 1, 2])
  })
  it.each(['0', '11', '1-99', 'abc', '1-2-3', '-', ','])('rejects %j', (input) => {
    expect(() => parseRangeGroups(input, 10)).toThrow()
  })
  it('formats picks as compact ranges', () => {
    expect(formatPages([4, 0, 1, 2, 2])).toBe('1-3, 5')
    expect(formatPages([])).toBe('')
  })
})
