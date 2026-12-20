import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

describe('configured draft exclusion', () => {
  it('excludes named and bare drafts with Nuxt Content source matching', async () => {
    const fixtureDir = await fs.mkdtemp(path.join(os.tmpdir(), 'draft-content-'))
    vi.doMock('../utils/mdsite-config.js', () => ({
      loadMdsiteConfigSync: () => ({
        config: { paths: { ignore: [] } },
        contentDir: fixtureDir
      })
    }))

    try {
      await fs.mkdir(path.join(fixtureDir, 'nested'))
      await Promise.all([
        'foo.draft.md',
        '.draft.md',
        'nested/foo.draft.md',
        'nested/.draft.md',
        'ordinary.md',
        '.ordinary.md'
      ].map((file) => fs.writeFile(path.join(fixtureDir, file), '# Test')))

      const { default: contentConfig } = await import('../content.config')
      const source = contentConfig.collections.content.source?.[0]
      expect(source?.prepare).toBeDefined()
      expect(source?.getKeys).toBeDefined()
      await source!.prepare!({ rootDir: fixtureDir })
      expect((await source!.getKeys!()).sort()).toEqual(['.ordinary.md', 'ordinary.md'])
    } finally {
      vi.doUnmock('../utils/mdsite-config.js')
      vi.resetModules()
      await fs.rm(fixtureDir, { force: true, recursive: true })
    }
  }, 60000)
})
