import type { ComputedRef } from 'vue'

export function buildEditUrl(prefix: string, sourceFile?: string): string | undefined {
    if (!prefix?.trim() || !sourceFile) return undefined

    const encodedPath = sourceFile.split('/').map((segment: string): string => encodeURIComponent(segment)).join('/')
    return `${prefix.trim().replace(/\/+$/, '')}/${encodedPath}`
}

export function useSourceEdit(): { getEditUrl: () => string | undefined } {
    const siteConfig = useSiteConfig()
    const sourceFile = inject<ComputedRef<string | undefined>>('canonical-content-source-file')

    function getEditUrl(): string | undefined {
        return buildEditUrl(siteConfig.features.sourceEdit, sourceFile?.value)
    }

    return { getEditUrl }
}
