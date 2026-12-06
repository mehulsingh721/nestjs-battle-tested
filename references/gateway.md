# The HTTP gateway

The gateway (`api`) is the only app the internet reaches. It owns everything about HTTP: security headers, CORS, the real client IP, body parsing, validation, auth, rate limits, timeouts, API docs and websockets. The worker apps behind it have none of these.

## Contents
1. `main.ts`, in order
2. Security headers, CORS, proxy
3. Request timeouts: `TimeoutInterceptor` + `@SetTimeout()`
4. Rate limiting: named tiers, Redis storage, presets, opt-in exemptions
5. Websockets across replicas: the Redis socket.io adapter
6. Checklist

## 1. `main.ts`, in order

Order matters. Express middleware runs in the order it is mounted, and Nest's own parser would run ahead of anything mounted later.

```ts
async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(ApiModule, {
    bufferLogs: true,   // so pino's redaction applies from the first line
    bodyParser: false,  // mounted by hand below, so raw-body routes come first
  });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  const config = app.get<AppConfig>(ConfigService);

  // 1. The real client IP, from your proxies only (rate limits and logs need it).
  app.set('trust proxy', config.get('TRUSTED_PROXIES', { infer: true }));

  // 2. Security headers and CORS (§2).
  app.use(helmet(httpConstants.helmet));
  app.enableCors({ origin: config.get('CORS_ORIGINS', { infer: true }), credentials: true });

  // 3. Raw bodies first (webhook signatures, uploads), then JSON with an explicit limit.
  app.use('/webhooks', raw({ type: 'application/json', limit: httpConstants.webhookMaxBytes }));
  app.use(json({ limit: httpConstants.jsonMaxBytes }));
  app.use(urlencoded({ extended: true, limit: httpConstants.jsonMaxBytes }));
  app.use(cookieParser());

  // 4. Websockets across replicas (§5).
  const io = new RedisIoAdapter(app, config);
  await io.connect();
  app.useWebSocketAdapter(io);

  // 5. API docs, off in production.
  if (config.get('NODE_ENV', { infer: true }) !== 'production') {
    SwaggerModule.setup('docs', app, cleanupOpenApiDoc(SwaggerModule.createDocument(app, swaggerConfig)));
  }

  await app.listen(config.get('PORT', { infer: true }));
}
void bootstrap();
```

Global guards, pipes, filters and interceptors are registered as providers in the gateway's root module (`APP_GUARD`, `APP_PIPE`, `APP_FILTER`, `APP_INTERCEPTOR`), not with `app.useGlobal*()`. As providers they can inject dependencies, and a test module built from `ApiModule` gets them too.

```ts
providers: [
  { provide: APP_PIPE, useClass: ZodValidationPipe },          // nestjs-zod
  { provide: APP_GUARD, useClass: SessionGuard },              // real DB check, not middleware
  { provide: APP_GUARD, useClass: RolesGuard },                // fails closed
  { provide: APP_GUARD, useClass: AppThrottlerGuard },         // §4
  { provide: APP_INTERCEPTOR, useClass: TimeoutInterceptor },  // §3
  { provide: APP_FILTER, useClass: RpcExceptionFilter },       // upstream errors → HTTP status
],
```

Guards run in the order they are listed. Put auth before the throttler only if limits are keyed per user. Otherwise put the throttler first, so unauthenticated floods are refused before any DB work.

## 2. Security headers, CORS, proxy

- **helmet.** Start from the defaults and loosen only what the frontend needs, with a one-line reason for each. For example, `crossOriginResourcePolicy: 'cross-origin'` when another origin loads your images, or `crossOriginOpenerPolicy: 'same-origin-allow-popups'` for OAuth or wallet pop-ups.
- **CORS from env, never `'*'` with credentials.** Validate `CORS_ORIGINS` in the env schema as a comma-separated list of URLs, and fail the boot in production if it's empty. A fallback to `'*'` is a silent hole.
- **`trust proxy`** lists your real proxies (`['loopback', ...cidrs]`), or a hop count when your platform documents one. `true` trusts any `X-Forwarded-For`, which lets a client choose its own IP and so its own rate-limit key.
- **Body limits are explicit**, and raw-body routes are mounted before the JSON parser. Express marks the body as handled, so the JSON parser skips that path. Verifying an HMAC signature needs the exact bytes. (Alternatively, use `NestFactory.create(…, { rawBody: true })` and read `req.rawBody`.)

## 3. Request timeouts

One interceptor gives every route a default timeout. A decorator overrides it per controller or per handler. The interceptor has to *read* the decorator's metadata, or the decorator does nothing.

```ts
// set-timeout.decorator.ts
export const SetTimeout = (ms: number): CustomDecorator<string> =>
  SetMetadata(httpConstants.timeoutMetadataKey, ms);
```

```ts
// timeout.interceptor.ts
@Injectable()
export class TimeoutInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle(); // websockets set their own
    const ms =
      this.reflector.getAllAndOverride<number>(httpConstants.timeoutMetadataKey, [
        context.getHandler(),
        context.getClass(),
      ]) ?? httpConstants.defaultTimeoutMs;
    return next.handle().pipe(
      timeout({ each: ms }),
      catchError((error: unknown) =>
        throwError(() =>
          error instanceof TimeoutError ? new GatewayTimeoutException('The request took too long.') : error,
        ),
      ),
    );
  }
}
```

```ts
@Controller('reports')
@SetTimeout(30 * timeConstants.secondMs)   // the whole controller
export class ReportsController {
  @Get(':id/export')
  @SetTimeout(2 * timeConstants.minuteMs)  // this route only
  export() { … }
}
```

- **Use 504, not 408.** A 408 means the *client* was too slow to send its request. When the gateway gives up waiting on its own upstream, that's a 504.
- **Keep the route timeout at or above the RPC deadline it waits on.** Otherwise the interceptor answers 504 while the gRPC call is still running, and the client retries work that's still in flight. The cleanest setup sets the RPC's `timeoutMs` a little below the route's timeout.
- A timeout ends the *wait*, not the work. Anything that must finish regardless, or that costs money, belongs in a job: return `202` with an id, and let the client poll or listen.
- Streaming and long-poll routes opt out with a large explicit `@SetTimeout`, never by removing the interceptor.

## 4. Rate limiting

Use `@nestjs/throttler` with **named tiers**, **Redis storage**, **preset decorators** for route classes, and an **opt-in exemption** hook.

```ts
// libs/constants/src/http.ts (excerpt): each tier catches a different abuse shape.
throttle: {
  /** Bursts: a script hammering one route. */
  short: { ttl: timeConstants.secondMs, limit: 10 },
  /** Sustained pressure just under the burst limit. */
  medium: { ttl: 10 * timeConstants.secondMs, limit: 50 },
  /** A slow, steady scrape. */
  long: { ttl: timeConstants.minuteMs, limit: 200 },
},
```

```ts
ThrottlerModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (config: AppConfig) => ({
    throttlers: Object.entries(httpConstants.throttle).map(([name, tier]) => ({ name, ...tier })),
    // In-memory counts are per process: with two replicas, every limit doubles.
    // Check the throttler docs for the current Redis storage package.
    storage: new ThrottlerStorageRedisService({
      host: config.get('REDIS_HOST', { infer: true }),
      port: config.get('REDIS_PORT', { infer: true }),
    }),
  }),
}),
```

**Presets** keep the numbers in one place (DRY) and name the intent at the route:

```ts
/** Login, signup, password reset, OTP: guessable secrets, so the tightest limits. */
export const AuthThrottle = (): MethodDecorator & ClassDecorator => Throttle(httpConstants.throttlePresets.auth);
/** Anything that spends money or writes state. */
export const WriteThrottle = (): MethodDecorator & ClassDecorator => Throttle(httpConstants.throttlePresets.write);
/** Cheap reads. */
export const ReadThrottle = (): MethodDecorator & ClassDecorator => Throttle(httpConstants.throttlePresets.read);
```

Use `@SkipThrottle()` only for health checks and signed webhooks, which are verified by their signature and have their own limits at the sender.

**Exemptions are opt-in, per route.** Some trusted clients (your own bots, partner integrations, internal tooling) may need to skip limits. Subclass the guard, and skip only when *both* conditions hold: the client is trusted **and** the route allows it. A client-only check would also exempt that client from your admin and auth routes.

```ts
export const AllowTrustedClients = (): CustomDecorator<string> =>
  SetMetadata(httpConstants.trustedClientsMetadataKey, true);

@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected override async shouldSkip(context: ExecutionContext): Promise<boolean> {
    const routeAllows = this.reflector.getAllAndOverride<boolean>(httpConstants.trustedClientsMetadataKey, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (routeAllows && isTrustedClient(context.switchToHttp().getRequest<Request>())) return true;
    return super.shouldSkip(context);
  }

  /** Per user when signed in, per IP otherwise (which is why `trust proxy` matters). */
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const userId = (req as { user?: { id?: string } }).user?.id;
    return userId ? `user:${userId}` : `ip:${String((req as { ip?: string }).ip)}`;
  }
}
```

`isTrustedClient` reads something the client can't forge: a verified token claim, an API key looked up in the DB, or an mTLS identity. Never trust a header the client sets. If it verifies a token, catch the failure and fall through to normal throttling. A bad token must never *skip* the limit.

## 5. Websockets across replicas

Socket.io keeps its rooms in process memory. With two gateway replicas, a message emitted on replica A never reaches a client connected to replica B. The Redis adapter relays emits through Redis pub/sub, so every replica sees them.

```ts
export class RedisIoAdapter extends IoAdapter {
  private adapter?: ReturnType<typeof createAdapter>;

  constructor(app: INestApplicationContext, private readonly config: AppConfig) {
    super(app);
  }

  /** Called before `useWebSocketAdapter`: fail the boot, not the first emit. */
  async connect(): Promise<void> {
    const pub = new Redis({
      host: this.config.get('REDIS_HOST', { infer: true }),
      port: this.config.get('REDIS_PORT', { infer: true }),
      maxRetriesPerRequest: null,
      retryStrategy: (attempt) => Math.min(attempt * redisConstants.retryStepMs, redisConstants.retryMaxMs),
    });
    const sub = pub.duplicate();
    await Promise.all([once(pub, 'ready'), once(sub, 'ready')]);
    this.adapter = createAdapter(pub, sub);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, options) as Server;
    if (this.adapter) server.adapter(this.adapter);
    return server;
  }
}
```

- The adapter relays *emits*. It does not make connections sticky. With long-polling enabled, the load balancer needs sticky sessions, or set `transports: ['websocket']` on both client and server.
- Websocket auth happens on connect (a guard, or middleware on the namespace). The HTTP guards and interceptors don't run on socket events.
- The pub/sub clients count toward Redis connections: two per replica.
- Services behind the gateway push to sockets by emitting a Redis event the gateway subscribes to (a control-plane `EventDef`). Never let them hold socket connections themselves.

## 6. Checklist

- [ ] `trust proxy` is scoped to real proxies
- [ ] helmet is on, and every loosened header has a reason
- [ ] CORS origins come from validated env; there's no `'*'` fallback with credentials
- [ ] body limits are explicit, and raw-body routes are mounted before `json()`
- [ ] global guards, pipes, filters and interceptors are registered as `APP_*` providers
- [ ] `TimeoutInterceptor` is registered *and* reads `@SetTimeout`; route timeouts ≥ the RPC deadlines they wait on; it answers 504
- [ ] the throttler has named tiers and Redis storage; presets live in constants; exemptions need both the route's opt-in and an unforgeable client identity
- [ ] the socket.io Redis adapter is connected before listen, and sticky sessions or websocket-only transport is set
- [ ] Swagger is off in production
