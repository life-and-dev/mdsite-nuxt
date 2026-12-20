import { afterEach, describe, expect, it, vi } from 'vitest'
import { lookupCanonicalContent } from './useCanonicalContent'
import { buildEditUrl } from './useSourceEdit'

vi.mock('~~/utils/content-routes', async () => import('../../utils/content-routes'))

const prefix = 'https://github.com/org/repo/edit/main'

function mockPages(routes: Record<string, string[]>): ReturnType<typeof vi.fn> {
  const path = vi.fn((route: string) => ({
    all: async (): Promise<{ id: string }[]> => (routes[route] ?? []).map(id => ({ id }))
  }))
  vi.stubGlobal('queryCollection', (collection: string) => {
    expect(collection).toBe('content')
    return { path }
  })
  return path
}

describe('lookupCanonicalContent', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('selects the actual source and href for a trailing-slash route', async () => {
    const path = mockPages({
      '/divine/texts/1-john-5-20': ['content/divine/texts/1-john-5-20.md']
    })
    const result = await lookupCanonicalContent('/divine/texts/1-john-5-20/')

    expect(path).toHaveBeenCalledWith('/divine/texts/1-john-5-20')
    expect(result.route).toBe('/divine/texts/1-john-5-20')
    expect(result.page?.id).toBe('content/divine/texts/1-john-5-20.md')
    expect(buildEditUrl(prefix, result.page?.id.replace(/^content\//, '')))
      .toBe(`${prefix}/divine/texts/1-john-5-20.md`)
  })

  it.each([
    ['/', 'content/index.md', 'index.md'],
    ['/README', 'content/README.md', 'README.md'],
    ['/guide/setup/', 'content/guide/setup/index.md', 'guide/setup/index.md']
  ])('selects %s from its Markdown source', async (route, id, source) => {
    mockPages({ [route.replace(/\/+$/, '') || '/']: [id] })
    const result = await lookupCanonicalContent(route)
    expect(result.page?.id).toBe(id)
    expect(buildEditUrl(prefix, result.page?.id.replace(/^content\//, '')))
      .toBe(`${prefix}/${source}`)
  })

  it.each([
    [['content/foo.md', 'content/foo/index.md']],
    [['content/foo/index.md', 'content/foo.md']]
  ])('prefers foo.md over foo/index.md regardless of result order', async (ids) => {
    mockPages({ '/foo': ids })
    const result = await lookupCanonicalContent('/foo/')
    expect(result.page?.id).toBe('content/foo.md')
    expect(buildEditUrl(prefix, result.page?.id.replace(/^content\//, ''))).toBe(`${prefix}/foo.md`)
  })

  it('retries decoded routes and preserves the encoded requested route', async () => {
    const path = mockPages({ '/café/a #?': ['content/café/a #?.md'] })
    const result = await lookupCanonicalContent('/caf%C3%A9/a%20%23%3F/')
    expect(path.mock.calls.map(call => call[0])).toEqual(['/caf%C3%A9/a%20%23%3F', '/café/a #?'])
    expect(result.route).toBe('/caf%C3%A9/a%20%23%3F')
    expect(result.page?.id).toBe('content/café/a #?.md')
    expect(buildEditUrl(prefix, result.page?.id.replace(/^content\//, '')))
      .toBe(`${prefix}/caf%C3%A9/a%20%23%3F.md`)
  })

  it('returns no page for missing sources and explicit index routes', async () => {
    const path = mockPages({})
    expect(await lookupCanonicalContent('/missing/')).toEqual({ route: '/missing', page: null })
    expect(await lookupCanonicalContent('/guide/index/')).toEqual({ route: '/guide/index', page: null })
    expect(path).not.toHaveBeenCalledWith('/guide/index')
  })
})
