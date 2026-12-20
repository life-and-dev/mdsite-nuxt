import type { ContentCollectionItem } from '@nuxt/content'
import { selectRouteSources } from '~~/utils/content-routes'

export function normalizeContentRoute(path: string): string {
  return path.replace(/\/+$/, '') || '/'
}

function decodeRoute(path: string): string {
  return path.split('/').map((segment: string): string => {
    try {
      const decoded = decodeURIComponent(segment)
      return decoded.includes('/') ? segment : decoded
    } catch {
      return segment
    }
  }).join('/')
}

export async function lookupCanonicalContent(path: string): Promise<{ route: string, page: ContentCollectionItem | null }> {
  const route = normalizeContentRoute(path)
  if (/(?:^|\/)index$/.test(route)) return { route, page: null }
  const decodedRoute = decodeRoute(route)
  let pages = await queryCollection('content').path(route).all()
  if (!pages.length && decodedRoute !== route) {
    pages = await queryCollection('content').path(decodedRoute).all()
  }
  const sources = pages.map(item => item.id.replace(/^content\//, ''))
  const selected = selectRouteSources(sources).get(decodedRoute)
  return { route, page: pages.find(item => item.id.replace(/^content\//, '') === selected) ?? null }
}
