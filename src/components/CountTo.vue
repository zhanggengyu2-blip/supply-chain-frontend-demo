<script setup lang="ts">withDefaults(defineProps<{endVal?: number; prefix?: string; suffix?: string; decimals?: number}>(), {endVal:0, prefix:'',suffix:'',decimals:0})</script>
<template><span>{{ prefix }}{{ Number(endVal || 0).toLocaleString('zh-CN', {minimumFractionDigits:decimals, maximumFractionDigits:decimals}) }}{{ suffix }}</span></template>
