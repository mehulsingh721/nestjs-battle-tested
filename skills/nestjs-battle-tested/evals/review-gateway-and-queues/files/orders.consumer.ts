import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';

interface ChargeJob {
  orderId: string;
}

@Processor('orders')
export class OrdersConsumer extends WorkerHost {
  // Enqueued elsewhere with: queue.add('charge', { orderId }, { attempts: 5, backoff: { type: 'exponential', delay: 1000 } })
  async process(job: Job<ChargeJob>): Promise<void> {
    await this.charge(job.data.orderId);
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<ChargeJob>, error: Error): Promise<void> {
    await this.markOrderFailed(job.data.orderId, error.message);
    await this.pageOnCall(`Order ${job.data.orderId} failed to charge`);
  }

  private async charge(_orderId: string): Promise<void> {}
  private async markOrderFailed(_orderId: string, _reason: string): Promise<void> {}
  private async pageOnCall(_message: string): Promise<void> {}
}
