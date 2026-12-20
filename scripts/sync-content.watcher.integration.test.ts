import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it, vi } from 'vitest'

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

describe('filesystem watcher collision regeneration', () => {
  it('warns after real markdown addition and change events', async () => {
    const originalEnv = { ...process.env }
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdsite-real-watcher-'))
    const contentDir = path.join(tempDir, 'content')
    const configPath = path.join(tempDir, 'mdsite.yml')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    let watcher: Awaited<ReturnType<typeof startWatcher>> | undefined
    let sawEvent = false
    const events: string[] = []

    try {
      await fs.mkdir(path.join(contentDir, 'foo'), { recursive: true })
      await fs.mkdir(path.join(contentDir, 'generated-build'), { recursive: true })
      await fs.mkdir(path.join(contentDir, 'generated-output'), { recursive: true })
      await fs.writeFile(path.join(contentDir, 'foo', 'index.md'), '# Landing\n')
      for (const dir of ['generated-build', 'generated-output']) {
        await fs.writeFile(path.join(contentDir, dir, 'existing.md'), '# Existing\n')
      }
      await fs.writeFile(configPath, 'paths:\n  ignore: []\n  build: content/generated-build\n  output: content/generated-output\n')
      process.env = {
        ...originalEnv,
        CONTENT_DIR: contentDir,
        MDSITE_CONFIG_PATH: configPath,
        MDSITE_PUBLIC_DIR: path.join(tempDir, 'public'),
      }

      watcher = await startWatcher()
      watcher.on('all', (_event, filePath) => {
        sawEvent = true
        events.push(path.resolve(filePath))
      })
      await once(watcher, 'ready', { signal: AbortSignal.timeout(5000) })
      expect(warn.mock.calls.some(call => call.map(String).join(' ').includes('collision'))).toBe(false)

      async function expectRegeneration(): Promise<void> {
        await vi.waitFor(() => {
          const messages = log.mock.calls.map(call => call.map(String).join(' '))
          expect(messages.some(message => message.includes('Navigation tree generated:'))).toBe(true)
          expect(messages.some(message => message.includes('Search index generated:'))).toBe(true)
          expect(messages.some(message => message.includes('Footer links generated:'))).toBe(true)
          expect(warn.mock.calls.some(call => {
            const warning = call.map(String).join(' ').replaceAll('\\', '/')
            return warning.includes('collision') && warning.includes('/foo')
              && warning.includes('foo.md') && warning.includes('foo/index.md')
          })).toBe(true)
        }, { timeout: 10000, interval: 100 })
      }

      log.mockClear()
      await fs.writeFile(path.join(contentDir, 'foo.md'), '# Direct\n')
      await expectRegeneration()

      log.mockClear()
      warn.mockClear()
      await fs.writeFile(path.join(contentDir, 'foo', 'index.md'), '# Updated landing\n')
      await expectRegeneration()

      log.mockClear()
      events.length = 0
      const excludedFiles: string[] = []
      for (const dir of ['generated-build', 'generated-output']) {
        const existing = path.join(contentDir, dir, 'existing.md')
        const added = path.join(contentDir, dir, 'added.md')
        excludedFiles.push(existing, added)
        await fs.writeFile(existing, '# Changed\n')
        await fs.writeFile(added, '# Added\n')
      }
      await new Promise(resolve => setTimeout(resolve, 6500))
      expect(events.filter(file => excludedFiles.includes(file))).toEqual([])
      expect(log.mock.calls.some(call => call.map(String).join(' ').includes('Regenerating'))).toBe(false)
      expect(error).not.toHaveBeenCalled()
    } finally {
      await watcher?.close()
      if (sawEvent) await new Promise(resolve => setTimeout(resolve, 6500))
      process.env = originalEnv
      vi.restoreAllMocks()
      await fs.rm(tempDir, { recursive: true, force: true })
    }
  }, 45000)
})
