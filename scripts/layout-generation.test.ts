import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'
import YAML from 'yaml'

const { runBuildFallbackHooks } = vi.hoisted(() => ({
  runBuildFallbackHooks: vi.fn()
}))

vi.mock('./renderer-hooks', () => ({ runBuildFallbackHooks }))

describe('generation configuration with layout widths', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([
    [undefined, { 'menu-width': 320, 'toc-width': 320 }, '#123456', '#abcdef'],
    [{ 'menu-width': 256, 'toc-width': 384 }, { 'menu-width': 256, 'toc-width': 384 }, '#ff0000', '#001122'],
    [{ 'menu-width': 500, 'toc-width': 500 }, { 'menu-width': 500, 'toc-width': 500 }, '#00ff00', '#334455'],
    [{ 'menu-width': 640, 'toc-width': 240 }, { 'menu-width': 640, 'toc-width': 240 }, '#0000ff', '#667788']
  ])('passes layout %j and color themes into generation config', async (layout, expected, light, dark) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'mdsite-generation-layout-'))
    const originalArgv = process.argv
    try {
      const configPath = path.join(dir, 'mdsite.yml')
      writeFileSync(configPath, YAML.stringify({
        site: { name: 'Layout test' },
        themes: { layout, light: { colors: { primary: light } }, dark: { colors: { primary: dark } } }
      }))
      vi.stubEnv('MDSITE_CONFIG_PATH', configPath)
      vi.stubEnv('NUXT_CONTENT_PATH', dir)
      process.argv = [...originalArgv, 'generate']
      vi.stubGlobal('defineNuxtConfig', (config: unknown) => config)
      vi.resetModules()
      runBuildFallbackHooks.mockClear()

      const { default: rawConfig } = await import('../nuxt.config')
      const config = rawConfig as unknown as {
        ssr: boolean
        runtimeConfig: { public: { siteConfig: { themes: {
          layout: typeof expected
          light: { colors: { primary: string } }
          dark: { colors: { primary: string } }
        } } } }
        vuetify: { vuetifyOptions: { theme: { themes: Record<string, unknown> } } }
        app: { head: { style: unknown[] } }
        hooks: { 'build:before': () => Promise<void> }
      }
      const runtimeConfig = config.runtimeConfig.public.siteConfig

      expect(config.ssr).toBe(true)
      expect(runtimeConfig.themes.layout).toEqual(expected)
      expect(runtimeConfig.themes.light.colors.primary).toBe(light)
      expect(runtimeConfig.themes.dark.colors.primary).toBe(dark)
      expect(Object.keys(config.vuetify.vuetifyOptions.theme.themes)).toEqual(['light', 'dark'])
      expect(config.app.head.style[0]).toEqual(expect.objectContaining({
        innerHTML: expect.stringContaining('--v-theme-primary:')
      }))

      await config.hooks['build:before']()
      expect(runBuildFallbackHooks).toHaveBeenCalledWith(expect.objectContaining({
        themes: expect.objectContaining({ layout: expected })
      }))
    } finally {
      process.argv = originalArgv
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
