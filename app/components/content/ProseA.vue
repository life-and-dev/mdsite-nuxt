<template>
  <NuxtLink :to="cleanHref" :target="target">
    <slot />
  </NuxtLink>
</template>

<script setup lang="ts">
import type { ComputedRef } from 'vue'
import { normalizeMarkdownHref } from '../../../utils/content-routes'

interface ProseAProps {
  href?: string
  target?: string
}

const props = defineProps<ProseAProps>()

const sourceFile = inject<ComputedRef<string | undefined>>('content-source-file')
const cleanHref = computed(() => props.href ? normalizeMarkdownHref(props.href, sourceFile?.value) : props.href)
</script>
