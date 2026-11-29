<script setup lang="ts">
import { computed } from 'vue'
import { getDictOptions } from '@/utils/dict'
const props = defineProps<{type: string; value?: string | number}>()
const option = computed(() => getDictOptions(props.type).find(x => x.value === String(props.value)))
const color = computed(() => ['success','warning','danger','primary'].includes(option.value?.colorType || '') ? option.value!.colorType : 'info')
</script>
<template><el-tag v-if="value !== undefined && value !== null" :type="color" effect="light" size="small">{{ option?.label || value }}</el-tag></template>
