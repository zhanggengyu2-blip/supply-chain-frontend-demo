<script setup lang="ts">
import {ORDER_STATUS} from '@/services/oms'
defineProps<{status:string}>()
const colors={pending_review:'info',approved:'primary',fulfilling:'primary',exception:'danger',intercepted:'warning',completed:'success',cancelled:'info'}
</script>
<template><el-tag :type="colors[status]||'info'" size="small">{{ ORDER_STATUS[status]||status }}</el-tag></template>
