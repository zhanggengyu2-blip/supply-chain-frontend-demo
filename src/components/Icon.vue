<script setup lang="ts">
import * as icons from '@element-plus/icons-vue'
import { computed } from 'vue'
const props = withDefaults(defineProps<{icon?: string; size?: number | string; color?: string}>(), { size: 16 })
const current = computed(() => {
  const name = (props.icon || '').split(':').pop()!.split('-').map(x => x.charAt(0).toUpperCase() + x.slice(1)).join('')
  return (icons as any)[name] || icons.Document
})
</script>
<template><el-icon :size="size" :color="color" aria-hidden="true"><component :is="current"/></el-icon></template>
