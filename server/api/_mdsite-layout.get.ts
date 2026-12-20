import { loadMdsiteConfigSync } from '../../utils/mdsite-config'

export default defineEventHandler((event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  try {
    return loadMdsiteConfigSync().config.themes.layout
  } catch {
    return null
  }
})
