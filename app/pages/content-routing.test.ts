import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { compileScript, parse } from '@vue/compiler-sfc'
import { renderToString } from '@vue/server-renderer'
import { transformWithEsbuild } from 'vite'
import * as Vue from 'vue'
import type { Component } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as baseUrl from '../../utils/base-url'
import * as contentRoutes from '../../utils/content-routes'

interface ContentPage {
  id: string
  title: string
  href?: string
}

interface Context {
  path: string
  pages: ContentPage[]
}

async function compileComponent(relativePath: string, context: Context): Promise<Component> {
  const filename = fileURLToPath(new URL(relativePath, import.meta.url))
  const { descriptor, errors } = parse(readFileSync(filename, 'utf8'), { filename })
  expect(errors).toEqual([])
  const script = compileScript(descriptor, { id: filename, inlineTemplate: true })
  const { code } = await transformWithEsbuild(script.content, `${filename}.ts`, { loader: 'ts', format: 'cjs' })
  const module = { exports: {} as { default: Component } }
  const requireDependency = (id: string): unknown => {
    if (id === 'vue') return Vue
    if (id.endsWith('/utils/content-routes')) return contentRoutes
    if (id.endsWith('/utils/base-url')) return baseUrl
    if (id === '~/composables/useCanonicalContent') {
      return {
        normalizeContentRoute: (path: string) => path.replace(/\/+$/, '') || '/',
        lookupCanonicalContent: async (path: string) => {
          const selected = contentRoutes.selectRouteSources(context.pages.map(page => page.id.replace(/^content\//, ''))).get(path)
          return { route: path, page: context.pages.find(page => page.id === `content/${selected}`) ?? null }
        },
      }
    }
    throw new Error(`Unexpected component dependency: ${id}`)
  }
  const queryCollection = vi.fn(() => ({
    path: (path: string) => ({
      all: async (): Promise<ContentPage[]> => path === context.path.replace(/\/+$/, '') || (path === '/' && context.path === '/')
        ? context.pages
        : [],
    }),
  }))
  const evaluate = new Function(
    'module', 'exports', 'require', 'computed', 'provide', 'inject', 'useRoute', 'useAsyncData',
    'queryCollection', 'createError', 'useSiteConfig', 'useRuntimeConfig', 'useHead', 'useContentPostProcessing', code,
  )
  evaluate(
    module, module.exports, requireDependency, Vue.computed, Vue.provide, Vue.inject,
    () => ({ path: context.path }),
    async (_key: string, load: () => Promise<ContentPage | null>) => ({ data: Vue.ref(await load()), pending: Vue.ref(false) }),
    queryCollection, (error: { statusCode: number }) => Object.assign(new Error('Page not found'), error),
    () => ({}), () => ({ app: { baseURL: '/deployed/' } }), () => {}, () => {},
  )
  return module.exports.default
}

async function renderPage(path: string, pages: ContentPage[], home = false): Promise<string> {
  const context = { path, pages }
  const page = await compileComponent(home ? './index.vue' : './[...slug].vue', context)
  const proseA = await compileComponent('../components/content/ProseA.vue', context)
  const app = Vue.createSSRApp(page)
  app.component('NuxtLink', Vue.defineComponent({
    props: ['to', 'target'],
    setup: (props, { slots }) => () => Vue.h('a', { href: props.to, target: props.target }, slots.default?.()),
  }))
  app.component('ContentRenderer', Vue.defineComponent({
    props: ['value'],
    setup: (props) => () => Vue.h('div', [
      Vue.h('span', props.value.id),
      Vue.h(proseA, { href: props.value.href, target: '_blank' }, () => 'link'),
    ]),
  }))
  return renderToString(app)
}

describe('page source selection and rendered links', () => {
  it.each(['/divine/texts', '/divine/texts/'])('selects the file identity at %s and resolves its link', async (path) => {
    const html = await renderPage(path, [
      { id: 'content/divine/texts/index.md', title: 'Index', href: 'wrong.md' },
      { id: 'content/divine/texts.md', title: 'File', href: 'texts/john-1-18.md?edition=1#verse' },
    ])
    expect(html).toContain('content/divine/texts.md')
    expect(html).not.toContain('content/divine/texts/index.md')
    expect(html).toContain('href="/divine/texts/john-1-18?edition=1#verse"')
    expect(html).toContain('target="_blank"')
  })

  it('resolves links relative to a selected nested index source', async () => {
    const html = await renderPage('/divine/texts/', [
      { id: 'content/divine/texts/index.md', title: 'Index', href: 'john-1-18.md' },
    ])
    expect(html).toContain('content/divine/texts/index.md')
    expect(html).toContain('href="/divine/texts/john-1-18"')
  })

  it('selects the root index and provides its source to links', async () => {
    const html = await renderPage('/', [{ id: 'content/index.md', title: 'Home', href: 'guide.md#top' }], true)
    expect(html).toContain('content/index.md')
    expect(html).toContain('href="/guide#top"')
  })

  it.each([
    ['https://example.com/file.md?x=1#top', 'https://example.com/file.md?x=1#top'],
    ['//example.com/file.md', '//example.com/file.md'],
    ['mailto:reader@example.com', 'mailto:reader@example.com'],
    ['?edition=1', '?edition=1'],
    ['#verse', '#verse'],
    ['../file.pdf', '../file.pdf'],
    ['/deployed/guide.md', '/deployed/guide'],
  ])('passes %s through the rendered link as %s', async (href, expected) => {
    const html = await renderPage('/', [{ id: 'content/index.md', title: 'Home', href }], true)
    expect(html).toContain(`href="${expected}"`)
  })
})
