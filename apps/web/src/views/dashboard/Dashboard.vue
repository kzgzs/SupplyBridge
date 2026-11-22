<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<template>
  <el-space direction="vertical" fill>
    <el-card><h3>欢迎使用 SupplyBridge</h3><p>当前身份：{{ auth.activeMembership?.role }}</p></el-card>
    <el-row :gutter="16">
      <el-col :span="8"><el-card>租户隔离：服务端强制校验</el-card></el-col>
      <el-col :span="8"><el-card>订单状态：显式状态机</el-card></el-col>
      <el-col :span="8"><el-card>采购推单：BullMQ + Outbox</el-card></el-col>
    </el-row>
  </el-space>
</template>
<script setup lang="ts">
import { useAuthStore } from '../../stores/auth';
const auth = useAuthStore();
</script>
