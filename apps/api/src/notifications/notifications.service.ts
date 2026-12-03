// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export const NOTIFICATION_TRANSPORT = 'NOTIFICATION_TRANSPORT';

export interface ChannelDto {
  type: 'EMAIL' | 'WEBHOOK' | 'WECOM' | 'DINGTALK' | 'TELEGRAM';
  name: string;
  target: string;
  config?: Record<string, unknown>;
  events?: string[];
  enabled?: boolean;
}

export interface NotificationTransport {
  send(channel: { type: string; target: string; config: unknown }, event: string, payload: unknown): Promise<void>;
}

/** 默认传输：不发起外网请求（记录即成功），便于测试与离线运行。
 *  仅当 NOTIFICATIONS_LIVE=1 且渠道为 WEBHOOK 时才真实 POST。 */
export class DefaultNotificationTransport implements NotificationTransport {
  async send(channel: { type: string; target: string; config: unknown }, event: string, payload: unknown): Promise<void> {
    if (process.env.NOTIFICATIONS_LIVE === '1' && channel.type === 'WEBHOOK') {
      const res = await fetch(channel.target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event, payload }),
      });
      if (!res.ok) throw new Error(`webhook HTTP ${res.status}`);
    }
  }
}

/** 第八十八阶段：告警通知渠道 + 分发 + 日志。事件如 inventory.low / purchase.failed / verification.mismatch / outbox.dead。 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(NOTIFICATION_TRANSPORT) transport?: NotificationTransport,
  ) {
    this.transport = transport ?? new DefaultNotificationTransport();
  }

  private readonly transport: NotificationTransport;

  list(tenantId: string) {
    return this.prisma.notificationChannel.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } });
  }

  async create(tenantId: string, dto: ChannelDto) {
    if (!dto.type || !dto.name?.trim() || !dto.target?.trim()) throw new BadRequestException('类型/名称/目标必填');
    return this.prisma.notificationChannel.create({
      data: { tenantId, type: dto.type, name: dto.name.trim(), target: dto.target.trim(), config: (dto.config ?? {}) as Prisma.InputJsonValue, events: (dto.events ?? []) as Prisma.InputJsonValue, enabled: dto.enabled ?? true },
    });
  }

  async update(tenantId: string, id: string, dto: Partial<ChannelDto>) {
    const c = await this.prisma.notificationChannel.findFirst({ where: { id, tenantId } });
    if (!c) throw new NotFoundException('渠道不存在');
    return this.prisma.notificationChannel.update({
      where: { id },
      data: { name: dto.name ?? c.name, target: dto.target ?? c.target, config: (dto.config ?? c.config) as Prisma.InputJsonValue, events: (dto.events ?? c.events) as Prisma.InputJsonValue, enabled: dto.enabled ?? c.enabled },
    });
  }

  async remove(tenantId: string, id: string) {
    const c = await this.prisma.notificationChannel.findFirst({ where: { id, tenantId } });
    if (!c) throw new NotFoundException('渠道不存在');
    await this.prisma.notificationChannel.delete({ where: { id } });
    return { success: true };
  }

  logs(tenantId: string, limit = 50) {
    return this.prisma.notificationLog.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' }, take: limit });
  }

  /** 分发事件到所有启用且订阅该事件的渠道；逐渠道写日志，单渠道失败不影响其它。 */
  async dispatch(tenantId: string, event: string, payload: Record<string, unknown>) {
    const channels = await this.prisma.notificationChannel.findMany({ where: { tenantId, enabled: true } });
    const results: Array<{ channelId: string; status: string; error?: string }> = [];
    for (const c of channels) {
      const subscribed = Array.isArray(c.events) && (c.events.length === 0 || (c.events as string[]).includes(event));
      if (!subscribed) continue;
      try {
        await this.transport.send({ type: c.type, target: c.target, config: c.config }, event, payload);
        await this.prisma.notificationLog.create({ data: { tenantId, channelId: c.id, event, payload: payload as Prisma.InputJsonValue, status: 'SENT' } });
        results.push({ channelId: c.id, status: 'SENT' });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await this.prisma.notificationLog.create({ data: { tenantId, channelId: c.id, event, payload: payload as Prisma.InputJsonValue, status: 'FAILED', error: msg } });
        results.push({ channelId: c.id, status: 'FAILED', error: msg });
      }
    }
    return { event, delivered: results.filter((r) => r.status === 'SENT').length, results, subscriptions: await this.dispatchSubscriptions(tenantId, event, payload) };
  }

  /** 第九十二阶段：开放事件订阅分发。
   *  签名：X-SB-Signature = HMAC-SHA256(secret, `${timestamp}.${body}`)，时间戳防重放。
   *  与渠道同门控：NOTIFICATIONS_LIVE=1 才真实 POST，否则如实记录 OFFLINE_RECORDED，不伪装已送达。 */
  private async dispatchSubscriptions(tenantId: string, event: string, payload: Record<string, unknown>) {
    const subs = await this.prisma.eventSubscription.findMany({ where: { tenantId, enabled: true } });
    const results: Array<{ subscriptionId: string; status: string; error?: string }> = [];
    for (const s of subs) {
      const subscribed = Array.isArray(s.events) && (s.events.length === 0 || (s.events as string[]).includes(event));
      if (!subscribed) continue;
      let status = 'OFFLINE_RECORDED';
      let error: string | undefined;
      if (process.env.NOTIFICATIONS_LIVE === '1') {
        try {
          const body = JSON.stringify({ event, payload, subscriptionId: s.id });
          const timestamp = String(Math.floor(Date.now() / 1000));
          const signature = createHmac('sha256', s.secret).update(`${timestamp}.${body}`, 'utf8').digest('hex');
          const res = await fetch(s.url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-SB-Timestamp': timestamp, 'X-SB-Signature': signature, 'X-SB-Event': event },
            body,
          });
          if (!res.ok) throw new Error(`订阅回调 HTTP ${res.status}`);
          status = 'SENT';
        } catch (e) {
          status = 'FAILED';
          error = e instanceof Error ? e.message : String(e);
        }
      }
      await this.prisma.openApiDelivery.create({ data: { tenantId, subscriptionId: s.id, event, status, error } });
      results.push({ subscriptionId: s.id, status, ...(error ? { error } : {}) });
    }
    return results;
  }
}