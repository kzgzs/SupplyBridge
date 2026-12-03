<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';

const route = useRoute();
function scrollToHash() {
  const id = route.hash.replace('#', '');
  if (!id) return;
  requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}
onMounted(scrollToHash);
watch(() => route.hash, scrollToHash);
</script>

<template>
  <div class="help-page">
    <el-page-header content="使用教程（自有服务器 · 自用模式）" />
    <el-alert
      style="margin: 12px 0"
      type="info"
      :closable="false"
      title="本项目跑在你自己的服务器上：站长用自己的 1688 账号和凭据，平台只做服务管道，不上架 1688 服务市场、不做 ISV。"
    />

    <el-card id="overview" shadow="never" class="sec">
      <template #header>一、整体链路</template>
      <pre>顾客在你的商城付款
  → WP 插件签名推单到 SupplyBridge（你的服务器）
  → 自动拆单/映射 → 用该站长自己的 1688 凭据建采购单
  → 1688 发货 → 物流回写商城 → 库存/售后闭环</pre>
      <ul>
        <li>采购付款发生在站长自己的 1688 账号里，平台不碰货款。</li>
        <li>零售价对供应商全程隔离。</li>
        <li>无真实凭据时失败关闭或明示 MOCK，绝不伪装真实成功。</li>
      </ul>
    </el-card>

    <el-card id="deploy" shadow="never" class="sec">
      <template #header>二、服务器部署（一次性）</template>
      <pre>git clone https://github.com/kzgzs/SupplyBridge.git &amp;&amp; cd SupplyBridge
cp deploy/env.production.example .env   # 逐项替换强密码/密钥
docker compose -f deploy/compose.production.yml up -d --build</pre>
      <ul>
        <li>域名解析 + SSL：支付回调、1688 OAuth 回跳都要求公网 HTTPS。</li>
        <li>必改：<code>POSTGRES_PASSWORD</code>、<code>REDIS_PASSWORD</code>、<code>JWT_SECRET</code>（≥32 随机字符）、<code>OAUTH_CREDENTIALS_KEY</code>（<code>openssl rand -base64 32</code>）。占位值会被生产守卫拒启。</li>
        <li>验证：<code>curl https://你的域名/api/v1/health</code> 三项 ok。</li>
        <li>生产库没有默认账号，创建首个超管（幂等）：</li>
      </ul>
      <pre>docker exec -i -e ADMIN_EMAIL=你的邮箱 -e ADMIN_PASSWORD='强密码至少10位' \
  supplybridge-api node --input-type=module - &lt; scripts/init-admin.mjs</pre>
    </el-card>

    <el-card id="store" shadow="never" class="sec">
      <template #header>三、商城接入：WP 插件 5 项配置</template>
      <p>控制台「商城与连接」创建商店拿参数 → 装 <code>woocommerce-supplybridge</code> 插件 → WP 后台填写：</p>
      <el-table :data="[
        { k: 'saas_url', e: 'https://sb.你的域名.com', d: '你的 SupplyBridge 地址' },
        { k: 'tenant_id', e: '23d6636b-67e1-…', d: '控制台租户 ID' },
        { k: 'store_id', e: '9f1c2a0e-…', d: '控制台商店 ID' },
        { k: 'api_key', e: '控制台生成', d: '「安全风控」可一键轮换，旧键立即失效' },
        { k: 'webhook_secret', e: '控制台生成', d: '推单 HMAC 签名密钥，勿泄露' },
      ]" size="small" border>
        <el-table-column prop="k" label="配置项" width="150" />
        <el-table-column prop="e" label="例子" width="240" />
        <el-table-column prop="d" label="说明" />
      </el-table>
      <p>下一笔测试订单付款，「销售订单」几秒内应出现该单。</p>
    </el-card>

    <el-card id="alibaba" shadow="never" class="sec">
      <template #header>四、1688 自用接入（两条路二选一）</template>
      <el-alert type="warning" :closable="false" style="margin-bottom: 8px"
        title="1688 开放平台注册免费，但 API 能力按「解决方案」订购制收费。自用走自用入驻（如跨境 VIP 超级买家 / 铺货分销方案），不需要服务市场入驻和 ISV 资质。费用以 open.1688.com 订购页为准。" />
      <h4>路 A：商家自配置 Bridge（推荐先用）</h4>
      <p>「商城与连接 → 1688 账号绑定」按商店填 AppKey / AppSecret（AES-256-GCM 加密存库，明文不回显）/ accessToken / 业务模式（GENERAL 批发 / FENXIAO 分销）。跨店共享需显式开关。</p>
      <h4>路 B：OAuth 授权</h4>
      <pre>ALIBABA_1688_APP_KEY=你的AppKey
ALIBABA_1688_APP_SECRET=你的AppSecret
ALIBABA_1688_REDIRECT_URI=https://sb.你的域名.com/api/v1/integrations/1688/callback</pre>
      <p>回调地址须与开放平台应用登记一致；站长发起授权 → 1688 确认 → token 加密落库 → 门禁页「已配置」→ 用「订单预览」试算验证（不真正建单）。</p>
    </el-card>

    <el-card id="payments" shadow="never" class="sec">
      <template #header>五、支付收款（先沙箱后真实）</template>
      <el-table :data="[
        { p: '微信支付', w: 'pay.weixin.qq.com 商户号（企业/个体户）', f: '开通免费，交易约 0.6%', v: 'WECHAT_PAY_MCH_ID / API_V3_KEY / APP_ID' },
        { p: '支付宝', w: 'open.alipay.com 创建应用签约', f: '开通免费，标准 0.6%', v: 'ALIPAY_APP_ID / PRIVATE_KEY / PUBLIC_KEY' },
        { p: 'Stripe', w: 'dashboard.stripe.com', f: '免费开户，按笔抽成', v: 'STRIPE_SECRET_KEY / WEBHOOK_SECRET' },
        { p: 'PayPal', w: 'developer.paypal.com', f: '免费开户，按笔抽成', v: 'PAYPAL_CLIENT_ID / CLIENT_SECRET' },
      ]" size="small" border>
        <el-table-column prop="p" label="渠道" width="90" />
        <el-table-column prop="w" label="申请入口" width="250" />
        <el-table-column prop="f" label="费用" width="170" />
        <el-table-column prop="v" label=".env 变量" />
      </el-table>
      <ul>
        <li>三态门控：配凭据=live；<code>PAYMENTS_SANDBOX=1</code>=沙箱演示；都没有=失败关闭。</li>
        <li>回调必须公网 HTTPS；Stripe 可 test mode + CLI 转发到本地零成本联调。</li>
        <li>验证：0.01 元测试单 → 回调 PAID → 订阅自动续费。</li>
      </ul>
    </el-card>

    <el-card id="notifications" shadow="never" class="sec">
      <template #header>六、告警通知（免费，建议第一个开通）</template>
      <ol>
        <li>企微群加群机器人 / 钉钉群加自定义机器人，复制 webhook。</li>
        <li>「告警通知」新增渠道：类型 <code>WECOM</code>，目标 <code>https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxx</code>，事件留空=全部；或 <code>WEBHOOK</code> + 事件 <code>purchase.failed,outbox.dead</code>。</li>
        <li>服务器 <code>.env</code> 置 <code>NOTIFICATIONS_LIVE=1</code> 重启 api 才真实外呼；默认离线只记日志。</li>
        <li>点「发送测试告警」验收。</li>
      </ol>
    </el-card>

    <el-card id="logistics" shadow="never" class="sec">
      <template #header>七、物流轨迹</template>
      <ul>
        <li><code>LOGISTICS_LIVE=1</code> 启用真实查询门控；默认 Mock provider 生成演示轨迹（界面明示，不伪装真实）。</li>
        <li>真实快递查询（快递100/快递鸟/17TRACK）按 <code>TrackingProvider</code> 接口注入实现；快递100/快递鸟有免费额度。</li>
        <li>签收自动回写商城；滞留异常走告警渠道。</li>
      </ul>
    </el-card>

    <el-card id="platforms" shadow="never" class="sec">
      <template #header>八、多平台卖货端（可选扩展）</template>
      <el-table :data="[
        { p: 'Shopify', c: 'Partner 免费开发店 → custom app 拿 Admin token', s: 'shopDomain / accessToken / locationId（库存回写必需）' },
        { p: 'TikTok Shop', c: 'partner.tiktokshop.com 开发者应用', s: 'appKey / appSecret / accessToken / shopCipher' },
        { p: '淘宝', c: 'open.taobao.com 自用应用 + sessionKey', s: 'appKey / appSecret / sessionKey' },
        { p: '拼多多', c: 'open.pinduoduo.com 自用应用', s: 'clientId / clientSecret / accessToken' },
      ]" size="small" border>
        <el-table-column prop="p" label="平台" width="110" />
        <el-table-column prop="c" label="凭据获取" width="300" />
        <el-table-column prop="s" label="商店 settings 字段" />
      </el-table>
      <p>能力标 <code>unverified</code> = 接口就绪、待真实凭据联调；缺凭据一律失败关闭。</p>
    </el-card>

    <el-card id="openapi" shadow="never" class="sec">
      <template #header>九、开放 API / 事件订阅 / 死信</template>
      <pre>curl -H "X-API-Key: sb_你的key" https://sb.你的域名.com/api/v1/openapi/v1/orders</pre>
      <p>Key 明文只在创建时显示一次；事件订阅回调验签：</p>
      <pre>const sig = crypto.createHmac('sha256', secret)
  .update(`${req.headers['x-sb-timestamp']}.${rawBody}`).digest('hex');
if (sig !== req.headers['x-sb-signature']) reject();</pre>
      <p>死信在「运营巡检」人工重放；外部结果不明确的单必须先走采购核实，防重复建单。</p>
    </el-card>

    <el-card id="checklist" shadow="never" class="sec">
      <template #header>十、上线验收清单</template>
      <ul>
        <li>health 三项 ok；超管默认密码已改；.env 无占位值</li>
        <li>测试订单全链路：付款 → 推单 → 采购（真实或明示 MOCK）→ 发货回写</li>
        <li>支付沙箱单 PAID 且订阅联动；正式凭据配好后关闭沙箱</li>
        <li>告警群收到测试消息；备份定时跑且做过恢复演练</li>
        <li>每个商店绑定站长自己的 1688 账号，跨店共享按需</li>
      </ul>
    </el-card>
  </div>
</template>

<style scoped>
.help-page { max-width: 980px; }
.sec { margin-bottom: 14px; scroll-margin-top: 16px; }
pre { background: #0f172a; color: #e2e8f0; padding: 10px 12px; border-radius: 6px; overflow-x: auto; font-size: 12px; line-height: 1.7; }
code { background: #e2e8f0; padding: 1px 5px; border-radius: 4px; font-size: 12px; }
pre code { background: transparent; }
ul, ol { padding-left: 20px; line-height: 1.9; }
h4 { margin: 10px 0 4px; }
p { line-height: 1.8; }
</style>