// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import nodemailer from 'nodemailer';

export interface SmtpConfig {
  host: string;
  port: number;
  user?: string | null;
  pass?: string | null;
  from?: string | null;
}

/** SMTP 邮件发送（邮箱验证码/平台邮件用）。
 *  优先使用超管在后台配置的系统邮箱（DB），未配置时回退 .env 的 SMTP_*；
 *  两者都没有则为离线模式（与通知/物流的 OFFLINE 哲学一致），由调用方如实标注。 */
@Injectable()
export class MailerService {
  isLive(cfg?: SmtpConfig | null): boolean {
    return Boolean(cfg?.host || process.env.SMTP_HOST);
  }

  async send(to: string, subject: string, text: string, cfg?: SmtpConfig | null): Promise<void> {
    const host = cfg?.host || process.env.SMTP_HOST;
    const port = cfg?.host ? cfg.port : Number(process.env.SMTP_PORT ?? 465);
    const user = cfg?.host ? (cfg.user ?? undefined) : process.env.SMTP_USER;
    const pass = cfg?.host ? (cfg.pass ?? undefined) : process.env.SMTP_PASS;
    const from = (cfg?.host ? cfg.from : null) || process.env.SMTP_FROM || user;
    const transport = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: user ? { user, pass: pass ?? '' } : undefined,
    });
    await transport.sendMail({ from, to, subject, text });
  }
}