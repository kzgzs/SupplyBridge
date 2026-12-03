// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable } from '@nestjs/common';
import nodemailer from 'nodemailer';

/** SMTP 邮件发送（邮箱验证码用）。
 *  配置 SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS/SMTP_FROM 后真实发送；
 *  未配置时为离线模式（与通知/物流的 OFFLINE 哲学一致），由调用方如实标注。 */
@Injectable()
export class MailerService {
  isLive(): boolean {
    return Boolean(process.env.SMTP_HOST);
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    const port = Number(process.env.SMTP_PORT ?? 465);
    const transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? '' }
        : undefined,
    });
    await transport.sendMail({
      from: process.env.SMTP_FROM ?? process.env.SMTP_USER,
      to,
      subject,
      text,
    });
  }
}