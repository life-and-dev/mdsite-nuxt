import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { buildEditUrl, useSourceEdit } from './useSourceEdit'

const prefix = 'https://github.com/org/repo/edit/main'

describe('buildEditUrl', () => {
  it('requires both a prefix and a source file', () => {
    expect(buildEditUrl('', 'index.md')).toBeUndefined()
    expect(buildEditUrl('  ', 'index.md')).toBeUndefined()
    expect(buildEditUrl(prefix)).toBeUndefined()
    expect(buildEditUrl(prefix, '')).toBeUndefined()
  })

  it('normalizes the prefix without deriving a filename from a route', () => {
    expect(buildEditUrl(`  ${prefix}///  `, 'index.md')).toBe(`${prefix}/index.md`)
    expect(buildEditUrl(prefix, 'README.md')).toBe(`${prefix}/README.md`)
    expect(buildEditUrl(prefix, 'guides/setup/index.md')).toBe(`${prefix}/guides/setup/index.md`)
  })

  it('encodes reserved and Unicode characters in raw source filenames', () => {
    expect(buildEditUrl(prefix, 'café/a #?%.md'))
      .toBe(`${prefix}/caf%C3%A9/a%20%23%3F%25.md`)
    expect(buildEditUrl(prefix, 'bad%escape.md')).toBe(`${prefix}/bad%25escape.md`)
    expect(buildEditUrl(prefix, 'literal%2Fname.md')).toBe(`${prefix}/literal%252Fname.md`)
    expect(buildEditUrl(prefix, 'raw%20name.md')).toBe(`${prefix}/raw%2520name.md`)
    expect(buildEditUrl(prefix, 'raw name.md')).toBe(`${prefix}/raw%20name.md`)
  })
})

describe('useSourceEdit', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('tracks the injected canonical source while navigation loads', () => {
    const source = ref<string | undefined>('index.md')
    vi.stubGlobal('useSiteConfig', () => ({ features: { sourceEdit: prefix } }))
    vi.stubGlobal('inject', (key: string) => {
      expect(key).toBe('canonical-content-source-file')
      return source
    })
    const { getEditUrl } = useSourceEdit()

    expect(getEditUrl()).toBe(`${prefix}/index.md`)
    source.value = undefined
    expect(getEditUrl()).toBeUndefined()
    source.value = 'divine/texts/1-john-5-20.md'
    expect(getEditUrl()).toBe(`${prefix}/divine/texts/1-john-5-20.md`)
    source.value = undefined
    expect(getEditUrl()).toBeUndefined()
  })

  it('returns no href when injection or prefix is missing', () => {
    vi.stubGlobal('useSiteConfig', () => ({ features: { sourceEdit: prefix } }))
    vi.stubGlobal('inject', () => undefined)
    expect(useSourceEdit().getEditUrl()).toBeUndefined()

    vi.stubGlobal('useSiteConfig', () => ({ features: { sourceEdit: '' } }))
    vi.stubGlobal('inject', () => ref('index.md'))
    expect(useSourceEdit().getEditUrl()).toBeUndefined()
  })
})
