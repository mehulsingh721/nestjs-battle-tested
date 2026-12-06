import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { PrismaService } from '@acme/db';
import { CacheService } from '@acme/cache';
import type { OrderCreate, OrderView } from '@acme/contracts';

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    @InjectQueue('emails') private readonly emails: Queue,
  ) {}

  async create(input: OrderCreate): Promise<OrderView> {
    const order = await this.prisma.$transaction(async (tx) => {
      return tx.order.create({ data: { customerId: input.customerId, total: input.total } });
    });
    await this.emails.add('order-confirmation', { orderId: order.id });
    return { ...order, createdAt: order.createdAt.toISOString() };
  }

  async listForCustomer(customerId: string): Promise<OrderView[]> {
    const customer = await this.cache.getOrSet(
      `customer:${customerId}`,
      customerSchema,
      () => this.prisma.user.findUniqueOrThrow({ where: { id: customerId } }),
      300000,
    );
    const orders = await this.prisma.order.findMany({
      where: { customerId },
      take: 50,
    });
    const region = process.env.DEFAULT_REGION ?? 'us';
    return orders.map((o) => ({ ...o, customerName: customer.name, region, createdAt: o.createdAt.toISOString() }));
  }
}
