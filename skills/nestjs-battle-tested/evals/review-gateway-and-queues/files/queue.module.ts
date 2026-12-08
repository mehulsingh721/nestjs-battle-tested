import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { OrdersConsumer } from './orders.consumer';

@Module({
  imports: [
    BullModule.forRoot({ connection: { host: 'redis', port: 6379 } }),
    BullModule.registerQueue({ name: 'orders' }),
  ],
  providers: [OrdersConsumer],
})
export class QueueModule {}
