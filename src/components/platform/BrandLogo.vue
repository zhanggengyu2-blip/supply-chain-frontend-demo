<script setup lang="ts">
import {PLATFORM_PROFILES} from '@/config/platforms'
defineProps<{platform:string;size?:number}>()
</script>
<template><img class="platform-logo" :src="PLATFORM_PROFILES[platform]?.logo" :alt="PLATFORM_PROFILES[platform]?.name+'标识'" :style="{width:(size||32)+'px',height:(size||32)+'px'}"/></template>
