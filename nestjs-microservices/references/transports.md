# Transports: gRPC, Redis events, BullMQ

## Contents
1. Which transport
1a. Fetching data another service owns (request/response)
2. The contract registry (`MessageDef`)
3. Generated protos
4. Server side: `@Handles` + `answer()`
5. Client side: `sendScoped()`
6. Errors across the wire
7. Events over Redis pub/sub
8. Jobs: `defineJob`, `QueueService`, `withJobScope`
9. Shutdown and health

Where the code lives: `libs/contracts/src/{transport,proto,handles.decorator,json-reply.interceptor,jobs}.ts`, `libs/contracts/src/messaging/{define.ts,patterns/}`, `libs/contracts/src/filters/`, `libs/<tenancy-or-rpc>/src/service-client.ts`, `libs/queue/src/` and `scripts/sync-grpc-proto.ts`. The excerpts below are enough to write each of them.

## 1. Which transport

| Need | Transport |
|---|---|
| Ask another app something and wait for the answer | gRPC (`MessageDef`) |
| A long answer a person watches arrive | gRPC server stream (`StreamDef`) |
| Tell every replica that something changed (cache bust, config flip) | Redis pub/sub (`EventDef`) |
| Work that must survive a restart, retry, wait, be rate-limited, or that spends money | BullMQ (`JobDef`) |
| Auth, tenancy, cost recording, entitlements | A shared lib, called in-process, never over the network |

Why paid work isn't RPC: an RPC has a deadline. When it passes, the caller retries, but the callee is still working and still billing. The one exception is a call bounded by its gRPC deadline, made from *inside* a job: the job owns the retry, and the callee records its own cost.

LiveKit, WebSockets and the like carry one person's live session between their browser and one service. They are not a third transport between services.

**gRPC is the default, not a law.** It gives you a schema at the wire, deadlines, standard health checks, round-robin across replicas and server streaming, which is why it's the default for request/response. Another transport is fine when the circumstances call for it. Record the choice in `DECISIONS.md` with what would make it wrong. Typical reasons:
- **A small stack, or a prototype.** Two or three apps on one host, where the proto pipeline costs more than it saves. Nest's TCP transport is acceptable *if* the same `MessageDef` registry, parsing at both ends, deadlines and error mapping still apply. Only the wire changes; the discipline stays.
- **You need broker semantics** for request/response: competing consumers with a queue group (NATS) or a broker's delivery guarantees (RabbitMQ). If the work must survive a restart, it's a job, not RPC.
- **A peer you don't control** that only speaks HTTP or a message bus. Wrap it in an adapter at the edge.

Whatever the transport, these properties don't change: typed contracts with zod at both ends, a deadline on every call, refusals mapped to HTTP statuses, and one client helper (`sendScoped`) that every call goes through.

## 1a. Fetching data another service owns

Each service owns its data: its tables, its cache keys and its invariants. Other services get that data by **asking the owner**, never by reading the owner's tables.

```ts
// competitions needs a user's profile, which users owns:
const profile = await sendScoped(this.usersClient, userPatterns.getProfile, { userId: dto.creatorId });
```

**Why the owner must be asked:**
- **Its cache stays correct.** The owner caches its reads and invalidates on its writes (`caching.md`). A service that writes the owner's table directly leaves the owner serving stale data until the TTL runs out. A direct reader skips the cache, so it gets none of the benefit and adds database load.
- **Its invariants hold.** Validation, derived fields, audit rows and side effects live in the owner's write path. A direct `UPDATE` from another service skips all of them.
- **The contract is the boundary.** The owner can change its schema freely as long as its `MessageDef`s keep their shape. A direct query from another app is a hidden contract that breaks on the next migration.

**How:**
- **Reads:** a `MessageDef` on the owner that returns the contract view the caller needs (`users.getProfile`, `users.getMany` for batches). The owner answers from its cache (`getOrSet`). **Callers don't cache the answer.**
- **Batch the N+1.** A caller that needs 50 users makes one `getMany({ ids })` call, not 50 `get` calls. The owner caches per id and fetches only the misses.
- **Writes:** call the owner's write RPC, which writes, invalidates and returns. Or, if the change can wait or must be retried, enqueue a job on the owner's queue.
- **Side-effect fan-out** (update analytics, notify, award points after an action) should not be a chain of synchronous RPCs in the request path. Add an outbox message in the write's transaction and let it become jobs (`reliability.md`), so a slow analytics service can't fail a user's action and a crash can't drop the follow-up.
- **Write RPCs carry an idempotency key** in their request, and the owner enforces it with a unique constraint, because a caller retrying after a deadline can't know whether the first call committed (`reliability.md` §7).
- **Every call has a deadline** (`sendScoped` sets one from `def.timeoutMs`), and the caller decides how to degrade when it fails: show partial data, use a default, or answer 503. A call without a deadline hangs its caller when the peer stalls.

**Exceptions, decided case by case and recorded in `DECISIONS.md`:**
- **Reporting and analytics** that join across domains at volume may read a **read-only replica or a reporting view**, never the primary tables, and never with writes. Better still, build a read model: the reporting service keeps its own copy, fed by the owners' events.
- **Hot-path latency.** When a per-request RPC is measurably too slow, keep a local read model fed by the owner's events, with a known staleness bound. Don't read the owner's tables.
- **Migrations and backfills** run by an operator may touch several domains' tables in one script, with each owner's invalidation run afterwards.
- A shared Prisma schema makes direct access *possible*, and that's exactly why the rule needs stating. If you want it enforced, give each app a database role that can only write its own tables, or use a lint rule that bans `prisma.<otherModel>` outside the owning app.

## 2. The contract registry

Every request/response is a typed constant carrying both schemas, so "validate on both ends" is a property of the definition, not something each call site has to remember.

```ts
// libs/contracts/src/messaging/define.ts
export interface MessageDef<Req extends z.ZodTypeAny = z.ZodTypeAny, Res extends z.ZodTypeAny = z.ZodTypeAny> {
  /** The app that answers it: its gRPC service. */
  app: ServerApp;
  /** The contract's identity. Its rpc name derives from it: changing it breaks the wire. */
  pattern: string;
  request: Req;
  response: Res;
  /** How long a sender waits; sendScoped's default when absent. */
  timeoutMs?: number;
}
export const defineMessage = <Req extends z.ZodTypeAny, Res extends z.ZodTypeAny>(
  def: MessageDef<Req, Res>,
): MessageDef<Req, Res> => def;

export interface StreamDef<Req, Res, Partial> extends MessageDef<Req, Res> { partial: Partial }
export interface EventDef<Payload extends z.ZodTypeAny = z.ZodTypeAny> { pattern: string; payload: Payload }
```

```ts
// libs/contracts/src/messaging/patterns/orders.patterns.ts
export const orderPatterns = {
  create: defineMessage({ app: 'orders', pattern: 'orders.create', request: orderCreate, response: orderView }),
  get: defineMessage({ app: 'orders', pattern: 'orders.get', request: idRequest, response: orderView }),
};
```

`patterns/index.ts` collects them into `messagePatterns = { orders: orderPatterns, … }`. `messageDefs()` flattens that object, and both the proto renderer and the tests read it.

## 3. Generated protos

There is one derivation of names: `orders.create` becomes package `<scope>.orders`, service `OrdersService`, rpc `OrdersCreate`. Every rpc carries the same message, so zod stays the only schema:

```proto
// Generated from the contract registry by `pnpm proto:sync`. Do not edit.
syntax = "proto3";
package acme.orders;
message JsonMessage { string body = 1; }
service OrdersService {
  rpc OrdersCreate (JsonMessage) returns (JsonMessage); // orders.create
}
```

```ts
// libs/contracts/src/proto.ts
const pascal = (name: string): string =>
  name.split(/[.-]/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');

/** The one derivation of gRPC names: decorator, client and .proto all read it. */
export function grpcService(app: ServerApp): { package: string; service: string } {
  return { package: `${messagingConstants.protoPackage}.${app}`, service: `${pascal(app)}Service` };
}
export function grpcRoute(def: Pick<MessageDef, 'app' | 'pattern'>): GrpcRoute {
  return { ...grpcService(def.app), rpc: pascal(def.pattern) };
}
export function messageDefs(): MessageDef[] {
  return Object.values(messagePatterns).flatMap((group) => Object.values(group));
}

export function renderProto(app: ServerApp): string {
  const rpcs = messageDefs()
    .filter((def) => def.app === app)
    .map((def) => ({ pattern: def.pattern, rpc: grpcRoute(def).rpc, reply: isStreamDef(def) ? 'stream JsonMessage' : 'JsonMessage' }))
    .sort((a, b) => (a.rpc < b.rpc ? -1 : 1)); // ordinal: same output in every locale
  const seen = new Map<string, string>();
  for (const { pattern, rpc } of rpcs) {
    const clash = seen.get(rpc);
    if (clash) throw new Error(`${pattern} and ${clash} are both rpc ${rpc}.`);
    if (!/^[A-Z][A-Za-z0-9]*$/.test(rpc)) throw new Error(`${pattern} makes no valid rpc name (${rpc}).`);
    seen.set(rpc, pattern);
  }
  const { package: pkg, service } = grpcService(app);
  return [
    '// Generated from the contract registry by `pnpm proto:sync`. Do not edit.',
    'syntax = "proto3";', '', `package ${pkg};`, '',
    'message JsonMessage {', '  string body = 1;', '}', '',
    `service ${service} {`,
    ...rpcs.map(({ pattern, rpc, reply }) => `  rpc ${rpc} (JsonMessage) returns (${reply}); // ${pattern}`),
    '}', '',
  ].join('\n');
}
```

```ts
// libs/contracts/src/transport.ts — the app's proto, refused when stale.
// Only an rpc the proto declares gets a handler bound, so a stale file drops one silently.
export function grpcProtoPath(app: ServerApp): string {
  const file = `${app}.proto`;
  const path = [join(__dirname, 'proto', file), join(__dirname, '..', 'proto', file)]
    .find((candidate) => existsSync(candidate));
  if (!path) throw new Error(`No ${file} near ${__dirname}: run \`pnpm proto:sync\`.`);
  if (readFileSync(path, 'utf8').replace(/\r\n/g, '\n') !== renderProto(app)) {
    throw new Error(`${path} is stale: run \`pnpm proto:sync\` and rebuild.`);
  }
  return path;
}

/** Every rpc's request and reply: the contract's own JSON, so zod stays the only schema. */
export const jsonMessage = z.object({ body: z.string().optional() });
export type JsonMessage = z.infer<typeof jsonMessage>;
export const encodeJson = (value: unknown): JsonMessage => ({ body: JSON.stringify(value) });
/** Reads a wire message's JSON; non-JSON becomes a zod issue, not a throw. */
export const jsonBody = jsonMessage.transform((msg, ctx) => {
  if (msg.body === undefined) return undefined;
  try { return JSON.parse(msg.body) as unknown; }
  catch { ctx.addIssue({ code: 'custom', message: 'body is not JSON' }); return z.NEVER; }
});
```

```ts
// scripts/sync-grpc-proto.ts — `pnpm proto:sync`; the output is committed.
const dir = join(__dirname, '..', 'libs', 'contracts', 'proto');
mkdirSync(dir, { recursive: true });
for (const app of messagingEnums.servers) {
  writeFileSync(join(dir, `${app}.proto`), renderProto(app));
}
```

`nest-cli.json` copies the protos into each app's `dist/apps/<app>/proto` as an asset:

```json
"orders": { "compilerOptions": { "assets": [
  { "include": "../../../libs/contracts/proto/*.proto", "outDir": "dist/apps/orders/proto", "watchAssets": true }
] } }
```

### Why every rpc carries `JsonMessage`, and when to switch

This is a deliberate trade-off. Every rpc takes and returns `JsonMessage { body }`, a JSON string, and zod validates both ends. You keep **one** schema language: the same zod schema types the gateway's DTO, the RPC, the cache and the job payload, and the `.proto` files are generated from it, so they can't drift.

What you give up, compared with typed protobuf messages:
- **Typed messages for other languages.** A Go or Python service can call the rpc, but it sees a string, not generated types.
- **Binary encoding.** Payloads are JSON text, larger and slower to encode than protobuf.
- **Protobuf's field evolution.** Compatibility comes from the expand-then-contract rule on the zod schemas, not from field numbers.

Keep `JsonMessage` while every service is TypeScript and the payloads are small (most backends). **Switch a service to hand-written `.proto` messages** when one of these becomes true, and record it in `DECISIONS.md`:
- a service in another language must call it with real types
- measured payload size or encoding time matters (high-throughput or bulk rpcs)
- it's a public or partner-facing gRPC API, where the `.proto` *is* the contract

To switch one service: write its `.proto` with real messages, generate TypeScript types from it (for example with `ts-proto`), and point that service's `MessageDef`s at the generated types. Keep zod at the edges that still take JSON (the gateway DTOs). The other services keep `JsonMessage`; the two styles coexist per service.

Transport factories (`libs/contracts/src/transport.ts`):

```ts
export function grpcServer(app: ServerApp): GrpcTransport {
  const { package: pkg, service } = grpcService(app);
  return {
    transport: Transport.GRPC,
    options: {
      package: pkg,
      protoPath: [healthProtoPath, grpcProtoPath(app)],   // grpc-health-check's proto too
      url: `${messagingConstants.bindHost}:${grpcAddress(app).port}`,
      gracefulShutdown: true,
      onLoadPackageDefinition: (_def, server: Server) => {
        new HealthImplementation({ '': 'SERVING', [`${pkg}.${service}`]: 'SERVING' }).addToServer(server);
      },
    },
  };
}

export function grpcClient(app: ServerApp): GrpcTransport {
  const { host, port } = grpcAddress(app);
  return {
    transport: Transport.GRPC,
    options: {
      package: grpcService(app).package,
      protoPath: grpcProtoPath(app),
      url: `dns:///${host}:${port}`,        // dns:/// so round-robin sees every replica
      channelOptions: {
        'grpc.service_config': messagingConstants.serviceConfig, // round_robin + retry policy
        'grpc.max_reconnect_backoff_ms': messagingConstants.maxReconnectBackoffMs,
      },
    },
  };
}
```

## 4. Server side

```ts
// libs/contracts/src/handles.decorator.ts
export const Handles = (def: Pick<MessageDef, 'app' | 'pattern'>): MethodDecorator => {
  const { service, rpc } = grpcRoute(def);
  return applyDecorators(
    GrpcMethod(service, rpc),
    UseInterceptors(JsonReplyInterceptor),     // encodes the answer as JsonMessage
    UseFilters(HttpToGrpcExceptionFilter),     // HttpException → gRPC error carrying the body
  );
};
```

The filter and interceptor are bound per handler, never globally, so no app can boot a gRPC handler that forgets them, and in a hybrid app the HTTP replies are never encoded.

```ts
@Controller()
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Handles(orderPatterns.create)
  create(@Payload() payload: unknown): Promise<OrderView> {
    return answer(orderPatterns.create, payload, (input) => this.orders.create(input));
  }
}
```

```ts
/** The handler's half of sendScoped. A request that fails is the sender's 400;
 *  an answer that fails is this app's bug, and the filter makes it a 500. */
export async function answer<Req extends z.ZodTypeAny, Res extends z.ZodTypeAny>(
  def: MessageDef<Req, Res>,
  payload: unknown,
  handle: (request: z.infer<Req>) => Promise<z.input<Res>>,
): Promise<z.infer<Res>> {
  const request = jsonBody.pipe(def.request).safeParse(payload);
  if (!request.success) throw new BadRequestException(z.treeifyError(request.error));
  return def.response.parse(await handle(request.data));
}

@Injectable()
export class JsonReplyInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler<unknown>): Observable<JsonMessage> {
    return next.handle().pipe(map(encodeJson));
  }
}
```

The worker trusts nothing that `api` already checked. In a multi-tenant app, an envelope guard (global on the worker) verifies the signed scope from the metadata, and a `TenantContextInterceptor` runs the handler inside that scope.

## 5. Client side

```ts
const order = await sendScoped(this.ordersClient, orderPatterns.create, dto);
```

`sendScoped(client, def, payload, { timeoutMs })`:
- parses the payload with `def.request` before sending
- (multi-tenant) signs an envelope with the current scope into a metadata header
- sets the deadline (`def.timeoutMs` or the default)
- parses the reply with `def.response`. A reply that fails to parse is the *peer's* fault (`ServiceCallError`), never the caller's 400.
- throws `ServiceCallError` only for peer failures (deadline, unreachable, unreadable reply), with `timedOut` and `retryable` set, so callers can catch it and degrade. A real status from the handler (400, 404, 409) passes through as itself.

```ts
export class ServiceCallError extends Error {
  readonly timedOut: boolean;
  /** The peer was slow, restarting or unreachable, not wrong. */
  readonly retryable: boolean;
  constructor(readonly pattern: string, override readonly cause: unknown, code?: number) {
    const timedOut = code === Number(status.DEADLINE_EXCEEDED);
    super(`Service call ${pattern} failed${timedOut ? ' (timed out)' : ''}`);
    this.name = 'ServiceCallError';
    this.timedOut = timedOut;
    this.retryable = timedOut || code === Number(status.UNAVAILABLE);
  }
}

export async function sendScoped<Req extends z.ZodTypeAny, Res extends z.ZodTypeAny>(
  client: ClientGrpc,
  def: MessageDef<Req, Res>,
  payload: z.input<Req>,
  options: { timeoutMs?: number } = {},
): Promise<z.infer<Res>> {
  const { service, rpc } = grpcRoute(def);
  const method = client.getService<Record<string, RpcMethod>>(service)[rpc];
  if (!method) throw new ServiceCallError(def.pattern, new Error(`no rpc ${rpc}`));
  const metadata = new Metadata();
  // multi-tenant: metadata.set(tenancyConstants.envelopeHeader, signEnvelope(tenantContext.require()));
  const deadline = Date.now() + (options.timeoutMs ?? def.timeoutMs ?? messagingConstants.defaultTimeoutMs);
  const reply = await firstValueFrom(
    method(encodeJson(def.request.parse(payload)), metadata, { deadline }).pipe(
      catchError((error: { code?: number; details?: string }) =>
        throwError(() => toCallerError(def.pattern, error))),
    ),
  );
  // A reply that fails is the peer's fault (a contract skew), never the caller's 400.
  const parsed = jsonBody.pipe(def.response).safeParse(reply);
  if (!parsed.success) throw new ServiceCallError(def.pattern, parsed.error);
  return parsed.data;
}
```

`toCallerError` rebuilds an `HttpException` from the body carried in the gRPC details when the handler refused with a status. For anything else it returns a `ServiceCallError` carrying the gRPC code. The gateway maps `ServiceCallError` to 503 (or 504 when it timed out) and passes other statuses through unchanged.

Don't use the docs' bare `client.getService(...).method(...)` at call sites. That would put the envelope, the deadline and validation in every caller. A guard has exactly one copy.

## 6. Errors across the wire

- In a handler, throw Nest's `HttpException`s as usual. `HttpToGrpcExceptionFilter` carries `{ statusCode, message, error, …body }` in the gRPC details, so the gateway answers with the real status and body.
- An envelope-guard refusal is an `RpcException` with its own gRPC code (`UNAUTHENTICATED` or `PERMISSION_DENIED`).
- Anything else is a bug. Log it and send a generic 500. Never forward a Prisma error message.
- Keep error bodies small (gRPC metadata limits are about 8–64 KiB).

## 7. Events over Redis pub/sub

```ts
export const redisTransport = (): RedisOptions => ({
  transport: Transport.REDIS,
  options: { host: env().REDIS_HOST, port: env().REDIS_PORT },
});
```

- Use this only for fire-and-forget control-plane events that every replica must hear. Pub/sub has no delivery guarantee and no load balancing, so never use it for request/response, or for an event that must not be lost. Those go through the outbox to a BullMQ queue (`reliability.md` §5).
- Each event is an `EventDef`. `emitScoped(client, def, payload, onError)` parses before emitting. Every subscriber parses again with `@EventPattern(def.pattern)`.
- An app that also listens for events is a hybrid: `app.connectMicroservice(redisTransport(), { inheritAppConfig: true })`. `inheritAppConfig` makes global pipes, guards and filters apply. Verify that with a test rather than assuming it.

## 8. Jobs

Every job payload extends a base. In a multi-tenant app the base requires the tenant:

```ts
export const jobPayloadBase = z.object({
  organizationId: z.string().min(1),   // multi-tenant only
  correlationId: z.string().min(1),
  // new fields are optional: jobs queued by the previous deploy are still in Redis
});

export interface JobDef<S extends z.ZodType<JobPayloadBase>> {
  queue: string;      // queueConstants.names.<feature>
  name: string;       // the consumer's switch case — a wire string
  schema: S;
  /** Never retried: what it does isn't idempotent at the provider. */
  once?: true;
}
export const orderRefundJob = defineJob({
  queue: queueConstants.names.refunds,
  name: 'refund',
  schema: jobPayloadBase.extend({ orderId: z.string().min(1) }),
});
```

**One Bull root, with retention.** A `@Global()` `QueueModule` holds the only `BullModule.forRootAsync`. Every app imports it, so the Redis connection and the job defaults have one copy. Never copy `forRoot` into each app.

```ts
// libs/constants/src/queue.ts (excerpt)
jobDefaults: {
  /** Retries are certain anyway; three covers a provider blip without hammering it. */
  attempts: 3,
  backoff: { type: 'exponential', delay: timeConstants.secondMs },
  /**
   * Without these, BullMQ keeps every finished job in Redis forever. Redis
   * grows until it hits `maxmemory`, then refuses *all* writes (`OOM command
   * not allowed`), taking down sessions, caches, rate limits and every other
   * queue with it. `age` is seconds, `count` a hard cap; whichever trims first wins.
   */
  removeOnComplete: { age: timeConstants.hourS, count: 1_000 },
  removeOnFail: { age: timeConstants.dayS, count: 5_000 },
},
```

```ts
// libs/queue/src/queue.module.ts
@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: AppConfig) => ({
        // One shape everywhere: Bull, the throttler, socket.io and the Redis transport.
        // A managed Redis with TLS adds `tls: {}` here and in those three.
        connection: {
          host: config.get('REDIS_HOST', { infer: true }),
          port: config.get('REDIS_PORT', { infer: true }),
          keepAlive: redisConstants.keepAliveMs,
        },
        defaultJobOptions: queueConstants.jobDefaults,
      }),
    }),
  ],
  providers: [QueueService],
  exports: [QueueService],
})
export class QueueModule {}
```

- A high-frequency producer (a price tick every second, say) overrides per job with `removeOnComplete: true`. Its history is worthless, and even a 1,000-job cap churns Redis.
- **Retention and deduplication interact.** BullMQ refuses an `add` whose `jobId` still exists in *any* state, including completed. Once the completed job is trimmed, the same id can be added again. So the `removeOnComplete` age is effectively your dedupe window: make it at least as long as the duplicates you need to collapse. A failed job that's still retained blocks a manual retry with the same id until it's removed.
- Size `removeOnFail` for how long someone actually takes to look: long enough to inspect after an alert, short enough that a crash loop can't fill Redis.

**Clean what accumulated before retention, at boot.** `removeOnComplete` and `removeOnFail` only trim as *new* jobs finish. A queue that ran without them, or one whose events stream has grown, keeps its backlog until something cleans it. A small maintenance provider does that once, at startup:

```ts
// libs/queue/src/queue-maintenance.service.ts
/**
 * Trims old completed/failed jobs and each queue's events stream on boot.
 * Touches only `completed` and `failed`: never wait, active, delayed or
 * paused, so in-flight work is safe. Errors are logged, never thrown:
 * cleanup must not block a boot.
 */
@Injectable()
export class QueueMaintenanceService implements OnApplicationBootstrap {
  private readonly log = new Logger(QueueMaintenanceService.name);

  constructor(private readonly queues: Queue[], private readonly enabled: boolean) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.enabled) return;
    for (const queue of this.queues) {
      try {
        const completed = await this.drain(queue, 'completed', queueConstants.jobDefaults.removeOnComplete.age);
        const failed = await this.drain(queue, 'failed', queueConstants.jobDefaults.removeOnFail.age);
        await queue.trimEvents(queueConstants.maintenance.eventsKeep);
        this.log.log({ queue: queue.name, completed, failed }, 'queue trimmed');
      } catch (error) {
        this.log.error({ queue: queue.name, err: error }, 'queue cleanup failed');
      }
    }
  }

  /** `clean` in batches until a batch comes back short, capped so a huge backlog can't stall boot. */
  private async drain(queue: Queue, status: 'completed' | 'failed', ageS: number): Promise<number> {
    let total = 0;
    for (let i = 0; i < queueConstants.maintenance.maxBatches; i++) {
      const removed = await queue.clean(ageS * timeConstants.secondMs, queueConstants.maintenance.batchSize, status);
      total += removed.length;
      if (removed.length < queueConstants.maintenance.batchSize) break;
    }
    return total;
  }
}

/** One provider per app, over the queues that app consumes. */
export const queueMaintenance = (...names: string[]): Provider => ({
  provide: QueueMaintenanceService,
  inject: [ConfigService, ...names.map((name) => getQueueToken(name))],
  useFactory: (config: AppConfig, ...queues: Queue[]) =>
    new QueueMaintenanceService(queues, config.get('QUEUE_CLEANUP_ON_BOOT', { infer: true })),
});
```

- The ages come from `jobDefaults` (DRY): boot cleanup and runtime retention can't disagree about what "old" means.
- Register it in the app that *consumes* the queues, once per app: `providers: [queueMaintenance(queueConstants.names.orders, queueConstants.names.refunds)]`. Running it in every producer as well only repeats the same work.
- With several replicas, each one runs it at boot. `clean` is safe to run concurrently, just redundant. If boots get slow, gate it behind a short Redis lock.
- `QUEUE_CLEANUP_ON_BOOT` is a boolean in the env schema, defaulting to true, so an incident can switch it off without a deploy.

**Enqueue through one door.** `QueueService.enqueue(def, payload, { idempotencyKey })` runs `def.schema.safeParse` *before* `Queue.add`, so a payload missing its scope fails at enqueue, in one place. `idempotencyKey` becomes the BullMQ `jobId`, which collapses concurrent duplicates. BullMQ refuses an id that exists in any state, so set `removeOnComplete` and `removeOnFail` with care.

**Enqueueing because of a database write goes through the outbox.** `await commit(); await enqueue()` loses the job if the process dies between the two, and enqueueing first can run a job against a rolled-back row. Add the message in the transaction with `outbox.add(tx, …)`, and let an `@OnOutboxMessage` handler enqueue it with the message id as the job id (`reliability.md` §4–5).

**Consume through one wrapper.**

```ts
@Processor(queueConstants.names.refunds)
export class RefundsConsumer extends WorkerHost {
  constructor(private readonly refunds: RefundsService) { super(); }

  async process(job: Job): Promise<void> {
    await withJobScope(job, async () => {
      switch (job.name) {
        case orderRefundJob.name: {
          const { orderId } = orderRefundJob.schema.parse(job.data);
          return this.refunds.refund(orderId);
        }
        default:
          throw new Error(`No handler for refunds job "${job.name}".`);
      }
    });
  }
}
```

`withJobScope` re-parses the base (operators, replayed dead letters and old deploys enqueue too), then runs `fn` inside the same `AsyncLocalStorage` scope that HTTP and RPC use. A refused payload throws `UnrecoverableError`, so it isn't retried.

**Idempotency.** Retries are certain, so every job must be safe to run twice. Use upserts keyed on natural ids, claim rows with `UPDATE … WHERE state = 'pending'`, and check before you act. Recording a provider's cost is the one thing you don't deduplicate: a retry that reached the provider was billed twice, so record it twice.

**Paid provider calls.** Go through one metering seam (a `SpendService` in a shared lib): reserve, execute, settle. It checks a daily cost cap per environment, then records one usage row per provider response, on success and on failure. The vendor SDK is imported only in that lib, and an ESLint rule enforces it.

**Delays.** A job that runs early (clock skew) calls `moveToDelayed` and throws `DelayedError`. It doesn't do the work early.

**Failures.**
- Act only on the *final* attempt. `@OnWorkerEvent('failed')` fires on every failed attempt, so check `job.attemptsMade >= (job.opts.attempts ?? 1)` before marking a row FAILED, alerting, or refunding. A stuck record then shows *why* it's stuck instead of sitting in PENDING forever.
- Throw `UnrecoverableError` for failures a retry can't fix (a bad payload, a refused reservation), so BullMQ doesn't spend the remaining attempts.
- Set `concurrency` on `@Processor` from a named constant, and `lockDuration` longer than the slowest job, or BullMQ marks it stalled and a second worker runs it again.

## 9. Shutdown and health

```ts
export function closeOnSignal(app: Pick<INestMicroservice, 'close'>): void {
  for (const signal of messagingEnums.shutdownSignals) {           // ['SIGTERM', 'SIGINT']
    process.once(signal, () => {
      // Re-raised once closed, so the process exits as the signal asked.
      void app.close().finally(() => process.kill(process.pid, signal));
    });
  }
}
```

- HTTP apps use `app.enableShutdownHooks()`. Workers use `closeOnSignal` with `gracefulShutdown: true` on the gRPC server: new calls are refused, and open ones finish.
- Every worker serves `grpc.health.v1` (from `grpc-health-check`). The gateway uses `@nestjs/terminus` with `/health/live` (the process is up) and `/health/ready` (DB, Redis and workers reachable).
- Compose's `stop_grace_period` (or Kubernetes' `terminationGracePeriodSeconds`) must exceed the slowest in-flight job or call.
