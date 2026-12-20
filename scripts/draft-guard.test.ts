import { createApp, defineEventHandler, toWebHandler } from 'h3'
import { describe, expect, it } from 'vitest'
import draftGuard from '../server/middleware/draft-guard'

const app = createApp()
app.use(draftGuard)
app.use(defineEventHandler(() => 'passed through'))
const handle = toWebHandler(app)

describe('draft guard middleware', () => {
  it.each([
    '/foo.draft.md',
    '/.draft.md',
    '/nested/foo.draft.md',
    '/nested%2Ffoo%2Edraft%2Emd',
    '/%E2%98%83.draft.md',
    '/%zz/foo%2Edraft.md',
    '/foo.draft.md?download=1',
    '/foo.draft.md/?download=1',
  ])('forbids %s', async (path) => {
    const response = await handle(new Request(`http://localhost${path}`))

    expect(response.status).toBe(403)
    expect(await response.text()).toBe('')
  })

  it.each([
    '/foo.md',
    '/draft.md',
    '/foo.draft.md.html',
    '/foo.DRAFT.md',
    '/foo.draft.MD',
    '/foo.draft.md/child',
    '/foo.md?file=foo.draft.md',
    '/%zz/ordinary.md',
  ])('passes through %s', async (path) => {
    const response = await handle(new Request(`http://localhost${path}`))

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('passed through')
  })
})
