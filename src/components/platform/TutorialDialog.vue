<script setup lang="ts">
import {ref,computed} from 'vue'
import {PLATFORM_PROFILES} from '@/config/platforms'
const visible=ref(false),platform=ref('taobao'),profile=computed(()=>PLATFORM_PROFILES[platform.value])
function open(value:string){platform.value=value;visible.value=true}
defineExpose({open})
</script>
<template><el-dialog v-model="visible" :title="profile.name+'店铺接入教程'" width="850px" append-to-body><el-alert type="info" :closable="false" title="以下为商家授权操作示意，不是官方页面截图。具体入口及订购条件以平台当前指引为准。"/><p>{{ profile.intro }}</p><el-image :src="'/tutorials/'+platform+'.svg'" :preview-src-list="['/tutorials/'+platform+'.svg']" :preview-teleported="true" style="width:100%;max-height:520px" fit="contain"/><p class="text-gray-500">点击图片可放大查看。商家无需申请服务商App Key，也无需向OMS提供账号密码。</p><a :href="profile.merchantUrl" target="_blank" rel="noopener noreferrer">查看官方授权说明</a><span v-if="!profile.verified" class="ml-3 text-gray-500">具体商家菜单尚未核实</span><template #footer><el-button @click="visible=false">关闭教程</el-button></template></el-dialog></template>
