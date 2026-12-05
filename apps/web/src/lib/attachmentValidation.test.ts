import { describe, expect, it } from 'vitest'
import { mergeFileSelections } from './attachmentValidation'

const DEFAULT_LAST_MODIFIED = 1_700_000_000_000

function fileOf(name: string, size: number, lastModified = DEFAULT_LAST_MODIFIED): File {
  return new File([new Uint8Array(size)], name, { lastModified })
}

describe('mergeFileSelections (U1)', () => {
  it('appends newly added files after the existing selection', () => {
    const a = fileOf('a.pdf', 10)
    const b = fileOf('b.pdf', 20)

    expect(mergeFileSelections([a], [b])).toEqual([a, b])
  })

  it('drops a file already selected (same name, size, and lastModified)', () => {
    const a = fileOf('a.pdf', 10)
    const sameAgain = fileOf('a.pdf', 10)

    expect(mergeFileSelections([a], [sameAgain])).toEqual([a])
  })

  it('treats the same name with a different size as a different file', () => {
    const a = fileOf('a.pdf', 10)
    const biggerA = fileOf('a.pdf', 20)

    expect(mergeFileSelections([a], [biggerA])).toEqual([a, biggerA])
  })

  it('treats the same name and size with a different lastModified as a different file', () => {
    const a = fileOf('a.pdf', 10, DEFAULT_LAST_MODIFIED)
    const editedA = fileOf('a.pdf', 10, DEFAULT_LAST_MODIFIED + 1000)

    expect(mergeFileSelections([a], [editedA])).toEqual([a, editedA])
  })

  it('de-duplicates within a single added batch too', () => {
    const a = fileOf('a.pdf', 10)
    const dup = fileOf('a.pdf', 10)

    expect(mergeFileSelections([], [a, dup])).toEqual([a])
  })

  it('returns a new array, leaving the existing one untouched', () => {
    const existing = [fileOf('a.pdf', 10)]

    const result = mergeFileSelections(existing, [fileOf('b.pdf', 20)])

    expect(result).not.toBe(existing)
    expect(existing).toHaveLength(1)
  })
})
