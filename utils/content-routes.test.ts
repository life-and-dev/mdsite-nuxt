import { describe, expect, it } from 'vitest'
import { normalizeMarkdownHref, selectRouteSources, sourceFileToRoute } from './content-routes'

describe('content routes', () => {
  it.each([
    ['index.md', '/'],
    ['foo.md', '/foo'],
    ['foo/index.md', '/foo'],
    ['divine/texts/index.md', '/divine/texts'],
    ['divine\\texts\\john.md', '/divine/texts/john'],
  ])('maps %s to %s', (source, route) => {
    expect(sourceFileToRoute(source)).toBe(route)
  })

  it('selects the explicit file over the index regardless of input order', () => {
    for (const sources of [['foo.md', 'foo/index.md'], ['foo/index.md', 'foo.md']]) {
      expect(selectRouteSources(sources).get('/foo')).toBe('foo.md')
    }
    expect(selectRouteSources(['index.md', 'foo/index.md']).get('/')).toBe('index.md')
    expect(selectRouteSources(['foo/index.md']).get('/foo')).toBe('foo/index.md')
  })

  it.each([
    ['texts/john-1-18.md?edition=1#verse', 'divine/texts.md', '/divine/texts/john-1-18?edition=1#verse'],
    ['john-1-18.md#verse', 'divine/texts/index.md', '/divine/texts/john-1-18#verse'],
    ['../index.md', 'divine/texts/index.md', '/divine'],
    ['/index.md', undefined, '/'],
    ['/content/content/divine/texts/index.md?x=1#top', undefined, '/divine/texts?x=1#top'],
    ['/mdsite/divine/texts.md', undefined, '/mdsite/divine/texts'],
    ['relative.md', undefined, 'relative.md'],
    ['../image.png?size=1#top', 'divine/texts.md', '../image.png?size=1#top'],
    ['https://example.com/a.md?x=1#top', 'index.md', 'https://example.com/a.md?x=1#top'],
    ['//example.com/a.md', 'index.md', '//example.com/a.md'],
    ['mailto:user@example.com', 'index.md', 'mailto:user@example.com'],
    ['#top', 'index.md', '#top'],
    ['?q=1', 'index.md', '?q=1'],
  ])('normalizes %s from %s', (href, source, expected) => {
    expect(normalizeMarkdownHref(href, source)).toBe(expected)
  })
})
