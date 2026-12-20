import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { describe, expect, it } from 'vitest'

const rendererDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const enabled = process.env.MDSITE_ROUTING_INTEGRATION === '1'

async function stopServer(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Live server did not exit')), 10_000)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
    try {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'])
      else process.kill(-child.pid!, 'SIGTERM')
    } catch (error) {
      clearTimeout(timer)
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') resolve()
      else reject(error)
    }
  })
}

describe.skipIf(!enabled)('deployed base routing', () => {
  it('renders and follows a source-relative NuxtLink under the base path', async () => {
    const tempDir = await fs.mkdtemp('/tmp/opencode/mdsite-base-routing-')
    let child: ChildProcess | undefined
    let output = ''
    try {
      const workspace = path.join(tempDir, 'renderer')
      await fs.cp(rendererDir, workspace, {
        recursive: true,
        filter: source => {
          const relative = path.relative(rendererDir, source)
          return !relative || (!relative.split(path.sep).some(part => part.startsWith('.')) && relative.split(path.sep)[0] !== 'node_modules')
        },
      })
      await fs.symlink(path.join(rendererDir, 'node_modules'), path.join(workspace, 'node_modules'), 'dir')
      const contentDir = path.join(tempDir, 'content')
      await fs.mkdir(path.join(contentDir, 'divine', 'texts'), { recursive: true })
      await fs.writeFile(path.join(contentDir, 'index.md'), '# Home\n')
      await fs.writeFile(path.join(contentDir, 'divine', 'texts.md'), '# Texts\n\n[John](texts/john-1-18.md?edition=1#verse)\n')
      await fs.writeFile(path.join(contentDir, 'divine', 'texts', 'john-1-18.md'), '# John Destination\n\n## Verse\n')
      const configPath = path.join(tempDir, 'mdsite.yml')
      await fs.writeFile(configPath, 'site:\n  name: Base Routing\n')

      const portServer = createServer()
      await new Promise<void>(resolve => portServer.listen(0, '127.0.0.1', resolve))
      const address = portServer.address()
      if (!address || typeof address === 'string') throw new Error('No available port')
      const port = address.port
      await new Promise<void>((resolve, reject) => portServer.close(error => error ? reject(error) : resolve()))
      child = spawn('npm', ['run', 'dev'], {
        cwd: workspace,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          CONTENT_DIR: contentDir,
          NUXT_CONTENT_PATH: contentDir,
          MDSITE_CONFIG_PATH: configPath,
          MDSITE_PUBLIC_DIR: path.join(workspace, 'public'),
          MDSITE_NITRO_OUTPUT_DIR: path.join(tempDir, 'output'),
          NUXT_APP_BASE_URL: '/deployed/',
          NUXT_HOST: '127.0.0.1',
          NUXT_PORT: String(port),
          PORT: String(port),
        },
      })
      child.stdout?.on('data', data => { output += String(data) })
      child.stderr?.on('data', data => { output += String(data) })
      const baseUrl = `http://127.0.0.1:${port}`
      const deadline = Date.now() + 180_000
      let ready = false
      while (Date.now() < deadline) {
        if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Live server exited: ${output}`)
        try {
          ready = (await fetch(`${baseUrl}/deployed/`)).ok
          if (ready) break
        } catch {
          // Startup may take several seconds.
        }
        await new Promise(resolve => setTimeout(resolve, 500))
      }
      if (!ready) throw new Error(`Live server did not start: ${output}`)

      const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
      try {
        const page = await browser.newPage()
        const consoleMessages: string[] = []
        const pageErrors: string[] = []
        const documentResponses: Array<{ url: string, status: number, body: Promise<string> }> = []
        page.on('console', message => {
          const location = message.location()
          consoleMessages.push(`[${message.type()}] ${message.text()} (${location.url}:${location.lineNumber + 1}:${location.columnNumber + 1})`)
        })
        page.on('pageerror', error => { pageErrors.push(error.stack || error.message) })
        page.on('response', response => {
          if (response.request().resourceType() === 'document') {
            documentResponses.push({
              url: response.url(),
              status: response.status(),
              body: response.text().catch(error => `Unable to read response body: ${String(error)}`),
            })
          }
        })
        let phase = 'navigation'
        try {
          await page.goto(`${baseUrl}/deployed/divine/texts/`)
          phase = 'John link selector and href'
          const link = page.getByRole('link', { name: 'John', exact: true })
          await expect.poll(() => link.getAttribute('href')).toBe('/deployed/divine/texts/john-1-18?edition=1#verse')
          phase = 'John link click'
          await link.click()
          phase = 'destination URL'
          await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).search + new URL(page.url()).hash)
            .toBe('/deployed/divine/texts/john-1-18?edition=1#verse')
          phase = 'destination content selector'
          await expect.poll(() => page.locator('.content-body').innerText()).toContain('John Destination')
        } catch (error) {
          const responses = await Promise.all(documentResponses.map(async response =>
            `${response.status} ${response.url}\n${(await response.body).slice(0, 30_000)}`,
          ))
          throw new Error(
            `Deployed base routing failed during ${phase}; current URL: ${page.url()}\n` +
            `Document HTTP responses and SSR bodies:\n${responses.join('\n') || '(none)'}\n` +
            `Browser console:\n${consoleMessages.join('\n') || '(none)'}\n` +
            `Browser page errors:\n${pageErrors.join('\n') || '(none)'}\n` +
            `Server output:\n${output}`,
            { cause: error },
          )
        }
      } finally {
        await browser.close()
      }
    } finally {
      try {
        if (child) await stopServer(child)
      } finally {
        await fs.rm(tempDir, { recursive: true, force: true })
      }
    }
  }, 240_000)
})
