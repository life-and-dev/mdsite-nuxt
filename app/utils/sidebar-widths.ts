const minimumContentWidth = 320

export function resolveSidebarWidths(
  menuWidth: number,
  tocWidth: number,
  viewportWidth: number,
  showToc: boolean
): { menu: number, toc: number } {
  const visibleTocWidth = showToc ? tocWidth : 0
  const maxWidth = Math.max(menuWidth, visibleTocWidth)
  const availableWidth = Math.max(0, viewportWidth - minimumContentWidth)
  // Normalize before summing so very large valid widths cannot overflow.
  const scale = Math.min(1, availableWidth / maxWidth / (menuWidth / maxWidth + visibleTocWidth / maxWidth))

  return { menu: menuWidth * scale, toc: visibleTocWidth * scale }
}
