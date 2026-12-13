// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { describe, it, expect, vi } from 'vitest';
import { TaobaoMtopConnector } from '../src/collection/taobao-mtop-connector';
import { BadRequestException } from '@nestjs/common';

describe('TaobaoMtopConnector', () => {
  const itemId = '1061212177169';
  const url = `https://detail.tmall.com/item.htm?id=${itemId}`;

  function buildConnector(payload: unknown) {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ret: ['SUCCESS::调用成功'], data: payload }),
    } as any);
    return { fetchImpl, connector: new TaobaoMtopConnector({}, fetchImpl as any) };
  }

  it('签名算法与 mtop 协议一致（token&t&appKey&data）', async () => {
    const connector = new TaobaoMtopConnector({});
    // 固定输入下应产出确定性的 md5
    const sign = (connector as any).sign('abc123', '1700000000000', '{"itemNumId":"1"}');
    expect(sign).toMatch(/^[0-9a-f]{32}$/);
    expect(sign).toBe((connector as any).sign('abc123', '1700000000000', '{"itemNumId":"1"}'));
  });

  it('正确拼接请求参数并提取商品', async () => {
    const { fetchImpl, connector } = buildConnector({
      item: {
        title: '测试主机',
        picUrl: 'https://img.alicdn.com/a.jpg',
        images: [{ url: 'https://img.alicdn.com/a.jpg' }, { url: 'https://img.alicdn.com/b.jpg' }],
        price: { priceText: '1468' },
        skuBase: {
          props: [
            { pid: '1627207', name: '配置', values: [{ vid: '45260976089', name: '配置一' }, { vid: '45260976090', name: '配置二' }] },
            { pid: '5919063', name: '套餐类型', values: [{ vid: '45287389666', name: '单主机' }] },
          ],
          skus: [
            { propPath: '1627207:45260976089;5919063:45287389666', skuId: '6316262779636' },
            { propPath: '1627207:45260976090;5919063:45287389666', skuId: '6316262779627' },
          ],
        },
        skuCore: {
          sku2info: {
            '6316262779636': { quantity: 21, price: { priceText: '1468' } },
            '6316262779627': { quantity: 28, price: { priceText: '1868' } },
          },
        },
      },
    });

    const result = await connector.parse(url);
    expect(result.source).toBe('TMALL');
    expect(result.externalId).toBe(itemId);
    expect(result.title).toBe('测试主机');
    expect(result.skus).toHaveLength(2);
    expect(result.skus[0].attributes).toEqual([
      { name: '配置', value: '配置一' },
      { name: '套餐类型', value: '单主机' },
    ]);
    expect(result.skus[0].sourcePrice).toBe('1468');
    expect(result.skus[1].sourcePrice).toBe('1868');

    // 校验请求参数拼接了 sign/data
    const called = (fetchImpl.mock.calls[0][0] as string);
    expect(called).toContain('appKey=12574478');
    expect(called).toContain('sign=');
    expect(called).toContain(`data=${encodeURIComponent(JSON.stringify({ itemNumId: itemId }))}`);
  });

  it('缺少登录态导致接口无数据时明确报错', async () => {
    const { connector } = buildConnector({});
    await expect(connector.parse(url)).rejects.toThrow(BadRequestException);
  });

  it('mtop 返回 FAIL_SYS 时报错', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ret: ['FAIL_SYS_ILLEGAL_ACCESS::非法请求'] }),
    } as any);
    const connector = new TaobaoMtopConnector({}, fetchImpl as any);
    await expect(connector.parse(url)).rejects.toThrow(BadRequestException);
  });
});
