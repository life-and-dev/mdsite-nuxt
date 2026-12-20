import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildContentData } from './generate-indices.js'

describe('configured draft routes', () => {
  const originalEnv = { ...process.env }
  let tempDir: string
  let contentDir: string
  let publicDir: string

  beforeEach(async (): Promise<void> => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdsite-drafts-'))
    contentDir = path.join(tempDir, 'content')
    publicDir = path.join(tempDir, 'public')
    await fs.mkdir(path.join(contentDir, 'collision.draft'), { recursive: true })
    await fs.mkdir(path.join(contentDir, 'section'), { recursive: true })
    await fs.writeFile(path.join(contentDir, 'secret.draft.md'), '# Named Secret\n\nNamed secret body')
    await fs.writeFile(path.join(contentDir, '.draft.md'), '# Bare Secret\n\nBare secret body')
    await fs.writeFile(path.join(contentDir, 'section', 'nested.draft.md'), '# Nested Secret\n\nNested secret body')
    await fs.writeFile(path.join(contentDir, 'collision.draft.md'), '# Collision Secret\n\nCollision secret body')
    await fs.writeFile(path.join(contentDir, 'collision.draft', 'index.md'), '# Published Landing\n\nPublished landing body')
    await fs.writeFile(path.join(contentDir, 'ordinary.md'), '# Ordinary Page\n\nOrdinary body')
    await fs.writeFile(path.join(contentDir, 'section.md'), '# Section\n')
    process.env = {
      ...originalEnv,
      CONTENT_DIR: contentDir,
      MDSITE_PUBLIC_DIR: publicDir,
      MDSITE_CONFIG_PATH: path.join(tempDir, 'mdsite.yml'),
    }
  })

  afterEach(async (): Promise<void> => {
    process.env = { ...originalEnv }
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  it('omits draft-only menu and footer entries without blocking published index routes', async (): Promise<void> => {
    await fs.writeFile(path.join(tempDir, 'mdsite.yml'), [
      'menu:',
      '  - secret.draft',
      '  - .draft',
      '  - Named alias: secret.draft',
      '  - Bare alias: .draft',
      '  - secret.draft:',
      '      - child',
      '  - section:',
      '      - nested.draft',
      '      - Nested alias: nested.draft',
      '      - missing-child',
      '  - collision.draft',
      '  - Landing alias: collision.draft',
      '  - collision.draft:',
      '      - missing-child',
      '  - ordinary',
      '  - missing',
      'features:',
      '  footer:',
      '    - secret.draft',
      '    - .draft',
      '    - Named footer alias: secret.draft',
      '    - Bare footer alias: .draft',
      '    - missing-footer',
      '    - Missing footer: absent',
      '    - External: https://example.com',
      '',
    ].join('\n'))

    await buildContentData()

    const navigation = JSON.parse(await fs.readFile(path.join(publicDir, '_navigation.json'), 'utf8'))
    const footer = JSON.parse(await fs.readFile(path.join(publicDir, '_footer.json'), 'utf8'))
    const search = JSON.parse(await fs.readFile(path.join(publicDir, '_search-index.json'), 'utf8'))
    const allMetadata = JSON.stringify({ navigation, footer, search })
    for (const secret of ['Named Secret', 'Bare Secret', 'Nested Secret', 'Collision Secret', 'secret body']) {
      expect(allMetadata).not.toContain(secret)
    }
    for (const draftPath of ['/secret.draft', '/.draft', '/section/nested.draft']) {
      expect(allMetadata).not.toContain(draftPath)
    }
    expect(navigation).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: '/collision.draft', title: 'Published Landing' }),
      expect.objectContaining({ path: '/collision.draft', title: 'Landing alias' }),
      expect.objectContaining({
        path: '/collision.draft',
        children: [expect.objectContaining({ path: '/collision.draft/missing-child' })],
      }),
      expect.objectContaining({ path: '/ordinary', title: 'Ordinary Page' }),
      expect.objectContaining({ path: '/missing', title: 'missing' }),
      expect.objectContaining({
        path: '/section',
        children: [expect.objectContaining({ path: '/section/missing-child', title: 'missing-child' })],
      }),
    ]))
    expect(footer).toEqual([
      expect.objectContaining({ path: '/missing-footer', title: 'missing-footer' }),
      expect.objectContaining({ path: '/absent', title: 'Missing footer' }),
      expect.objectContaining({ path: 'https://example.com', title: 'External', isExternal: true }),
    ])
    expect(search).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: '/collision.draft', title: 'Published Landing', excerpt: 'Published landing body' }),
      expect.objectContaining({ path: '/ordinary', title: 'Ordinary Page' }),
    ]))
  })

  it('omits draft-only menu parents and their children without footer exclusions', async (): Promise<void> => {
    await fs.writeFile(path.join(tempDir, 'mdsite.yml'), [
      'menu:',
      '  - secret.draft',
      '  - .draft',
      '  - Named alias: secret.draft',
      '  - Bare alias: .draft',
      '  - secret.draft:',
      '      - named-child',
      '      - Named child alias: named-target',
      '  - .draft:',
      '      - bare-child',
      '      - Bare child alias: bare-target',
      '  - ordinary',
      '',
    ].join('\n'))

    await buildContentData()

    const navigation = JSON.parse(await fs.readFile(path.join(publicDir, '_navigation.json'), 'utf8'))
    expect(navigation).toEqual([expect.objectContaining({ path: '/ordinary', title: 'Ordinary Page' })])
    const serializedNavigation = JSON.stringify(navigation)
    for (const omitted of [
      'secret.draft', '.draft', 'Named alias', 'Bare alias',
      'named-child', 'Named child alias', 'named-target',
      'bare-child', 'Bare child alias', 'bare-target',
    ]) {
      expect(serializedNavigation).not.toContain(omitted)
    }
  })

  it('resolves footer titles and aliases to a published index instead of its draft collision', async (): Promise<void> => {
    await fs.writeFile(path.join(tempDir, 'mdsite.yml'), [
      'menu: [ordinary]',
      'features:',
      '  footer:',
      '    - collision.draft',
      '    - Landing alias: collision.draft',
      '',
    ].join('\n'))

    await buildContentData()

    const footer = JSON.parse(await fs.readFile(path.join(publicDir, '_footer.json'), 'utf8'))
    expect(footer).toEqual([
      expect.objectContaining({ path: '/collision.draft', title: 'Published Landing' }),
      expect.objectContaining({ path: '/collision.draft', title: 'Landing alias' }),
    ])
    expect(JSON.stringify(footer)).not.toContain('Collision Secret')
  })
})
