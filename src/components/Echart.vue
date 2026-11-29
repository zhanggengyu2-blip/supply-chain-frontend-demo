<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from 'vue'
import * as echarts from 'echarts'
const props = withDefaults(defineProps<{options: any; height?: number | string}>(), { height: 300 })
const target = ref<HTMLElement>(); let chart: echarts.ECharts | undefined; let observer: ResizeObserver
onMounted(() => { chart = echarts.init(target.value!,undefined,{renderer:'svg'}); chart.setOption(props.options); observer = new ResizeObserver(() => chart?.resize()); observer.observe(target.value!) })
watch(() => props.options, value => chart?.setOption(value, true), { deep: true })
onBeforeUnmount(() => { observer?.disconnect(); chart?.dispose() })
</script>
<template><div ref="target" :style="{height: typeof height === 'number' ? `${height}px` : height, width:'100%'}"/></template>
