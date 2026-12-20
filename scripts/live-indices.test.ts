import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { MinimalTreeNode, SearchIndexEntry } from './generate-indices.js'

const { handlers, watcher } = vi.hoisted(() => ({
  handlers: new Map<string, (filePath: string) => void>(),
  watcher: { on: vi.fn() },
}))

vi.mock('chokidar', () => ({
  default: { watch: vi.fn(() => watcher) },
}))

vi.mock('fs-extra', async (importOriginal) => {
  const original = await importOriginal<typeof import('fs-extra')>()
  const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public')
  return {
    ...original,
    default: {
      ...original.default,
      pathExists: async (target: string): Promise<boolean> =>
        target === publicDir ? false : original.default.pathExists(target),
    },
  }
})

import { startWatcher } from './sync-content.js'

describe('live index regeneration', () => {
  const originalEnv = { ...process.env }
  let tempDir: string
  let contentDir: string
  let publicDir: string

  beforeEach(async () => {
    handlers.clear()
    watcher.on.mockImplementation((event: string, handler: (filePath: string) => void) => {
      handlers.set(event, handler)
      return watcher
    })
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdsite-live-indices-'))
    contentDir = path.join(tempDir, 'content')
    publicDir = path.join(tempDir, 'public')
    await fs.mkdir(path.join(contentDir, 'foo'), { recursive: true })
    await fs.writeFile(path.join(contentDir, 'foo', 'index.md'), '# Landing\n\nLanding content.')
    const configPath = path.join(tempDir, 'mdsite.yml')
    await fs.writeFile(configPath, 'paths:\n  ignore: []\n')
    process.env = { ...originalEnv, CONTENT_DIR: contentDir, MDSITE_PUBLIC_DIR: publicDir, MDSITE_CONFIG_PATH: configPath }
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    process.env = { ...originalEnv }
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  it('updates navigation and search when a direct page shadows and then releases a landing page', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const directFile = path.join(contentDir, 'foo.md')

    async function expectIndices(title: string, excerpt: string): Promise<void> {
      const navigation: MinimalTreeNode[] = JSON.parse(await fs.readFile(path.join(publicDir, '_navigation.json'), 'utf8'))
      const search: SearchIndexEntry[] = JSON.parse(await fs.readFile(path.join(publicDir, '_search-index.json'), 'utf8'))
      expect(navigation).toEqual([expect.objectContaining({ path: '/foo', title })])
      expect(search).toEqual([expect.objectContaining({ path: '/foo', title, excerpt })])
    }

    async function waitForRegeneration(): Promise<void> {
      await vi.waitFor(() => {
        const output = logSpy.mock.calls.map(call => call.map(String).join(' ')).join('\n')
        expect(output).toContain('Total menu items:')
        expect(output).toContain('Total indexed pages:')
        expect(output).toContain('Total footer links:')
      }, { timeout: 15000, interval: 100 })
    }

    await startWatcher()
    await expectIndices('Landing', 'Landing content.')
    expect(warnSpy.mock.calls.some(call => call.map(String).join(' ').includes('collision'))).toBe(false)

    logSpy.mockClear()
    await fs.writeFile(directFile, '# Direct\n\nDirect content.')
    expect(handlers.has('add')).toBe(true)
    handlers.get('add')!(directFile)
    await waitForRegeneration()
    await expectIndices('Direct', 'Direct content.')
    expect(warnSpy.mock.calls.some(call => {
      const warning = call.map(String).join(' ')
      return warning.includes('/foo') && warning.includes('foo.md') && warning.includes('foo/index.md')
    })).toBe(true)

    warnSpy.mockClear()
    logSpy.mockClear()
    await fs.unlink(directFile)
    expect(handlers.has('unlink')).toBe(true)
    handlers.get('unlink')!(directFile)
    await waitForRegeneration()
    await expectIndices('Landing', 'Landing content.')
    expect(warnSpy.mock.calls.some(call => call.map(String).join(' ').includes('collision'))).toBe(false)
    expect(errorSpy).not.toHaveBeenCalled()
  }, 40000)
})
