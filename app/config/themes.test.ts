import { describe, expect, it, vi } from 'vitest'

vi.mock('../../utils/mdsite-config', () => ({
  loadMdsiteConfigSync: () => ({
    config: {
      themes: {
        layout: { 'menu-width': 256, 'toc-width': 384 },
        light: { colors: { primary: '#111111' } },
        dark: { colors: { primary: '#eeeeee' } }
      }
    }
  })
}))

import { getDomainThemes } from './themes'

describe('getDomainThemes', () => {
  it('passes only color themes to Vuetify', () => {
    const themes = getDomainThemes(undefined)

    expect(Object.keys(themes)).toEqual(['light', 'dark'])
    expect(themes.light?.dark).toBe(false)
    expect(themes.dark?.dark).toBe(true)
  })
})
