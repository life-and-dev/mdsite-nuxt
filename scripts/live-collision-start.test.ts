import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { handlers, spawnMock, watcher } = vi.hoisted(() => ({
  handlers: new Map<string, (filePath: string) => void>(),
  spawnMock: vi.fn(),
  watcher: { on: vi.fn() },
}))

vi.mock('child_process', () => ({ spawn: spawnMock }))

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

vi.mock('./generate-favicons.js', () => ({
  generateFavicons: vi.fn(),
  generateWebManifest: vi.fn(),
}))

describe('live startup collision warnings', () => {
  const originalArgv = [...process.argv]
  const originalEnv = { ...process.env }
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  let tempDir: string
  let contentDir: string
  let configPath: string

  beforeEach(async () => {
    vi.resetModules()
    handlers.clear()
    watcher.on.mockImplementation((event: string, handler: (filePath: string) => void) => {
      handlers.set(event, handler)
      return watcher
    })
    spawnMock.mockReset().mockReturnValue({ on: vi.fn() })
    tempDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'mdsite-live-collision-'))
    contentDir = path.join(tempDir, 'content')
    configPath = path.join(tempDir, 'mdsite.yml')
    await fsPromises.mkdir(path.join(contentDir, 'foo'), { recursive: true })
    await fsPromises.writeFile(path.join(contentDir, 'foo', 'index.md'), '# Landing\n')
    await fsPromises.writeFile(configPath, 'site:\n  name: Collision test\n')
    process.env = {
      ...originalEnv,
      CONTENT_DIR: contentDir,
      NUXT_CONTENT_PATH: contentDir,
      MDSITE_CONFIG_PATH: configPath,
      MDSITE_PUBLIC_DIR: path.join(tempDir, 'public'),
    }
    process.argv = ['node', path.join(rootDir, 'scripts/start.ts'), configPath]
    const originalRm = fs.promises.rm.bind(fs.promises)
    vi.spyOn(fs.promises, 'rm').mockImplementation(async (target, options) => {
      if (target === path.join(rootDir, '.data')) return
      await originalRm(target, options)
    })
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    process.argv = originalArgv
    process.env = { ...originalEnv }
    await fsPromises.rm(tempDir, { recursive: true, force: true })
  })

  function hasCollisionWarning(calls: unknown[][]): boolean {
    return calls.some(call => {
      const warning = call.map(String).join(' ')
      return warning.includes('collision') && warning.includes('/foo')
        && warning.includes('foo.md') && warning.includes('foo/index.md')
    })
  }

  it('warns about colliding routes during the actual dev entrypoint', async () => {
    await fsPromises.writeFile(path.join(contentDir, 'foo.md'), '# Direct\n')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    await import('./start.ts')

    expect(spawnMock).toHaveBeenCalledWith('npx', ['nuxt', 'dev'], expect.objectContaining({ cwd: rootDir }))
    expect(error).not.toHaveBeenCalled()
    expect(hasCollisionWarning(warn.mock.calls)).toBe(true)
  })

  it('regenerates collision warnings after a watched markdown addition', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await import('./start.ts')
    expect(spawnMock).toHaveBeenCalled()
    expect(hasCollisionWarning(warn.mock.calls)).toBe(false)
    log.mockClear()

    const directFile = path.join(contentDir, 'foo.md')
    await fsPromises.writeFile(directFile, '# Direct\n')
    vi.useFakeTimers()
    expect(handlers.has('add')).toBe(true)
    handlers.get('add')!(directFile)
    await vi.advanceTimersByTimeAsync(5000)
    vi.useRealTimers()

    await expect.poll(() => {
      const messages = [...log.mock.calls, ...error.mock.calls].map(call => call.map(String).join(' '))
      return [
        ['Navigation tree generated:', 'Failed to regenerate navigation:'],
        ['Search index generated:', 'Failed to regenerate search index:'],
        ['Footer links generated:', 'Failed to regenerate footer links:'],
      ].every(outcomes => outcomes.some(outcome => messages.some(message => message.includes(outcome))))
    }, { timeout: 15000 }).toBe(true)

    expect(error).not.toHaveBeenCalled()
    expect(hasCollisionWarning(warn.mock.calls)).toBe(true)
  }, 20000)
})
