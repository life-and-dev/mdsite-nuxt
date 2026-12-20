<template>
  <article>
    <div v-if="pending" class="text-center py-8">
      <v-progress-circular indeterminate color="primary"></v-progress-circular>
    </div>
    <div v-else-if="!page">
      <v-alert type="error">Home page not found</v-alert>
    </div>
    <div v-else>
      <div class="content-body">
        <ContentRenderer :value="page" />
      </div>
    </div>
  </article>
</template>

<script setup lang="ts">
import { withBasePath } from '../../utils/base-url'
import { lookupCanonicalContent, normalizeContentRoute } from '~/composables/useCanonicalContent'
const route = useRoute()
const contentRoute = computed(() => normalizeContentRoute(route.path))
const { data: canonicalContent, pending } = await useAsyncData(
  computed(() => `canonical-content-${contentRoute.value}`),
  () => lookupCanonicalContent(contentRoute.value),
  { server: true }
)
const page = computed(() => canonicalContent.value?.route === contentRoute.value ? canonicalContent.value.page : null)
provide('content-source-file', computed(() => page.value?.id.replace(/^content\//, '')))

const siteConfig = useSiteConfig()
const title = page.value?.title || siteConfig.siteName || 'Home'
const description = page.value?.description || ''
const appBaseURL = useRuntimeConfig().app.baseURL

useHead(() => ({
  title,
  htmlAttrs: { lang: 'en' },
  meta: [
    { name: 'description', content: description },
    { name: 'keywords', content: page.value?.keywords?.join(', ') || '' },
    { name: 'robots', content: 'index, follow' },
    { name: 'theme-color', content: siteConfig.themeColorLight, media: '(prefers-color-scheme: light)' },
    { name: 'theme-color', content: siteConfig.themeColorDark, media: '(prefers-color-scheme: dark)' },
    // Open Graph
    { property: 'og:title', content: title },
    { property: 'og:description', content: description },
    { property: 'og:url', content: siteConfig.siteCanonical || withBasePath('/', appBaseURL) },
    { property: 'og:type', content: 'website' },
    { property: 'og:image', content: withBasePath('/icon-512.png', appBaseURL) }
  ],
  link: [
    ...(siteConfig.siteCanonical ? [{ rel: 'canonical' as const, href: siteConfig.siteCanonical }] : [])
  ]
}))

// Post-process content: like Bible tooltips + TOC generation
useContentPostProcessing(page)
</script>
