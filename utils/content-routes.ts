export function sourceFileToRoute(sourceFile: string): string {
    const segments = sourceFile.replace(/\\/g, '/').replace(/^\/+/, '').split('/')
    const last = segments.pop() ?? ''
    const name = last.replace(/\.md$/, '')
    if (name !== 'index') segments.push(name)
    return `/${segments.filter(Boolean).join('/')}`
}

export function selectRouteSources(sourceFiles: string[]): Map<string, string> {
    const selected = new Map<string, string>()
    for (const file of [...sourceFiles].sort()) {
        const route = sourceFileToRoute(file)
        const current = selected.get(route)
        if (!current || (current.replace(/\\/g, '/').endsWith('/index.md') && !file.replace(/\\/g, '/').endsWith('/index.md'))) {
            selected.set(route, file)
        }
    }
    return selected
}

export function normalizeMarkdownHref(href: string, sourceFile?: string): string {
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#|\?)/i.test(href)) return href
    const match = href.match(/^([^?#]*)([?#][\s\S]*)?$/)
    if (!match || !match[1]?.endsWith('.md')) return href
    let target = match[1].replace(/^\/content\/[^/]+(?=\/)/, '')
    if (!target.startsWith('/') && !sourceFile) return href
    const segments = target.startsWith('/') ? [] : (sourceFile ?? '').replace(/\\/g, '/').split('/').slice(0, -1)
    for (const part of target.split('/')) {
        if (!part || part === '.') continue
        if (part === '..') segments.pop()
        else segments.push(part)
    }
    return sourceFileToRoute(segments.join('/')) + (match[2] ?? '')
}
