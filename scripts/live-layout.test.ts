import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

describe('live layout configuration', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('reads current normalized widths on each request without caching', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'mdsite-live-layout-'))
    try {
      const configPath = path.join(dir, 'mdsite.yml')
      vi.stubEnv('MDSITE_CONFIG_PATH', configPath)
      vi.stubEnv('NUXT_CONTENT_PATH', dir)
      vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
      const setHeader = vi.fn()
      vi.stubGlobal('setResponseHeader', setHeader)
      const { default: handler } = await import('../server/api/_mdsite-layout.get')
      const request = {} as Parameters<typeof handler>[0]

      writeFileSync(configPath, 'themes:\n  layout:\n    menu-width: 256\n    toc-width: 384\n')
      expect(await handler(request)).toEqual({ 'menu-width': 256, 'toc-width': 384 })

      writeFileSync(configPath, 'themes:\n  layout:\n    menu-width: 500\n    toc-width: -1\n')
      expect(await handler(request)).toEqual({ 'menu-width': 500, 'toc-width': 320 })
      expect(setHeader).toHaveBeenCalledWith(request, 'Cache-Control', 'no-store')

      writeFileSync(configPath, 'themes: [')
      expect(await handler(request)).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
