// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { BadRequestException, Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { MailerService } from './mailer.service';
import { resolveSmtpConfig } from '../common/smtp-config';
import type { UpdateProfileDto } from './dto/auth.dto';

const CODE_TTL_SECONDS = 600;
const RESEND_COOLDOWN_SECONDS = 60;

/** 租户资料：真实姓名/微信号/支付宝/手机号（验证预留）+ 邮箱验证。
 *  邮箱验证：SMTP 已配置→真实发信；未配置→离线模式如实返回验证码（自用部署可完成流程）。 */
@Injectable()
export class ProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly mailer: MailerService,
  ) {}

  private codeKey(userId: string): string {
    return `profile:emailcode:${userId}`;
  }
  private cooldownKey(userId: string): string {
    return `profile:emailcode:cooldown:${userId}`;
  }

  async get(userId: string) {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true, email: true, name: true, realName: true, wechatId: true,
        alipayAccount: true, phone: true, phoneVerifiedAt: true, emailVerifiedAt: true,
      },
    });
    return { ...u, phoneVerificationAvailable: false };
  }

  async update(userId: string, dto: UpdateProfileDto) {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        name: dto.name ?? undefined,
        realName: dto.realName ?? undefined,
        wechatId: dto.wechatId ?? undefined,
        alipayAccount: dto.alipayAccount ?? undefined,
        phone: dto.phone ?? undefined,
      },
    });
    return this.get(userId);
  }

  async sendEmailCode(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.emailVerifiedAt) throw new BadRequestException('邮箱已验证，无需重复验证');
    const locked = await this.redis.client.set(this.cooldownKey(userId), '1', 'EX', RESEND_COOLDOWN_SECONDS, 'NX');
    if (!locked) throw new BadRequestException('发送过于频繁，请 60 秒后再试');

    const code = String(randomInt(100000, 1000000));
    await this.redis.client.set(this.codeKey(userId), code, 'EX', CODE_TTL_SECONDS);

    const smtp = await resolveSmtpConfig(this.prisma);
    if (this.mailer.isLive(smtp)) {
      try {
        await this.mailer.send(user.email, 'SupplyBridge 邮箱验证码', `您的邮箱验证码为 ${code}，10 分钟内有效。如非本人操作请忽略。`, smtp);
      } catch (e) {
        await this.redis.client.del(this.cooldownKey(userId));
        throw new BadRequestException(`邮件发送失败：${e instanceof Error ? e.message : String(e)}`);
      }
      return { delivered: true, offlineCode: null };
    }
    // 离线模式：未配置 SMTP，如实返回验证码供自用部署完成验证流程
    return { delivered: false, offlineCode: code };
  }

  async verifyEmail(userId: string, code: string) {
    const expected = await this.redis.client.get(this.codeKey(userId));
    if (!expected || expected !== code.trim()) throw new BadRequestException('验证码错误或已过期');
    await this.prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
    await this.redis.client.del(this.codeKey(userId));
    return this.get(userId);
  }
}