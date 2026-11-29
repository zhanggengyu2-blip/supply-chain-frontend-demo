<script setup lang="ts">
defineProps<{ modelValue?: string | number; placeholder?: string }>()
defineEmits(['update:modelValue'])
</script>
<template><el-select :model-value="modelValue" :placeholder="placeholder || '请选择人员'" clearable @update:model-value="$emit('update:modelValue', $event)"><el-option label="供应链管理员" value="1"/><el-option label="采购专员" value="2"/></el-select></template>
