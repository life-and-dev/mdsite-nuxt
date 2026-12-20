#!/usr/bin/env node

import chokidar, { type FSWatcher } from 'chokidar'
import fs from 'fs-extra'
import path from 'path'
import { fileURLToPath } from 'url'
import { createContentIgnore, matches } from '../utils/content-ignore.js'
import { loadMdsiteConfigSync } from '../utils/mdsite-config.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg']
const STATIC_FILES = [
    'favicon.ico',
    'favicon.svg',
    'apple-touch-icon.png',
    'icon-192.png',
    'icon-512.png',
    'site.webmanifest',
    'robots.txt'
]

// Debounce timers for JSON regeneration (5 second delay)
let navigationDebounceTimer: NodeJS.Timeout | null = null
let searchDebounceTimer: NodeJS.Timeout | null = null
let footerDebounceTimer: NodeJS.Timeout | null = null

/**
 * Get content domain from environment variable (read at runtime, not import time)
 */
function getContentDomain(): string {
    return process.env.CONTENT || 'cms'
}

/**
 * Get source directory for content domain
 */
function getSourceDir(): string {
    if (process.env.CONTENT_DIR) {
        return process.env.CONTENT_DIR
    }
    return path.resolve(__dirname, '..', '../../md-content', getContentDomain())
}

/**
 * Resolve the path to mdsite.yml. Prefers the MDSITE_CONFIG_PATH env var
 * (set by the CLI) and otherwise checks <sourceDir>/../mdsite.yml then
 * <sourceDir>/mdsite.yml so the watcher targets the same file the menu
 * loader reads from.
 */
function getMdsiteConfigPath(): string {
    if (process.env.MDSITE_CONFIG_PATH) {
        return process.env.MDSITE_CONFIG_PATH
    }
    const sourceDir = getSourceDir()
    const parentCandidate = path.join(sourceDir, '..', 'mdsite.yml')
    if (fs.existsSync(parentCandidate)) {
        return parentCandidate
    }
    return path.join(sourceDir, 'mdsite.yml')
}

function getConfiguredContentIgnore(): ReturnType<typeof createContentIgnore> {
    const sourceDir = getSourceDir()
    const { config } = loadMdsiteConfigSync({
        configPath: getMdsiteConfigPath(),
        contentPath: sourceDir
    })
    return createContentIgnore(config.paths.ignore)
}

function isConfiguredIgnored(
    contentIgnore: ReturnType<typeof createContentIgnore>,
    filePath: string,
    directory: boolean = false
): boolean {
    const relativePath = path.relative(getSourceDir(), filePath).replaceAll(path.sep, '/')
    return matches(contentIgnore, directory ? `${relativePath}/` : relativePath)
}

/**
 * Get target public directory
 */
function getTargetDir(): string {
    return path.resolve(__dirname, '..', 'public')
}

/**
 * Regenerate navigation JSON with debouncing (5 second delay)
 */
function regenerateNavigation(): void {
    if (navigationDebounceTimer) {
        clearTimeout(navigationDebounceTimer)
    }

    navigationDebounceTimer = setTimeout(async () => {
        console.log('🔄 Regenerating navigation tree...')
        try {
            const { generateNavigationJson } = await import('./generate-indices.js')
            await generateNavigationJson()
        } catch (error) {
            console.error('❌ Failed to regenerate navigation:', error)
        }
        navigationDebounceTimer = null
    }, 5000)
}

/**
 * Regenerate search index JSON with debouncing (5 second delay)
 */
function regenerateSearchIndex(): void {
    if (searchDebounceTimer) {
        clearTimeout(searchDebounceTimer)
    }

    searchDebounceTimer = setTimeout(async () => {
        console.log('🔄 Regenerating search index...')
        try {
            const { generateSearchIndexJson } = await import('./generate-indices.js')
            await generateSearchIndexJson()
        } catch (error) {
            console.error('❌ Failed to regenerate search index:', error)
        }
        searchDebounceTimer = null
    }, 5000)
}

/**
 * Regenerate footer links JSON with debouncing (5 second delay)
 */
function regenerateFooter(): void {
    if (footerDebounceTimer) {
        clearTimeout(footerDebounceTimer)
    }

    footerDebounceTimer = setTimeout(async () => {
        console.log('🔄 Regenerating footer links...')
        try {
            const { generateFooterJson } = await import('./generate-indices.js')
            await generateFooterJson()
        } catch (error) {
            console.error('❌ Failed to regenerate footer links:', error)
        }
        footerDebounceTimer = null
    }, 5000)
}

/**
 * Generate navigation and search JSON files (one-time on startup)
 */
export async function generateJsonFiles(): Promise<void> {
    console.log('🔨 Generating JSON files...')

    try {
        const { generateNavigationJson } = await import('./generate-indices.js')
        await generateNavigationJson()
    } catch (error) {
        console.error('❌ Failed to generate navigation:', error)
    }

    try {
        const { generateSearchIndexJson } = await import('./generate-indices.js')
        await generateSearchIndexJson()
    } catch (error) {
        console.error('❌ Failed to generate search index:', error)
    }

    try {
        const { generateFooterJson } = await import('./generate-indices.js')
        await generateFooterJson()
    } catch (error) {
        console.error('❌ Failed to generate footer links:', error)
    }
}

/**
 * Copy all images from content to public directory (one-time)
 */
export async function copyAllImages(): Promise<void> {
    const sourceDir = getSourceDir()
    const targetDir = getTargetDir()
    const contentIgnore = getConfiguredContentIgnore()

    console.log(`📦 Copying images from: ${sourceDir}`)
    console.log(`📦 Target directory: ${targetDir}`)

    let copiedCount = 0

    for (const ext of IMAGE_EXTS) {
        const files = await getAllFiles(sourceDir, ext, sourceDir, contentIgnore)

        for (const sourcePath of files) {
            await copyImage(sourcePath, false)
            copiedCount++
        }
    }

    console.log(`✓ Copied ${copiedCount} file(s)\n`)
}

/**
 * Clean public directory except static files
 */
export async function cleanPublicDirectory(): Promise<void> {
    const targetDir = getTargetDir()

    console.log(`🧹 Cleaning public directory...`)

    if (!await fs.pathExists(targetDir)) {
        return
    }

    const items = await fs.readdir(targetDir)

    for (const item of items) {
        if (!STATIC_FILES.includes(item)) {
            const itemPath = path.join(targetDir, item)
            await fs.remove(itemPath)
            console.log(`  ✗ Removed: ${item}`)
        }
    }

    console.log(`✓ Public directory cleaned\n`)
}

/**
 * Watch images and markdown files in content directory
 */
export async function startWatcher(): Promise<FSWatcher> {
    const sourceDir = getSourceDir()
    const targetDir = getTargetDir()

    // Clean public directory first (handles domain switching)
    await cleanPublicDirectory()

    // Copy all existing files BEFORE starting watcher (ensures files are ready)
    await copyAllImages()

    // Generate navigation and search JSON files
    await generateJsonFiles()

    console.log(`👀 Watching images and markdown in: ${sourceDir}`)
    console.log(`👀 Target directory: ${targetDir}\n`)

    const mdsiteConfigPath = getMdsiteConfigPath()
    const contentIgnore = getConfiguredContentIgnore()
    const { config } = loadMdsiteConfigSync({ configPath: mdsiteConfigPath, contentPath: sourceDir })
    const generatedDirs = [config.paths.build, config.paths.output]
        .map(dir => path.resolve(path.dirname(mdsiteConfigPath), dir))
        .concat(path.resolve(targetDir))
        .filter(dir => {
            const relative = path.relative(path.resolve(sourceDir), dir)
            return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
        })

    // Skip draft Markdown and build/dependency directories separately from
    // `paths.ignore`. The matcher inspects every path segment so a hidden dir or
    // `node_modules`/`dist` nested anywhere under the content dir is
    // ignored, regardless of depth. The mdsite.yml config file is
    // exempt so the watcher always picks up menu edits even if the
    // config lives inside a hidden directory.
    const ignored = (filePath: string, stats?: { isDirectory?: () => boolean }) => {
        if (mdsiteConfigPath && path.resolve(filePath) === path.resolve(mdsiteConfigPath)) {
            return false
        }
        if (generatedDirs.some(dir => {
            const relative = path.relative(dir, path.resolve(filePath))
            return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
        })) {
            return true
        }
        if (stats?.isDirectory && stats.isDirectory()) {
            return isExcludedSourceDir(path.basename(filePath))
                || isConfiguredIgnored(contentIgnore, filePath, true)
        }
        const segments = filePath.split(path.sep)
        return isDraftMarkdownPath(filePath)
            || segments.some((segment) => isExcludedSourceDir(segment))
            || isConfiguredIgnored(contentIgnore, filePath)
    }

    const watcher = chokidar.watch([sourceDir, mdsiteConfigPath], {
        persistent: true,
        ignoreInitial: true, // Files already copied above
        ignored,
        awaitWriteFinish: {
            stabilityThreshold: 500,
            pollInterval: 100
        }
    })

    watcher
        .on('add', (filePath) => {
            if (mdsiteConfigPath && path.resolve(filePath) === path.resolve(mdsiteConfigPath)) {
                console.log('📑 mdsite.yml changed, regenerating content metadata...')
                regenerateNavigation()
                regenerateSearchIndex()
                regenerateFooter()
                return
            }
            if (isDraftMarkdownPath(filePath)) {
                return
            }
            const fileName = path.basename(filePath)
            if (fileName.endsWith('.md')) {
                // Markdown file added - regenerate both navigation and search
                console.log(`📝 Markdown added: ${fileName}`)
                regenerateNavigation()
                regenerateSearchIndex()
                regenerateFooter()
            } else if (IMAGE_EXTS.includes(path.extname(fileName).slice(1))) {
                copyImage(filePath, true, 'added')
            }
        })
        .on('change', (filePath) => {
            if (mdsiteConfigPath && path.resolve(filePath) === path.resolve(mdsiteConfigPath)) {
                console.log('📑 mdsite.yml changed, regenerating content metadata...')
                regenerateNavigation()
                regenerateSearchIndex()
                regenerateFooter()
                return
            }
            if (isDraftMarkdownPath(filePath)) {
                return
            }
            const fileName = path.basename(filePath)
            if (fileName.endsWith('.md')) {
                // Markdown file changed - regenerate both navigation and search
                console.log(`📝 Markdown updated: ${fileName}`)
                regenerateNavigation()
                regenerateSearchIndex()
                regenerateFooter()
            } else if (IMAGE_EXTS.includes(path.extname(fileName).slice(1))) {
                copyImage(filePath, true, 'updated')
            }
        })
        .on('unlink', (filePath) => {
            if (mdsiteConfigPath && path.resolve(filePath) === path.resolve(mdsiteConfigPath)) {
                console.log(`📑 mdsite.yml removed: ${path.basename(filePath)}`)
                return
            }
            if (isDraftMarkdownPath(filePath)) {
                return
            }
            const fileName = path.basename(filePath)
            if (fileName.endsWith('.md')) {
                // Markdown file deleted - regenerate both navigation and search
                console.log(`📝 Markdown deleted: ${fileName}`)
                regenerateNavigation()
                regenerateSearchIndex()
                regenerateFooter()
            } else if (IMAGE_EXTS.includes(path.extname(fileName).slice(1))) {
                deleteImage(filePath)
            }
        })
        .on('error', (error) => console.error(`❌ Watcher error: ${error}`))

    return watcher
}

/**
 * One-time sync for production builds
 */
export async function syncContent(): Promise<void> {
    await cleanPublicDirectory()
    await copyAllImages()
    await generateJsonFiles()
}

/**
 * Transform content path to public path (strips domain prefix)
 * Example: /content/kingdom/church/image.jpg → /public/church/image.jpg
 */
function getPublicPath(sourcePath: string): { relativePath: string, targetPath: string } {
    const sourceDir = getSourceDir()
    const targetDir = getTargetDir()
    // With generic sourceDir, we just calculate relative path
    const relativeFromSource = path.relative(sourceDir, sourcePath)
    const targetPath = path.join(targetDir, relativeFromSource)

    return { relativePath: relativeFromSource, targetPath }
}

/**
 * Copy a single image from content to public
 */
async function copyImage(sourcePath: string, log: boolean = true, action: string = 'copied'): Promise<void> {
    try {
        if (await isDraftOnlyImage(sourcePath)) {
            if (log) {
                const fileName = path.basename(sourcePath)
                console.log(`⊗ Skipped draft image: ${fileName}`)
            }
            return
        }

        const { relativePath, targetPath } = getPublicPath(sourcePath)

        await fs.ensureDir(path.dirname(targetPath))
        await fs.copy(sourcePath, targetPath)

        if (log) {
            console.log(`✓ Image ${action}: ${relativePath}`)
        }
    } catch (error) {
        console.error(`❌ Failed to copy ${sourcePath}:`, error)
    }
}

/**
 * Delete image from public directory
 */
async function deleteImage(sourcePath: string): Promise<void> {
    try {
        if (await isDraftOnlyImage(sourcePath)) {
            const fileName = path.basename(sourcePath)
            console.log(`⊗ Draft image removed from content: ${fileName}`)
            return
        }

        const { relativePath, targetPath } = getPublicPath(sourcePath)

        if (await fs.pathExists(targetPath)) {
            await fs.remove(targetPath)
            console.log(`✗ Image deleted: ${relativePath}`)
        }
    } catch (error) {
        console.error(`❌ Failed to delete ${sourcePath}:`, error)
    }
}

/**
 * Check if an image belongs to a draft-only page (no published .md exists)
 */
async function isDraftOnlyImage(imagePath: string): Promise<boolean> {
    const ext = path.extname(imagePath)
    const fileName = path.basename(imagePath, ext)

    // Extract page prefix from image name (e.g., "something.pic.jpg" → "something")
    const parts = fileName.split('.')
    if (parts.length < 2) {
        // Single-part filename (no prefix) - assume it's a shared image, copy it
        return false
    }

    const pagePrefix = parts[0]
    const imageDir = path.dirname(imagePath)

    // Check if corresponding published .md file exists
    const publishedMdPath = path.join(imageDir, `${pagePrefix}.md`)
    const hasPublishedVersion = await fs.pathExists(publishedMdPath)

    // Check if only draft version exists
    const draftMdPath = path.join(imageDir, `${pagePrefix}.draft.md`)
    const hasDraftVersion = await fs.pathExists(draftMdPath)

    // Skip copying if only draft exists (no published version)
    return !hasPublishedVersion && hasDraftVersion
}

/**
 * Directory names that are never user-authored content. The recursive image
 * walker and the dev-mode file watcher both skip these so a content
 * directory that happens to be the project root (i.e. `mdsite.yml` lives
 * at the repo root and `paths.input` is unset) does not crawl into the
 * renderer working dir (`.mdsite/`), its `node_modules`, or other
 * build/dependency artifacts.
 *
 * The rule is broad on purpose: any directory whose name starts with `.`
 * (hidden dirs like `.git`, `.mdsite`, `.nuxt`, `.vscode`, `.idea`,
 * `.history`, `.data`, `.output`, …) plus the two non-hidden directories
 * that are always tooling artifacts (`node_modules`, `dist`).
 *
 * Keep this in sync with the same predicate in
 * `scripts/generate-indices.ts` and the Nuxt Content collection `exclude`
 * list in `content.config.ts`.
 */
function isExcludedSourceDir(name: string): boolean {
    return name.startsWith('.') || name === 'node_modules' || name === 'dist'
}

function isDraftMarkdownPath(filePath: string): boolean {
    return path.basename(filePath).endsWith('.draft.md')
}

/**
 * Get all files with specific extension recursively, skipping
 * build/dependency directories (see `isExcludedSourceDir`).
 */
async function getAllFiles(
    dir: string,
    ext: string,
    sourceDir: string,
    contentIgnore: ReturnType<typeof createContentIgnore>
): Promise<string[]> {
    const files: string[] = []

    if (!await fs.pathExists(dir)) {
        return files
    }

    const items = await fs.readdir(dir)

    for (const item of items) {
        const itemPath = path.join(dir, item)
        const stat = await fs.stat(itemPath)

        if (stat.isDirectory()) {
            const relativeDir = path.relative(sourceDir, itemPath).replaceAll(path.sep, '/')
            if (isExcludedSourceDir(item) || matches(contentIgnore, `${relativeDir}/`)) {
                continue
            }
            const subFiles = await getAllFiles(itemPath, ext, sourceDir, contentIgnore)
            files.push(...subFiles)
        } else if (
            item.toLowerCase().endsWith(`.${ext}`)
            && !matches(contentIgnore, path.relative(sourceDir, itemPath).replaceAll(path.sep, '/'))
        ) {
            files.push(itemPath)
        }
    }

    return files
}

// CLI Entry Point
if (process.argv[1] === __filename) {
    const args = process.argv.slice(2)

    ; (async () => {
        if (args.includes('--copy')) {
            await copyAllImages()
        } else if (args.includes('--sync')) {
            await syncContent()
        } else if (args.includes('--watch')) {
            await startWatcher()
        }
    })().catch((error) => {
        console.error(error)
        process.exit(1)
    })
}
