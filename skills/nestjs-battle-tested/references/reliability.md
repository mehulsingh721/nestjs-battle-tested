# Reliability: the transactional outbox and idempotency keys

Two failures every service hits once it does real work:
- **A write and a message can disagree.** The row commits but the job or event never goes out, or the message goes out and the transaction rolls back. This is the *dual-write* problem.
- **A retry does the work twice.** A client retries after a timeout, a gRPC deadline passes while the owner is still writing, or a broker redelivers. Without a key, each retry creates a second order or a second charge.

NestJS ships a package for each: [`@nestjs/outbox`](https://docs.nestjs.com/reliability/outbox) and [`@nestjs/idempotency`](https://docs.nestjs.com/reliability/idempotency). Read those pages for the full API. This file covers how they fit this stack. Check both against your installed versions, because they're new.

## Contents
1. The rules
2. Where this stack loses or repeats work without them
3. The outbox: setup with Prisma
4. Writing: `outbox.add(tx, …)` in the business transaction
5. Delivering: to a BullMQ job, to another service
6. Consuming: inboxes and idempotent handlers
7. Idempotency keys: the gateway, the RPC, the owner
8. Operating them
9. When you don't need them
10. Checklist

## 1. The rules

1. **A database write that must cause a job, an event or a message goes through the outbox.** Add the message with `outbox.add(tx, …)` *inside* the same transaction as the write. The relay publishes it after commit, so the two can never disagree. Never `await queue.add(…)` or `emit(…)` after `commit()` and hope.
2. **Every outbox consumer is idempotent.** Delivery is *at least once*. Use the consumer's inbox, a job id equal to the message id, or a unique key the owner enforces.
3. **Every request that creates, charges or triggers paid work carries an idempotency key.** At the gateway that's `@Idempotent({ required: true })` with the `Idempotency-Key` header. The key travels in the RPC request, and the owner enforces it with a unique constraint.
4. **Redis pub/sub stays best-effort.** It's for control-plane signals that are fine to miss (a cache bust, a config flip). Anything that must not be lost goes through the outbox to a BullMQ queue, or to a durable broker.
5. **Use one transaction per business write, and keep it short.** Do the work, add the messages and commit. Call `outbox.notify()` and invalidate caches *after* the commit.

## 2. Where this stack loses or repeats work without them

| Path | What goes wrong | Fix |
|---|---|---|
| `await tx.commit(); await queue.enqueue(job)` | A crash or Redis blip between the two loses the job forever | §4–5: the outbox, delivered to the queue |
| `await queue.enqueue(job); await tx.commit()` | The job runs against a row that was rolled back | same |
| `emitScoped(event)` over Redis pub/sub | At most once: a subscriber that's restarting misses it | §5: durable delivery |
| gRPC `orders.create` retried after its deadline | The first call was still writing, so now there are two orders | §7: the idempotency key, enforced by the owner |
| The client retries `POST /orders` after a dropped response | A duplicate order, or a duplicate charge | §7: `@Idempotent` at the gateway |
| BullMQ retries a job that half-finished | The side effects happen twice | Idempotent jobs (`transports.md` §8), plus §6 |

## 3. The outbox: setup with Prisma

```ts
// apps/orders/src/orders.module.ts (or the app's root module)
import { OutboxModule, OutboxStorage } from '@nestjs/outbox';
import { fromPrisma, PostgresOutboxStore } from '@nestjs/outbox/postgres';

@Module({
  imports: [
    OutboxModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: AppConfig) => ({
        relay: {
          // OUTBOX_RELAY is declared in the env schema (config.md); 'off' makes an API-only instance.
          enabled: config.get('OUTBOX_RELAY', { infer: true }) !== 'off',
          pollInterval: '1s',
          lease: '30s',
          publishTimeout: '10s',
        },
        retry: { attempts: outboxConstants.attempts, backoff: { delay: '1s', maxDelay: '1m' } },
      }),
    }),
  ],
  providers: [
    {
      // Messages, dead letters and inboxes live in your database, in their own schema (nest_outbox).
      provide: PostgresOutboxStore,
      inject: [PrismaService, OutboxStorage],
      useFactory: (prisma: PrismaService, storage: OutboxStorage) =>
        new PostgresOutboxStore({ executor: fromPrisma(prisma) }, storage),
    },
  ],
})
export class OrdersModule {}
```

- **Without a registered store, the outbox falls back to memory.** That isn't durable and can't join your transaction, and the package refuses to start that way when `NODE_ENV=production`. Always register the Postgres store.
- **Its tables need migrating, in the same step as yours.** Make the `db:deploy` script run both: `prisma migrate deploy && npx @nestjs/outbox migrate`. The compose `migrate` one-shot and every deploy then apply both with one command (the CLI reads `DATABASE_URL` and needs `pg` installed). Run `npx @nestjs/outbox status` in CI, which exits 1 while the schema is behind. Automatic migration is off in production by design.
- **Pass the interactive transaction client.** `fromPrisma(prisma)` executes on the client that `prisma.$transaction(async (tx) => …)` hands its callback. The array form, `$transaction([a, b])`, can't include an `outbox.add()`. Prisma's interactive transactions have their own wait and timeout defaults; `fromPrisma` takes a second argument to change them, and long transactions are a smell anyway.
- **Postgres stays at `READ COMMITTED`,** which the store checks at startup.

## 4. Writing: `outbox.add(tx, …)` in the business transaction

```ts
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Prisma.TransactionClient>,
    private readonly cache: CacheService,
  ) {}

  async place(input: OrderCreate): Promise<OrderView> {
    const order = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.create({ data: toOrderRow(input) });
      // Commits or rolls back with the order. Pass tx, never this.prisma.
      await this.outbox.add(tx, {
        topic: outboxConstants.topics.orderPlaced,
        key: order.id,
        payload: orderPlacedEvent.parse(toOrderPlaced(order)),
      });
      return order;
    });

    this.outbox.notify(); // publish now instead of at the next poll
    await this.invalidateOrder(order); // caching.md §5: after commit
    return toOrderView(order);
  }
}
```

- **Topics are wire strings,** so they live in `libs/constants` (`outboxConstants.topics`). Renaming the field is free; changing the string isn't.
- **Payloads are contract types,** parsed with a zod schema from `libs/contracts` before they're added. Version them (`order.placed` v1, then add optional fields), because a message can sit in the table across a deploy.
- **Set `key`** (usually the entity id) when order matters per entity. Keyed messages publish one at a time in commit order. A message that keeps failing holds back later messages with the same key until it's dead-lettered.
- **Passing `this.prisma` instead of `tx` throws** (`OutboxTransactionRequiredError`). That's the guard working.

## 5. Delivering

The relay routes each message to exactly one transport. The built-in `local` transport runs `@OnOutboxMessage()` handlers in the same app; `ClientProxyTransport` publishes through a Nest `ClientProxy`.

**To a BullMQ job (the common case).** A local handler turns the message into a job, with the **message id as the job id**. A redelivered message collapses onto the same job instead of enqueuing a second one:

```ts
@Injectable()
export class OrderEventsHandler {
  constructor(private readonly queue: QueueService) {}

  @OnOutboxMessage(outboxConstants.topics.orderPlaced, { consumer: 'orders.enqueue-fulfilment' })
  async enqueueFulfilment(payload: unknown, ctx: OutboxHandlerContext): Promise<void> {
    const event = orderPlacedEvent.parse(payload);
    await this.queue.enqueue(
      fulfilOrderJob,
      { organizationId: event.organizationId, correlationId: ctx.message.id, orderId: event.orderId },
      { idempotencyKey: `outbox:${ctx.message.id}` },
    );
  }
}
```

- **The job's retention is your dedupe window.** BullMQ refuses a job id it still holds, so keep `removeOnComplete` longer than the outbox's longest redelivery (`transports.md` §8).
- **This works across services too.** The handler can enqueue onto *another* service's queue (both share Redis). The job is durable, retried, and processed by that service's consumer. This is the default way to tell another service "this happened".
- **Don't use `ClientProxyTransport` over Redis pub/sub or TCP for events that must not be lost.** There, "published" only means the bytes left the process. If you need a broker, use one with delivery guarantees: RabbitMQ with publisher confirms, NATS JetStream or Kafka. Record that choice in `DECISIONS.md`.
- **BullMQ can't be the outbox itself.** Its `add()` runs on its own connection, outside your transaction, which is exactly why the outbox comes first and the job second.

## 6. Consuming: inboxes and idempotent handlers

- **`@OnOutboxMessage` handlers have an inbox by default.** It skips a message id that consumer has already handled. `consumer` is required, and it must never change: renaming it re-runs everything.
- **When the handler writes to the same database,** record the inbox row in the handler's own transaction, so the write and the "done" mark commit together:
  ```ts
  @OnOutboxMessage(outboxConstants.topics.orderPlaced, { consumer: 'inventory.reserve-stock' })
  async reserve(payload: unknown, ctx: OutboxHandlerContext<Prisma.TransactionClient>): Promise<void> {
    const event = orderPlacedEvent.parse(payload);
    await this.prisma.$transaction(async (tx) => {
      await ctx.processInTransaction(tx, async () => {
        await this.stock.reserve(tx, event.lines); // throws NonRetryableMessageError when stock is short
      });
    });
  }
  ```
- **Outside a handler** (for example in a job processor), use `OutboxInbox.process(consumer, id, work)` for external side effects, or `OutboxInbox.processInTransaction(tx, consumer, id, work)` for same-database writes. Both report `duplicate` and `result`.
- **Failures:** throw `NonRetryableMessageError` when retrying can't help (bad data, business rule). That dead-letters the message immediately instead of burning the retry budget.
- **Handlers honor `ctx.signal`,** passing it to `fetch()` and the like, and finish within `publishTimeout`.
- **BullMQ jobs fed by the outbox** are already idempotent by job id. Their *side effects* still follow `transports.md` §8: upserts, claimed rows, check-then-act.

## 7. Idempotency keys: the gateway, the RPC, the owner

**At the gateway (HTTP).** Use `@nestjs/idempotency`. The client sends `Idempotency-Key`. The first request runs; later requests with the same key replay the stored response.

```ts
// apps/api/src/api.module.ts
IdempotencyModule.forRoot({
  // Runs after guards, so req.user is set. Keys never collide across users.
  scope: (req: { user?: SessionUser }) => req.user?.id,
}),
// plus one store you write: see "The store" below
```

**The store is yours to write.** `@nestjs/idempotency` ships only an in-memory store (refused in production), the `IdempotencyStore` contract and a contract test suite (`idempotencyStoreContract` from `@nestjs/idempotency/testing`). There's no `@nestjs/idempotency/redis` or `/postgres` to import, so don't invent one. Write a small class from the docs' examples and register it from its constructor:

```ts
// apps/api/src/idempotency/redis-idempotency.store.ts: implements acquire, complete, release, extend
@Injectable()
export class RedisIdempotencyStore implements IdempotencyStore {
  constructor(@Inject(REDIS) private readonly redis: Redis, storage: IdempotencyStorage) {
    storage.registerSource(this); // one store per app; a second registration throws
  }
  // acquire/complete/release/extend: atomic Lua scripts, as in the docs' Redis example
}
```

- **Redis store:** give it its own key prefix (the docs use `idem:`; add the app, `idem:api:`), and run it on a Redis with `noeviction`. An evicted record silently lets a retry run again. Records expire by their own TTL.
- **Postgres store:** a table keyed by a hash of the key, with an index on the expiry. Prune expired rows from a scheduled job.
- **Either way,** run `idempotencyStoreContract` against it in a spec. It checks atomicity under concurrent callers, which is the whole point.

```ts
@Post()
@Roles('member')
@Idempotent({ required: true })
create(@Body() dto: OrderCreateDto, @Headers('idempotency-key') key: string): Promise<OrderView> {
  return sendScoped(this.orders, orderPatterns.create, { ...dto, idempotencyKey: key });
}
```

| The client sends… | The gateway answers |
|---|---|
| No key on a `required: true` route | 400 `IDEMPOTENCY_KEY_REQUIRED`, before the handler runs |
| The same key while the first request is still running | 409 `IDEMPOTENCY_KEY_IN_USE`, with `Retry-After` |
| The same key after it completed | The stored status and body, with `Idempotent-Replayed: true`; the handler doesn't run |
| The same key with a different body or URL | 422 `IDEMPOTENCY_KEY_REUSED` (a client bug) |
| A retry after a 5xx | Runs again: errors of 500 and up aren't stored, so the key is released |

- **The store must be durable and shared by every replica.** The in-memory store is refused in production. One store per app.
- **Put it on routes that create, charge, send or start paid work:** `POST` creates and action endpoints (`/orders/:id/pay`). Not on `GET`s, and not on naturally idempotent `PUT`s.
- **Size `ttl`** (default 24h) longer than the client's retry window.

**Across the RPC (the owner enforces it).** The gateway's lock covers the HTTP request, but a gRPC deadline can still expire while the owner is mid-write, and the caller (a job, another service) may retry. So the key goes **into the `MessageDef` request**, and the owner makes the write itself idempotent:

```ts
// libs/contracts: the request carries the key
export const orderCreate = z.object({ customerId: z.string(), lines: orderLines, idempotencyKey: z.string().min(1).max(255) });
```

```prisma
model Order {
  id             String @id @default(uuid())
  idempotencyKey String @unique   // or @@unique([customerId, idempotencyKey]) to scope per caller
  // …
}
```

```ts
async create(input: OrderCreate): Promise<OrderView> {
  try {
    return await this.place(input); // §4: writes the order and its outbox message in one transaction
  } catch (error) {
    if (!isUniqueViolation(error, 'idempotencyKey')) throw error;
    // A retry of a write that already committed: answer with what the first call created.
    const existing = await this.prisma.order.findUniqueOrThrow({ where: { idempotencyKey: input.idempotencyKey } });
    return toOrderView(existing);
  }
}
```

- **The unique constraint is the guard,** because it holds even when two retries race. A "check, then insert" without the constraint doesn't.
- **Keys that callers generate inside the system** (a job retrying an RPC) are derived deterministically from what they're doing: `job:${job.id}` or `outbox:${messageId}`. Never a fresh UUID per attempt.
- **Message handlers** (`@EventPattern`) can use `@Idempotent({ required: true, keyFrom: { payload: 'eventId' } })` instead. Size its `ttl` (days) to how late a broker can redeliver.

## 8. Operating them

- **Shutdown:** `app.enableShutdownHooks()`. On SIGTERM, the relay stops claiming, waits for in-flight publishes up to `publishTimeout`, and releases the leases it hasn't started.
- **Instances:** every replica's relay can run safely, since claims use leases and `SKIP LOCKED`. Set `OUTBOX_RELAY=off` on API-only replicas if you want the relay on workers only.
- **Watch it:** `relay.stats()` returns `lagMs`, `deadLetters` and pending counts, and `OutboxEvents` emits `published`, `retry-scheduled`, `dead-lettered` and `lease-lost`. Alert on `lagMs` and `deadLetters`.
- **Dead letters:** `OutboxDeadLetters` lists, requeues and purges them. The package mounts no HTTP routes; if you add an admin endpoint, put it behind an owner-only guard.
- **Pruning:** nothing prunes inboxes for you. Prune the inbox from a scheduled job, with a window longer than any redelivery (requeues included). Idempotency records expire by TTL; a Postgres store also needs a scheduled prune.
- **Retry budget:** the package default is generous (about 20 attempts over roughly an hour). Size `retry.attempts` to how long a downstream outage may last before a human should look.

## 9. When you don't need them

Record each exception in `DECISIONS.md`:
- **A message that's fine to lose or regenerate:** a cache bust, a "something changed" ping, a metric. Redis pub/sub is fine.
- **Work a scheduled job reconciles anyway,** for example a nightly sync that recomputes from the source of truth.
- **Reads and naturally idempotent writes** (`PUT` replacing a whole resource, an upsert keyed by a natural id) need no idempotency key.
- **A single write with no follow-up message** needs no outbox.

## 10. Checklist

- [ ] Every write that must cause a job, event or message adds it with `outbox.add(tx, …)` in the same transaction, then calls `notify()` after commit
- [ ] Outbox messages reach BullMQ through a handler that uses the message id as the job id; job retention outlasts redelivery
- [ ] No must-not-lose event travels over Redis pub/sub or TCP
- [ ] Every create, charge or paid-work route has `@Idempotent({ required: true })`; the key is forwarded in the RPC request and enforced by a unique constraint in the owner
- [ ] Outbox and idempotency stores are durable (Postgres or Redis), never in memory; outbox migrations run at deploy, and `status` runs in CI
- [ ] Consumers have stable `consumer` names; inboxes are pruned on a schedule; `lagMs` and dead letters are alerted on
