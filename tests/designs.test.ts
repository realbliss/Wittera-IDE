import { describe, expect, it, vi } from 'vitest'
import { designs, currentDesign } from '../src/Design'
import { quoteFile } from '../src/platform'
describe('workspaces', () => {
  it('exposes only the two supported layouts', () => {
    expect(designs.map((d) => d.name)).toEqual(['Wittera style', 'Classic'])
  })
  it('migrates invalid layouts and keeps Classic', () => {
    let value = 'previous'
    vi.stubGlobal('localStorage', {
      getItem: () => value,
      setItem: (_: string, next: string) => {
        value = next
      },
    })
    try {
      expect(currentDesign()).toBe('wittera')
      expect(value).toBe('wittera')
      value = 'classic'
      expect(currentDesign()).toBe('classic')
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('quotes paths for both shells', () => {
    expect(quoteFile("a'b.ts", true)).toBe("'./a'\\''b.ts'")
    expect(quoteFile("a'b.ts", false)).toBe("'./a''b.ts'")
  })
})
