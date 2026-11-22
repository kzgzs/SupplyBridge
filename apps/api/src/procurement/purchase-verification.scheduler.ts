// SupplyBridge (c) 2026 www.djkz.top | 开发者: 微信 XTZDDJ / QQ 248197309 / admin@djkz.top
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PurchaseVerificationService } from './purchase-verification.service';

@Injectable()
export class PurchaseVerificationScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PurchaseVerificationScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly verification: PurchaseVerificationService) {}

  async runOnce(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.verification.scanUnconfirmed();
    } catch (error) {
      this.logger.warn(error instanceof Error ? error.message : String(error));
    } finally {
      this.running = false;
    }
  }

  onModuleInit(): void {
    if (process.env.PURCHASE_RECONCILIATION_ENABLED === 'false') return;
    this.timer = setInterval(() => {
      this.runOnce().catch((e) => this.logger.warn(e instanceof Error ? e.message : String(e)));
    }, PurchaseVerificationService.intervalMs());
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }
}
