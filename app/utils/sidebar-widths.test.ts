import { describe, expect, it } from 'vitest'

import { resolveSidebarWidths } from './sidebar-widths'

describe('resolveSidebarWidths', () => {
  it('preserves default widths at the desktop breakpoint', () => {
    expect(resolveSidebarWidths(320, 320, 960, true)).toEqual({ menu: 320, toc: 320 })
  })

  it('scales oversized drawers proportionally and leaves space for content', () => {
    expect(resolveSidebarWidths(500, 500, 960, true)).toEqual({ menu: 320, toc: 320 })
    const widths = resolveSidebarWidths(600, 200, 960, true)
    expect(widths.menu).toBeCloseTo(480)
    expect(widths.toc).toBeCloseTo(160)
  })

  it('uses configured widths again when the viewport is wide enough', () => {
    expect(resolveSidebarWidths(500, 500, 1320, true)).toEqual({ menu: 500, toc: 500 })
  })

  it('reserves no TOC space when the TOC is hidden', () => {
    expect(resolveSidebarWidths(500, 500, 960, false)).toEqual({ menu: 500, toc: 0 })
    expect(resolveSidebarWidths(1000, 500, 960, false)).toEqual({ menu: 640, toc: 0 })
  })

  it('handles very large finite configured widths without overlap', () => {
    const widths = resolveSidebarWidths(Number.MAX_VALUE, Number.MAX_VALUE, 960, true)
    expect(widths.menu).toBeCloseTo(320)
    expect(widths.toc).toBeCloseTo(320)
  })
})
