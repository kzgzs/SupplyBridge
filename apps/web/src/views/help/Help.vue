<!-- SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top -->
<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const auth = useAuthStore();
const isPlatform = computed(() => auth.activeMembership?.role === 'PLATFORM_ADMIN');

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
    <el-page-header :content="isPlatform ? '使用教程（平台超管版）' : '使用教程（租户版 · 照着做就能用）'" />
    <el-alert
      style="margin: 12px 0"
      type="info"
      :closable="false"
      :title="isPlatform
        ? '你是平台超管：既管整个平台（开户、收费、网站设置），也可以像普通租户一样绑商城、接 1688 做自己的生意。'
        : '你是租户：下面每一步都是大白话，照着点鼠标就能把自己的商城和 1688（或站长的供应链网站）连通。看不懂的名词不用管，按步骤做就行。'"
    />

    <!-- ══════════ 租户教程 ══════════ -->
    <template v-if="!isPlatform">
      <el-card id="overview" shadow="never" class="sec">
        <template #header>先弄懂：这个系统帮你干什么（1 分钟）</template>
        <p>顾客在你的商城下单付款后，系统<b>自动</b>替你去 1688（或站长的供应链网站）下采购单，供应商发货后物流单号自动回填到你的商城。你不用手动复制地址、手动去 1688 拍单。</p>
        <pre>顾客在你的商城付款 → 系统自动去供货渠道下采购单 → 供应商发货 → 物流自动回写你的商城</pre>
        <p>货款说明：去 1688 采购用的是<b>你自己的 1688 账号</b>，钱在你的账号里付，平台不碰你的货款。</p>
      </el-card>

      <el-card id="store" shadow="never" class="sec">
        <template #header>第一步：把你的商城接进来（约 10 分钟）</template>
        <ol>
          <li>打开左侧「商城与连接」，创建一个商店（填你的商城网址）。</li>
          <li>创建后页面会给你 5 个参数：平台地址、租户 ID、商店 ID、api_key、webhook_secret。<b>先别关页面</b>，下一步要用。</li>
          <li>如果你的商城是 WordPress + WooCommerce：安装站长提供的 <code>woocommerce-supplybridge</code> 插件，在 WP 后台把上面 5 个参数原样填进插件设置页，保存。</li>
          <li>如果你的商城是 Shopify 等其它平台：按「商城与连接」页对应平台的说明填凭据。</li>
          <li>验证：在你的商城下一笔测试订单并付款，几秒内本系统「销售订单」里应该出现这笔单。出现了就说明接通了。</li>
        </ol>
        <p class="hint">api_key 和 webhook_secret 相当于钥匙，别发给无关的人；泄露了去「安全风控」一键轮换。</p>
      </el-card>

      <el-card id="wp-plugin" shadow="never" class="sec">
        <template #header>第一步（WordPress 商城专用）：SupplyBridge 插件的安装与使用</template>
        <ol>
          <li><b>拿插件包</b>：向站长要 <code>woocommerce-supplybridge.zip</code> 这个文件（商城是 WordPress + WooCommerce 的才需要装，其他平台跳过本节）。</li>
          <li><b>安装</b>：进你商城的 WP 后台 →「插件」→「安装插件」→「上传插件」→ 选中 zip 文件 →「现在安装」→「启用」。要求 WordPress ≥ 6.0、已启用 WooCommerce 插件。</li>
          <li><b>填参数</b>：WP 后台左侧菜单「WooCommerce」→「SupplyBridge」，把第一步创建商店时拿到的 5 个参数填进去。每个输入框<b>下方都有灰字提示</b>写清了去哪拿、长什么样，照着填即可；填完点「保存设置」。</li>
          <li><b>验证连通</b>：点「连接测试」，出现绿色「连接测试成功」就接通了。</li>
          <li><b>上传商品</b>：点「同步 SKU 目录」，把商城在售商品传到平台，再回平台「商品映射」把商品一一配对。</li>
          <li><b>日常使用</b>：
            <ul>
              <li>「自动推单」保持勾选：顾客付款后订单自动推给平台去采购，不用人管。</li>
              <li>订单推送失败时：页面上方有「最近连接日志」，看 error 行的失败原因；改好后到「手动重新推送订单」填订单 ID 补推（订单 ID 在 WooCommerce → 订单 列表第一列，#1024 就填 1024）。</li>
              <li>密钥安全：api_key / webhook_secret 泄露了到平台「安全风控」页一键轮换，再把新值回插件设置页重新保存。</li>
            </ul>
          </li>
        </ol>
        <p class="hint">插件设置页顶部的「打开 SupplyBridge 控制台」链接就是平台登录地址；填好 SaaS 地址后才会显示。</p>
      </el-card>

      <el-card id="alibaba" shadow="never" class="sec">
        <template #header>第二步：连通 1688（约 15 分钟，需要你自己的 1688 账号）</template>
        <ol>
          <li>用电脑打开 <b>open.1688.com</b>（1688 开放平台），用你的 1688 账号登录，按提示完成「自用型」入驻（个人/企业按页面提示选，注册本身免费）。</li>
          <li>在开放平台创建一个「自用型应用」，创建成功后会得到 <b>AppKey</b> 和 <b>AppSecret</b> 两串字符，复制下来。</li>
          <li>按页面提示订购你需要的「解决方案」（比如跨境采购/铺货分销类）。注意：API 调用能力按解决方案订购收费，价格以 1688 订购页为准。</li>
          <li>回到本系统「商城与连接 → 1688 连接 → 主路径：手动凭据与真实采购」，把 AppKey、AppSecret、accessToken 填进去保存（系统加密保管，由平台直连 1688）。<b>这是主路径，只填这一处。</b></li>
          <li>按绑定页提示完成授权（拿到 accessToken），业务模式选「GENERAL 普通批发」即可；做分销代销的选 FENXIAO。</li>
          <li>验证：用「订单预览」试算一笔（不会真下单），能算出价格运费就说明 1688 通了。</li>
        </ol>
        <p class="hint">没填凭据时渠道会标「未配置」，不能真实下单，不会假装成功。WP 插件只负责推单和物流回写，不接 1688，插件里没有任何 1688 凭据要填。</p>
      </el-card>

      <el-card id="custom-channel" shadow="never" class="sec">
        <template #header>第二步（另一条路）：连通站长的自定义供应链网站</template>
        <ol>
          <li>向站长要两样东西：<b>供应链网站地址</b>（形如 https://supply.某域名.com）和<b>访问 Token</b>。</li>
          <li>打开「商城与连接 → 自定义供应链渠道」，填名称、地址、Token，点「保存配置」。</li>
          <li>点「测试连接」，提示成功就是通了。</li>
          <li>点「导入商品」，对方网站的商品就进到你的「供货商品」列表里了。</li>
          <li>去「商品映射」，把你商城里卖的商品和供货商品一一配对。配好后，订单就会自动推到对方网站。</li>
        </ol>
      </el-card>

      <el-card id="mapping" shadow="never" class="sec">
        <template #header>第三步：商品配对（必做，否则不知道替你采购什么）</template>
        <ol>
          <li>打开「供货商品」，确认供货渠道的商品已经导入（1688 商品或自定义渠道商品）。</li>
          <li>打开「商品映射」，把你商城的每个在售商品对应到一个供货商品，填好采购数量比例（一般 1:1）。</li>
          <li>没配对的商品，订单来了会提示需要人工处理，不会乱下单。</li>
        </ol>
      </el-card>

      <el-card id="payments" shadow="never" class="sec">
        <template #header>第四步：开通 / 续费服务（在后台直接付款）</template>
        <ol>
          <li>打开「订阅计费」，看清各套餐的商城数量、单量上限和月费。</li>
          <li>在「自助开通 / 续费」里选套餐、选支付方式（微信 / 支付宝 / 信用卡 / PayPal），点「立即开通」。</li>
          <li>按提示完成付款，付款成功后套餐<b>自动到账</b>，不用找超管。</li>
          <li>如果页面显示「沙箱」，说明平台还没配真实收款，此时点「模拟支付成功」只是演示，不扣钱。</li>
        </ol>
      </el-card>

      <el-card id="notifications" shadow="never" class="sec">
        <template #header>第五步：出问题时第一时间知道（建议做）</template>
        <ol>
          <li>建一个企业微信群或钉钉群，加一个「群机器人」，复制它的 webhook 地址。</li>
          <li>打开「告警通知」，新增渠道，把地址粘贴进去保存。</li>
          <li>点「发送测试告警」，群里收到消息就设置好了。以后采购失败、物流异常都会推到群里。</li>
        </ol>
      </el-card>

      <el-card id="daily" shadow="never" class="sec">
        <template #header>日常看哪几个页面</template>
        <ul>
          <li><b>仪表盘</b>：今天多少单、赚了多少，一眼看全。</li>
          <li><b>销售订单 / 采购单</b>：每笔单走到哪一步；标「需人工处理」的点进去按提示操作。</li>
          <li><b>利润报表</b>：扣除采购成本、运费后真正赚的钱。</li>
          <li><b>物流轨迹</b>：供应商发货后的运输状态，签收自动回写商城。</li>
          <li><b>告警通知</b>：出问题的记录和处理入口。</li>
        </ul>
      </el-card>
    </template>

    <!-- ══════════ 超管教程 ══════════ -->
    <template v-else>
      <el-card id="overview" shadow="never" class="sec">
        <template #header>一、超管都能干什么</template>
        <ul>
          <li><b>管租户</b>：平台设置 → 租户管理：开户、停用/启用、内部备注、加减服务期限、删除。</li>
          <li><b>管网站</b>：平台设置 → 网站与 SEO：站点标题、关键词、描述；注册与安全：是否开放自助注册。</li>
          <li><b>管收钱</b>：支付收款 → 网关配置：填微信/支付宝/Stripe/PayPal/Payoneer 真实商户凭据，开关沙箱。租户在「订阅计费」自助付款，到账自动开通。</li>
          <li><b>自己做生意</b>：超管同时拥有租户全部功能，绑商城、接 1688、商品映射、看报表都能用。</li>
          <li><b>备用扩展</b>：1688 ISV 第三方模式（订阅计费页）——以后开公司对外卖服务时，对标微信第三方平台的一键授权模式；现在保持 SELF_USE 即可。</li>
        </ul>
      </el-card>

      <el-card id="deploy" shadow="never" class="sec">
        <template #header>二、服务器部署（一次性）</template>
        <pre>git clone https://github.com/kzgzs/SupplyBridge.git &amp;&amp; cd SupplyBridge
cp deploy/env.production.example .env   # 逐项替换强密码/密钥
docker compose -f deploy/compose.production.yml up -d --build</pre>
        <ul>
          <li>域名解析 + SSL：支付回调、1688 OAuth 回跳都要求公网 HTTPS。</li>
          <li>必改：<code>POSTGRES_PASSWORD</code>、<code>REDIS_PASSWORD</code>、<code>JWT_SECRET</code>（≥32 随机字符）、<code>OAUTH_CREDENTIALS_KEY</code>（<code>openssl rand -base64 32</code>，支付网关/渠道凭据加密也用它）。占位值会被生产守卫拒启。</li>
          <li>验证：<code>curl https://你的域名/api/v1/health</code> 三项 ok。</li>
          <li>生产库没有默认账号，创建首个超管（幂等）：</li>
        </ul>
        <pre>docker exec -i -e ADMIN_EMAIL=你的邮箱 -e ADMIN_PASSWORD='强密码至少10位' \
  supplybridge-api node --input-type=module - &lt; scripts/init-admin.mjs</pre>
        <p>不用 Docker 的宝塔部署见仓库根目录《SupplyBridge_宝塔非Docker部署教程.md》。</p>
      </el-card>

      <el-card id="tenants" shadow="never" class="sec">
        <template #header>三、租户管理（平台设置 → 租户管理）</template>
        <ul>
          <li><b>开户</b>：填租户名称（≥2 字）、管理员邮箱、初始密码（≥10 位）。邮箱已存在会明确提示，不会重复开户。</li>
          <li><b>停用/启用</b>：停用后该租户全员无法登录使用；含超管的租户不能停用/删除。</li>
          <li><b>期限</b>：输入天数，正数延长、负数缩短；没订阅的租户按免费版开周期。到期自动转「已到期」。</li>
          <li><b>备注</b>：只有超管可见的内部备注。</li>
          <li><b>删除</b>：连带删除该租户全部业务数据，不可恢复，页面有二次确认。</li>
          <li>关闭自助注册时，登录页只有登录框+验证码，新租户只能由你在这里开。</li>
        </ul>
      </el-card>

      <el-card id="payments" shadow="never" class="sec">
        <template #header>四、支付收款（支付收款 → 网关配置）</template>
        <el-table :data="[
          { p: '微信支付', w: 'pay.weixin.qq.com 商户号（企业/个体户）', f: '开通免费，交易约 0.6%' },
          { p: '支付宝', w: 'open.alipay.com 创建应用签约', f: '开通免费，标准 0.6%' },
          { p: 'Stripe（信用卡）', w: 'dashboard.stripe.com', f: '免费开户，按笔抽成' },
          { p: 'PayPal（贝宝）', w: 'developer.paypal.com', f: '免费开户，按笔抽成' },
          { p: 'Payoneer（派安盈）', w: 'payoneer.com', f: '收款/提现定位，不支持站内结账' },
        ]" size="small" border>
          <el-table-column prop="p" label="渠道" width="140" />
          <el-table-column prop="w" label="申请入口" width="280" />
          <el-table-column prop="f" label="费用" />
        </el-table>
        <ul>
          <li>在「网关配置」点各渠道「配置」，把商户凭据填进去保存（加密入库，再次打开以圆点掩码回显，点进输入框可查看真值）；也可以继续用服务器 .env 变量，后台配置优先。</li>
          <li>沙箱总开关：开=未配凭据的渠道可演示全流程（租户点「模拟支付成功」即开通）；关=未配凭据拒绝收款。已配真实凭据的渠道不受沙箱影响。</li>
          <li>回调必须公网 HTTPS。凭据配齐保存后即真实扣款、回调自动验签；没配齐才提示沙箱演示或拒绝收款，不伪造成功。</li>
          <li>租户付款成功 → 回调验签 → 按套餐自动开通/续费；交易记录页可查每笔单、可退款。</li>
        </ul>
      </el-card>

      <el-card id="store" shadow="never" class="sec">
        <template #header>五、超管自己的生意：商城 + 1688 / 自定义渠道</template>
        <p>和租户完全一样：「商城与连接」建商店拿 5 项参数填进 WP 插件 → 1688 账号绑定填自己的 AppKey/AppSecret（自用入驻，不需要 ISV 资质）→ 商品映射 → 自动推单。</p>
        <p><b>发给租户</b>：仓库 <code>plugins/woocommerce-supplybridge.zip</code> 就是给 WordPress 商城上传用的插件包，发给租户即可；安装、填参数、手动重推、看日志的完整步骤已写在租户版教程「第一步（WordPress 商城专用）」一节，WP 插件设置页每个输入框下方也有同样的大白话提示。</p>
        <p>你自己的供应链网站想让租户接入：按「商城与连接 → 自定义供应链渠道」页顶部列出的 8 个标准接口实现（ping / 商品列表 / 商品详情 / 库存 / 下单 / 查单 / 取消 / 物流），给租户发地址和 Token 即可。租户导入商品、做映射后，订单自动推到你网站。</p>
      </el-card>

      <el-card id="custom-channel" shadow="never" class="sec">
        <template #header>五之二、自定义供应链渠道（让租户连你的供应链网站）</template>
        <p>你的供应链网站按「商城与连接 → 自定义供应链渠道」页顶部列出的 8 个标准接口实现（ping / 商品列表 / 商品详情 / 库存 / 下单 / 查单 / 取消 / 物流），给租户发网站地址和 Token。租户保存配置 → 测试连接 → 导入商品 → 商品映射后，订单自动推到你网站。接口契约与状态取值以该页说明为准。</p>
      </el-card>

      <el-card id="seo" shadow="never" class="sec">
        <template #header>六、网站标题与 SEO（平台设置 → 网站与 SEO）</template>
        <ul>
          <li>站点标题：显示在浏览器标签页和搜索结果标题。</li>
          <li>关键词 / 描述：搜索引擎收录用。保存后登录页刷新即生效。</li>
        </ul>
      </el-card>

      <el-card id="notifications" shadow="never" class="sec">
        <template #header>七、告警通知 / 物流 / 多平台（平台级开关）</template>
        <ul>
          <li>告警：租户各自配群机器人；服务器 <code>.env</code> 置 <code>NOTIFICATIONS_LIVE=1</code> 重启 api 才真实外呼，默认离线只记日志。</li>
          <li>物流：<code>LOGISTICS_LIVE=1</code> 启用真实查询门控；默认 Mock 演示轨迹（界面明示）。快递100/快递鸟/17TRACK 按 TrackingProvider 接口注入。</li>
          <li>多平台卖货端（Shopify/TikTok/淘宝/拼多多）：接口就绪标 unverified，待真实凭据联调；缺凭据一律失败关闭。</li>
        </ul>
      </el-card>

      <el-card id="checklist" shadow="never" class="sec">
        <template #header>八、上线验收清单</template>
        <ul>
          <li>health 三项 ok；超管默认密码已改；.env 无占位值</li>
          <li>测试订单全链路：付款 → 推单 → 采购（真实或明示 MOCK）→ 发货回写</li>
          <li>支付：沙箱单 PAID 且套餐自动开通；真实凭据配好后关闭沙箱，0.01 元真实单验证</li>
          <li>租户管理：开户/停用/期限调整各试一遍；含超管租户确认不可删</li>
          <li>告警群收到测试消息；备份定时跑且做过恢复演练</li>
        </ul>
      </el-card>
    </template>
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
.hint { color: #6b7280; font-size: 12px; }
</style>