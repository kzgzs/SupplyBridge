<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { computed, inject, type Ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../../stores/auth';

interface SiteData {
  siteTitle: string;
  siteDescription: string;
  registrationEnabled: boolean;
  pages: { slug: string; title: string; navLabel: string }[];
  plans: {
    code: string; name: string; priceMonthly: number; currency: string;
    maxStores: number; maxMonthlyOrders: number; features: string[];
  }[];
}

const site = inject<Ref<SiteData>>('publicSite');
const auth = useAuthStore();
const router = useRouter();

const features = [
  { title: '订单自动推单', desc: '商城出单后自动生成 1688 / 自定义供应链采购单，不用人工抄单复制地址。' },
  { title: '库存自动同步', desc: '供货端库存变化定时回写商城，超卖缺货提前告警，少赔钱少差评。' },
  { title: '物流自动回传', desc: '供货端发货后运单号自动回填商城并通知买家，售后轨迹一屏可查。' },
  { title: '利润报表', desc: '销售额、采购成本、运费、退款逐单核算，赚没赚一眼看清。' },
  { title: '智能定价与运费', desc: '按成本加价率自动建议售价，运费模板按重量地区套算，报价不再拍脑袋。' },
  { title: '告警与安全风控', desc: '推单失败、库存异常、异常登录自动告警；操作留痕，跨租户数据隔离。' },
];

const steps = [
  { n: '1', title: '连接商城', desc: '在后台「商城与连接」填一次商城 API 密钥，订单就开始自动进来。' },
  { n: '2', title: '绑定供货', desc: '授权 1688 账号或填自定义供应链网址，把商城商品和供货商品一对一映射。' },
  { n: '3', title: '自动跑单', desc: '之后出单、采购、发货、回传全自动，你只看报表和处理告警。' },
];

const plans = computed(() => site?.value.plans ?? []);
const featuredCode = computed(() => (plans.value.some((p) => p.code === 'PRO') ? 'PRO' : plans.value[plans.value.length - 1]?.code));

/** 套餐 features 存的是能力 code，官网展示翻译成大白话 */
const FEATURE_LABEL: Record<string, string> = {
  basic: '订单 / 采购 / 库存基础功能',
  reports: '利润报表',
  'multi-platform': '多商城接入',
  'priority-support': '优先客服支持',
};
function featureLabel(f: string) {
  return FEATURE_LABEL[f] ?? f;
}

function start() {
  if (auth.isLoggedIn) router.push('/billing');
  else router.push(site?.value.registrationEnabled ? '/login?register=1' : '/login');
}
</script>

<template>
  <div class="home">
    <section class="hero">
      <p class="eyebrow">SUPPLY CHAIN AUTOMATION</p>
      <h1>{{ site?.siteTitle }}</h1>
      <p class="lead">{{ site?.siteDescription }}</p>
      <div class="hero-cta">
        <el-button type="primary" size="large" class="cta" @click="start">
          {{ auth.isLoggedIn ? '进入订阅计费' : site?.registrationEnabled ? '免费开始使用' : '登录开始使用' }}
        </el-button>
        <el-button size="large" class="cta ghost" @click="router.push('/login')">已有账号登录</el-button>
      </div>
      <div class="trust">
        <span>1688 官方渠道</span><span>自定义供应链渠道</span><span>多商城接入</span><span>失败自动重试</span>
      </div>
    </section>

    <section class="band">
      <h2>一个后台，管完供货全流程</h2>
      <p class="band-sub">不用在每个商城和 1688 之间来回切换复制粘贴。</p>
      <div class="grid">
        <div v-for="f in features" :key="f.title" class="card">
          <h3>{{ f.title }}</h3>
          <p>{{ f.desc }}</p>
        </div>
      </div>
    </section>

    <section class="band soft">
      <h2>三步连通，当天跑单</h2>
      <div class="steps">
        <div v-for="s in steps" :key="s.n" class="step">
          <span class="step-n">{{ s.n }}</span>
          <h3>{{ s.title }}</h3>
          <p>{{ s.desc }}</p>
        </div>
      </div>
    </section>

    <section id="pricing" class="band">
      <h2>套餐价格</h2>
      <p class="band-sub">按店铺数和月单量选档，随时升级；渠道能力全部包含，不另收费。</p>
      <div class="prices">
        <div v-for="p in plans" :key="p.code" class="price" :class="{ featured: p.code === featuredCode }">
          <el-tag v-if="p.code === featuredCode" size="small" type="warning" effect="dark">推荐</el-tag>
          <h3>{{ p.name }}</h3>
          <p class="amount">
            <span class="num">{{ p.priceMonthly }}</span>
            <span class="unit">{{ p.currency }}/月</span>
          </p>
          <ul>
            <li>商城 {{ p.maxStores }} 个</li>
            <li>周期单量 {{ p.maxMonthlyOrders }} 单</li>
            <li v-for="(f, i) in p.features" :key="i">{{ featureLabel(f) }}</li>
            <li>1688 + 自定义渠道全含</li>
          </ul>
          <el-button :type="p.code === featuredCode ? 'primary' : 'default'" class="cta" @click="start">选择{{ p.name }}</el-button>
        </div>
      </div>
    </section>

    <section class="cta-band">
      <h2>把抄单的时间省下来做运营</h2>
      <p>注册后按「使用教程」一步步操作，小白也能当天连通。</p>
      <el-button size="large" class="cta invert" @click="start">立即开始</el-button>
    </section>
  </div>
</template>

<style scoped>
.home { color: var(--sb-body); }
.hero { background: var(--sb-hero-bg); color: var(--sb-hero-ink); padding: 88px 24px 64px; text-align: center; }
.eyebrow { font-family: var(--sb-font-mono); font-size: 12px; letter-spacing: 2.5px; opacity: 0.75; margin: 0 0 16px; }
.hero h1 { font-size: 44px; line-height: 1.15; margin: 0 auto 16px; max-width: 800px; color: var(--sb-hero-ink); }
.lead { font-size: 17px; line-height: 1.7; max-width: 680px; margin: 0 auto 28px; opacity: 0.9; }
.hero-cta { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; }
.cta { border-radius: var(--sb-cta-radius); }
.cta.ghost { background: transparent; color: var(--sb-hero-ink); border-color: currentColor; }
.trust { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; margin-top: 36px; }
.trust span {
  font-size: 12px; padding: 4px 14px; border-radius: 999px;
  border: 1px solid currentColor; opacity: 0.8;
}
.band { padding: 72px 24px; max-width: 1080px; margin: 0 auto; }
.band.soft { background: var(--sb-surface-soft); max-width: none; }
.band.soft > * { max-width: 1080px; margin-left: auto; margin-right: auto; }
.band h2 { font-size: 30px; text-align: center; margin: 0 0 8px; }
.band-sub { text-align: center; color: var(--sb-muted); margin: 0 0 36px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; }
.card {
  background: var(--sb-surface); border: 1px solid var(--sb-hairline);
  border-radius: var(--sb-radius); padding: 24px; box-shadow: var(--sb-shadow);
}
.card h3 { margin: 0 0 8px; font-size: 17px; }
.card p { margin: 0; font-size: 14px; line-height: 1.7; }
.steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; }
.step { background: var(--sb-surface); border: 1px solid var(--sb-hairline); border-radius: var(--sb-radius); padding: 24px; }
.step-n {
  display: inline-grid; place-items: center; width: 28px; height: 28px; border-radius: 50%;
  background: var(--sb-accent); color: var(--sb-on-accent); font-weight: 700; margin-bottom: 10px;
}
.step h3 { margin: 0 0 6px; font-size: 16px; }
.step p { margin: 0; font-size: 14px; line-height: 1.7; }
.prices { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; align-items: stretch; }
.price {
  position: relative; background: var(--sb-surface); border: 1px solid var(--sb-hairline);
  border-radius: var(--sb-radius); padding: 28px; display: flex; flex-direction: column; gap: 10px;
}
.price.featured { border-color: var(--sb-accent); box-shadow: var(--sb-shadow); }
.price h3 { margin: 0; font-size: 18px; }
.amount { margin: 0; }
.num { font-size: 36px; font-weight: 700; color: var(--sb-ink); font-family: var(--sb-font-mono); }
.unit { font-size: 13px; color: var(--sb-muted); margin-left: 4px; }
.price ul { list-style: none; padding: 0; margin: 0 0 8px; display: grid; gap: 6px; font-size: 14px; }
.price ul li::before { content: '✓ '; color: var(--sb-accent); }
.price .cta { margin-top: auto; }
.cta-band {
  margin: 24px; padding: 56px 24px; text-align: center; border-radius: var(--sb-radius);
  background: var(--sb-accent); color: var(--sb-on-accent);
}
.cta-band h2 { color: var(--sb-on-accent); margin: 0 0 8px; font-size: 26px; }
.cta-band p { margin: 0 0 24px; opacity: 0.9; }
.cta.invert { background: var(--sb-on-accent); color: var(--sb-accent); border-color: var(--sb-on-accent); }
</style>