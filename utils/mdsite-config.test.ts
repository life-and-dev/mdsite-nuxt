import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { loadMdsiteConfigSync } from './mdsite-config'

describe('layout width configuration', () => {
  it.each([
    ['', { 'menu-width': 320, 'toc-width': 320 }],
    ['    menu-width: 256\n    toc-width: 384\n', { 'menu-width': 256, 'toc-width': 384 }],
    ['    toc-width: 280\n', { 'menu-width': 320, 'toc-width': 280 }],
    ['    menu-width: -1\n    toc-width: "400px"\n', { 'menu-width': 320, 'toc-width': 320 }],
    ['    menu-width: 0\n    toc-width: .inf\n', { 'menu-width': 320, 'toc-width': 320 }]
  ])('normalizes layout widths from %j', (widths, expected) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'mdsite-layout-'))
    try {
      const configPath = path.join(dir, 'mdsite.yml')
      writeFileSync(configPath, widths ? `themes:\n  layout:\n${widths}` : '{}\n')

      const { config } = loadMdsiteConfigSync({ configPath, contentPath: dir })

      expect(config.themes.layout).toEqual(expected)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
