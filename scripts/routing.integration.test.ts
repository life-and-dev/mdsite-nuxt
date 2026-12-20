import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const rendererDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const enabled = process.env.MDSITE_ROUTING_INTEGRATION === '1'

async function writeFixture(contentDir: string): Promise<void> {
  const files: Record<string, string> = {
    'index.md': '# Home\n\n[Texts](/divine/texts/)\n\n[Library](/library/)\n\n[Index-only](/divine/index-only/)\n',
    'divine/texts.md': [
      '# Explicit Texts',
      '',
      '[John](texts/john-1-18.md?edition=1#verse)',
      '[Sibling](other.md)',
      '[Parent](../guide.md)',
      '[Index landing](../library/index.md)',
      '',
    ].join('\n'),
    'divine/texts/index.md': '# Shadowed Texts\n\nMust not win.',
    'divine/texts/john-1-18.md': '# John Destination\n\n## Verse\n\nJohn content.',
    'divine/index-only/index.md': '# Index-only Landing\n\nCanonical index-only content.',
    'divine/other.md': '# Sibling Destination\n',
    'guide.md': '# Parent Destination\n',
    'library/index.md': '# Library Landing\n\n[Child](child.md)\n',
    'library/child.md': '# Library Child\n',
  }
  for (const [name, content] of Object.entries(files)) {
    const destination = path.join(contentDir, name)
    await fs.mkdir(path.dirname(destination), { recursive: true })
    await fs.writeFile(destination, content)
  }
}

async function waitForServer(url: string, child: ChildProcess, output: () => string): Promise<void> {
  const deadline = Date.now() + 180_000
  let lastResponse = 'No HTTP response'
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Live server exited; ${lastResponse}\n${output()}`)
    try {
      const response = await fetch(url)
      if (response.ok) return
      lastResponse = `${response.status} ${response.statusText} ${response.url}: ${(await response.text()).slice(0, 2000)}`
    } catch (error) {
      lastResponse = String(error)
    }
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  throw new Error(`Live server did not start; ${lastResponse}\n${output()}`)
}

function capturePageErrors(page: Page, errors: string[]): void {
  page.on('response', response => {
    if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${response.url()}`)
  })
  page.on('pageerror', error => errors.push(`Page error: ${error.stack ?? error.message}`))
  page.on('requestfailed', request => errors.push(`Request failed: ${request.url()}: ${request.failure()?.errorText}`))
}

async function stopLive(child: ChildProcess | undefined): Promise<void> {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
  const pid = child.pid
  await new Promise<void>((resolve, reject) => {
    let escalation: NodeJS.Timeout | undefined
    const deadline = setTimeout(() => finish(new Error(`Live process ${pid} did not exit after termination`)), 10_000)
    function finish(error?: unknown): void {
      clearTimeout(deadline)
      clearTimeout(escalation)
      child.removeListener('exit', onExit)
      if (error) reject(error)
      else resolve()
    }
    function onExit(): void {
      finish()
    }
    function signalGroup(signal: NodeJS.Signals): void {
      if (child.exitCode !== null || child.signalCode !== null) {
        finish()
        return
      }
      try {
        process.kill(-pid, signal)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') finish()
        else finish(error)
      }
    }
    child.once('exit', onExit)
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/pid', String(pid), '/t', '/f'])
      killer.on('error', finish)
    } else {
      escalation = setTimeout(() => signalGroup('SIGKILL'), 5_000)
      signalGroup('SIGTERM')
    }
  })
}

async function checkLinks(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}/divine/texts/`)
  await expect.poll(() => page.locator('.content-body').innerText()).toContain('Explicit Texts')
  expect(await page.locator('.content-body').innerText()).not.toContain('Shadowed Texts')

  for (const [label, destination, content] of [
    ['John', '/divine/texts/john-1-18?edition=1#verse', 'John Destination'],
    ['Sibling', '/divine/other', 'Sibling Destination'],
    ['Parent', '/guide', 'Parent Destination'],
    ['Index landing', '/library', 'Library Landing'],
  ]) {
    await page.goto(`${baseUrl}/divine/texts/`)
    await page.getByRole('link', { name: label, exact: true }).click()
    await expect.poll(() => new URL(page.url()).pathname.replace(/\/$/, '') + new URL(page.url()).search + new URL(page.url()).hash).toBe(destination)
    await expect.poll(() => page.locator('.content-body').innerText()).toContain(content)
  }

  await page.goto(`${baseUrl}/library/`)
  await expect.poll(() => page.locator('.content-body').innerText()).toContain('Library Landing')
  await page.getByRole('link', { name: 'Child', exact: true }).click()
  await expect.poll(() => new URL(page.url()).pathname.replace(/\/$/, '')).toBe('/library/child')
  await expect.poll(() => page.locator('.content-body').innerText()).toContain('Library Child')
}

describe.skipIf(!enabled)('real live and generated routing', () => {
  let tempDir = ''
  let workspace = ''
  let browser: Browser
  let live: ChildProcess | undefined
  let staticServer: Server | undefined
  let liveOutput = ''
  let env: NodeJS.ProcessEnv

  beforeAll(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdsite-routing-'))
    workspace = path.join(tempDir, 'renderer')
    await fs.cp(rendererDir, workspace, {
      recursive: true,
      filter: source => {
        const relative = path.relative(rendererDir, source)
        return !relative || (!relative.split(path.sep).some(part => part.startsWith('.')) && relative.split(path.sep)[0] !== 'node_modules')
      },
    })
    // Nuxt's generated #internal aliases must resolve inside this workspace, not through realpaths in the source tree.
    await fs.cp(path.join(rendererDir, 'node_modules'), path.join(workspace, 'node_modules'), {
      recursive: true,
      verbatimSymlinks: true,
    })
    const contentDir = path.join(tempDir, 'content')
    await writeFixture(contentDir)
    const configPath = path.join(tempDir, 'mdsite.yml')
    await fs.writeFile(configPath, 'site:\n  name: Routing Integration\n')
    env = {
      ...process.env,
      CONTENT_DIR: contentDir,
      NUXT_CONTENT_PATH: contentDir,
      MDSITE_CONFIG_PATH: configPath,
      MDSITE_PUBLIC_DIR: path.join(workspace, 'public'),
      MDSITE_NITRO_OUTPUT_DIR: path.join(tempDir, 'output'),
      NUXT_HOST: '127.0.0.1',
      NUXT_PORT: '0',
    }
    browser = await chromium.launch({
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    })
  }, 300_000)

  afterAll(async () => {
    await browser?.close()
    await stopLive(live)
    if (staticServer) await new Promise<void>((resolve, reject) => staticServer!.close(error => error ? reject(error) : resolve()))
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true })
  }, 30_000)

  it('renders source-relative links and collision priority in live mode', async () => {
    const errors: string[] = []
    try {
    const portServer = createServer()
    await new Promise<void>(resolve => portServer.listen(0, '127.0.0.1', resolve))
    const address = portServer.address()
    if (!address || typeof address === 'string') throw new Error('No available port')
    const port = address.port
    await new Promise<void>((resolve, reject) => portServer.close(error => error ? reject(error) : resolve()))
    live = spawn('npm', ['run', 'dev'], {
      cwd: workspace,
      env: { ...env, NUXT_PORT: String(port), PORT: String(port) },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    live.stdout?.on('data', data => { liveOutput += String(data) })
    live.stderr?.on('data', data => { liveOutput += String(data) })
    const baseUrl = `http://127.0.0.1:${port}`
    await waitForServer(baseUrl, live, () => liveOutput)
    const page = await browser.newPage()
    capturePageErrors(page, errors)
    try {
      await checkLinks(page, baseUrl)
      await page.goto(`${baseUrl}/divine/index-only/`)
      await expect.poll(() => page.locator('.content-body').innerText()).toContain('Index-only Landing')
      expect(new URL(page.url()).pathname.replace(/\/$/, '')).toBe('/divine/index-only')
      await page.goto(`${baseUrl}/divine/index-only/index`)
      await expect.poll(async () => {
        const text = await page.locator('body').innerText()
        return text.includes('Index-only Landing') || /404|page not found/i.test(text)
      }).toBe(true)
      if ((await page.locator('body').innerText()).includes('Index-only Landing')) {
        expect(new URL(page.url()).pathname.replace(/\/$/, '')).toBe('/divine/index-only')
      }
    } finally {
      await page.close()
    }
    } catch (error) {
      throw new Error(`Live routing failed: ${error instanceof Error ? error.stack : String(error)}\nHTTP/browser errors:\n${errors.join('\n')}\nLive log:\n${liveOutput}`, { cause: error })
    }
  }, 240_000)

  it('renders generated pages with canonical index routes and collision warnings', async () => {
    const errors: string[] = []
    let output = ''
    try {
    await stopLive(live)
    output = await new Promise<string>((resolve, reject) => {
      const child = spawn('npm', ['run', 'generate'], { cwd: workspace, env })
      let log = ''
      child.stdout.on('data', data => { log += String(data) })
      child.stderr.on('data', data => { log += String(data) })
      child.on('error', error => reject(new Error(`Generate could not start: ${error.message}\n${log}`, { cause: error })))
      child.on('close', code => code === 0 ? resolve(log) : reject(new Error(`Generate failed (${code}): ${log}`)))
    })
    expect(output).toMatch(/(?:warn|⚠)[^\n]*collision[^\n]*\/divine\/texts[^\n]*divine\/texts\.md[^\n]*divine\/texts\/index\.md/i)
    const publicDir = path.join(tempDir, 'output', 'public')
    const html = await fs.readFile(path.join(publicDir, 'divine/texts/index.html'), 'utf8')
    expect(html).toContain('Explicit Texts')
    expect(html).not.toContain('Shadowed Texts')
    expect(await fs.readFile(path.join(publicDir, 'library/index.html'), 'utf8')).toContain('Library Landing')
    await expect(fs.access(path.join(publicDir, 'library/index/index.html'))).rejects.toThrow()
    expect(await fs.readFile(path.join(publicDir, 'divine/index-only/index.html'), 'utf8')).toContain('Index-only Landing')
    await expect(fs.access(path.join(publicDir, 'divine/index-only/index/index.html'))).rejects.toThrow()
    staticServer = createServer(async (request, response) => {
      const url = new URL(request.url ?? '/', 'http://localhost')
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '')
      const file = path.resolve(publicDir, relative)
      if (!file.startsWith(`${publicDir}${path.sep}`) && file !== publicDir) {
        response.writeHead(403).end()
        return
      }
      try {
        const stat = await fs.stat(file)
        const target = stat.isDirectory() ? path.join(file, 'index.html') : file
        const data = await fs.readFile(target)
        const extension = path.extname(target)
        const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' }
        response.writeHead(200, { 'Content-Type': types[extension] ?? 'application/octet-stream' }).end(data)
      } catch {
        response.writeHead(404).end()
      }
    })
    await new Promise<void>(resolve => staticServer!.listen(0, '127.0.0.1', resolve))
    const address = staticServer.address()
    if (!address || typeof address === 'string') throw new Error('No static server address')
    const page = await browser.newPage()
    capturePageErrors(page, errors)
    try {
      const baseUrl = `http://127.0.0.1:${address.port}`
      await checkLinks(page, baseUrl)
      await page.goto(`${baseUrl}/divine/index-only/`)
      await expect.poll(() => page.locator('.content-body').innerText()).toContain('Index-only Landing')
      expect(new URL(page.url()).pathname.replace(/\/$/, '')).toBe('/divine/index-only')
      expect((await fetch(`${baseUrl}/divine/index-only/index`)).status).toBe(404)
    } finally {
      await page.close()
    }
    } catch (error) {
      throw new Error(`Static routing failed: ${error instanceof Error ? error.stack : String(error)}\nHTTP/browser errors:\n${errors.join('\n')}\nBuild log:\n${output}`, { cause: error })
    }
  }, 600_000)
})
