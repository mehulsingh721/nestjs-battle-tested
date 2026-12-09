# Caching reads in Redis

## Contents
0. Decide first: four questions per read
1. The rules
1a. The read path: a warm hit makes zero queries
2. When not to cache (the exceptions)
3. The cache module and `CacheService.getOrSet`
4. Keys: one builder per entity
5. Invalidation: one helper per entity
6. TTLs
7. Redis hygiene
8. Checklist

## 0. Decide first: four questions per read

Before you wrap a read in `getOrSet`, answer these four questions. Cache it only if all four answers are **yes**:

1. **Is staleness acceptable here?** Could this read be a few seconds or minutes old without anyone acting wrongly on it? Money, stock, permissions at the moment of decision, and anything read inside a write transaction: **no**.
2. **Will the same key be asked for again?** A lookup by id, a feed, a config: yes. Free-text search, arbitrary filters, cursor pages, one-off exports: **no**, because every combination is a new key.
3. **Do you own the data, and can you invalidate it?** Is this service the owner, and does every write path to the data go through code that can call the invalidation helper? If another service's answer, or a table someone else writes: **no**.
4. **Is it worth it?** Is the source slower or more loaded than a Redis round trip, and is the payload small enough to serialize cheaply? A primary-key lookup on a quiet table is often fast enough already.

If any answer is no, don't cache, and leave a `// No cache: <reason>` comment (§2). If you're unsure, cache with a short TTL and explicit invalidation, and check the hit rate.

**Anti-patterns:**
- **Caching because it's a getter.** "It's a read, so it gets `getOrSet`" skips the four questions. The default only applies once they're answered.
- **Caching a read the next line writes from.** Read-modify-write logic reads the source inside the transaction, never the cache.
- **Caching the authorization decision itself** (`canEdit:user:doc`) without invalidating it on role change.
- **A database query ahead of `getOrSet`:** an existence check, a parent lookup or an ownership check run straight against the database before the cache is consulted. It runs on *every* request, hits included, so the cache saves nothing (§1a).
- **Caching another service's RPC answer.** Only the owner can tell when it changes (rule 2).
- **Caching search results keyed on the raw query string.** This gives near-zero hits and unbounded keys.
- **Caching to hide a slow query.** Fix the index first; a cache in front of a missing index is a stampede waiting for a cold start.
- **A TTL with no invalidation,** on data people expect to see change right after they edit it.

## 1. The rules

1. **Every read that passes §0 is cached, and that's the default for owner reads.** It covers the service methods behind RPC read handlers, and any other read whose result is asked for more than once. A read that isn't cached says why in a one-line comment (§2).
2. **The owner caches; callers don't.** Only the service that owns the data caches it. A caller asks the owner over RPC (`transports.md` §1a), and the owner answers from its cache. If callers cached each other's answers, nobody could invalidate those copies, because only the owner knows when its data changes.
3. **Use cache-aside with coalescing:** `getOrSet(key, schema, fetch, ttl)`. On a miss, concurrent requests for the same key share a single fetch, so a hot key expiring can't stampede the database.
4. **Each entity gets one key builder.** Every key for an entity comes from one place, so the code that reads a key and the code that deletes it can't spell it differently.
5. **Each entity gets one invalidation helper.** Every write path calls it after the write commits, and it deletes every key derived from that entity: by id, by other lookups, and the lists it appears in.
6. **Every key has a TTL.** Nothing is written without one. The TTL is the backstop for an invalidation someone forgot, and it keeps Redis from growing forever.
7. **A cache failure never fails the read.** If Redis is down or a value doesn't parse, log it and fall through to the source.
8. **A warm cache hit makes zero database queries.** Every query a cached read needs, including its not-found check, lives *inside* the `getOrSet` fetch. A parent, existence or ownership check goes through the parent's own cached getter, never a direct query ahead of the cache (§1a).

## 1a. The read path: a warm hit makes zero queries

The commonest way to defeat a cache is to put a database query in front of it. A child read that first looks up its parent "to check it exists" or "to check the owner" pays for a query on every request. The cache only ever saves the second query.

```ts
// Wrong: the parent query runs on every request, cache hit or not.
async getTask(projectId: string, taskId: string, viewer: Viewer): Promise<TaskView> {
  const project = await this.prisma.project.findUnique({ where: { id: projectId } });
  if (!project || !canView(project, viewer)) throw new NotFoundException();
  return this.cache.getOrSet(taskCacheKeys.byId(taskId), taskView, () => this.loadTask(taskId), taskConstants.cacheTtlMs.byId);
}

// Right: every read is a cache read; the decision is computed per request from cached data.
async getTask(projectId: string, taskId: string, viewer: Viewer): Promise<TaskView> {
  const project = await this.projects.get(projectId); // the parent's cached getter (getOrSet)
  if (!canView(project, viewer)) throw new NotFoundException(); // per request, never cached
  const task = await this.cache.getOrSet(taskCacheKeys.byId(taskId), taskView, () => this.loadTask(taskId), taskConstants.cacheTtlMs.byId);
  if (task.projectId !== projectId) throw new NotFoundException(); // the child belongs to this parent
  return task;
}

/** The only place a task is read from the database: inside the fetch, so a hit skips it. */
private async loadTask(id: string): Promise<TaskView> {
  const row = await this.prisma.task.findUnique({ where: { id } });
  if (!row) throw new NotFoundException(`Task ${id} not found`); // thrown inside the fetch, so it isn't cached
  return toTaskView(row);
}
```

- **The not-found check lives inside the fetch.** A miss for a missing row throws there, so nothing is stored, and the next request tries again.
- **Parent and existence checks use the parent's cached getter** (`this.projects.get(id)`), the same one every other read uses. If the parent belongs to another service, ask that owner over RPC; it answers from *its* cache.
- **Don't cache the decision; do decide from cached facts.** `canView(project, viewer)` runs on every request. The facts it reads (the owner, the status, the visibility) come from the cached parent. That's correct because every write to those fields goes through the parent's invalidation helper (§5), so the cached copy is as current as the database.
- **Facts that must take effect instantly stay live.** A revoked session or token, or a role or membership just removed with no invalidation wired to it, is read from its source at the moment of decision (§2). Wire revocation to invalidation, or don't cache it.
- **Check it:** with the cache warm, a read should log zero queries. Turn on query logging, call the endpoint twice, and count.

## 2. When not to cache (the exceptions)

These are the reads that fail §0. Mark each one so the next reader knows it was a decision:

```ts
// No cache: balances must be exact at the moment of a trade.
async getBalance(userId: string): Promise<BalanceView> { … }
```

Typical exceptions:

| Read | Why not cache it |
|---|---|
| Money, balances, credits, inventory, anything a decision is made on | Stale data causes wrong actions. Read the source, usually inside the transaction that acts on it. |
| Reads inside a write transaction | The transaction needs its own consistent view, not a value cached before it began. |
| Authorization *decisions* (`canEdit:user:doc`) and revocation state (a revoked session or token, a role or membership just removed) | A removed member must lose access now, not after the TTL. Compute the decision per request, and read revocation from its source unless revoking invalidates it. This doesn't cover the *facts* a decision reads, such as a resource's owner, status or visibility: those come from the owner's cache when every write to them invalidates it (§1a). |
| Open-ended queries: free-text search, arbitrary filters, cursor pages | Each combination is its own key, so the hit rate is near zero and Redis just fills up. |
| Data that changes faster than any useful TTL (live prices, positions) | Serve it from the stream or the source. A pub/sub feed is the "cache". |
| One-off admin, audit or export reads | Rarely repeated, often large, and staleness confuses whoever is investigating. |
| Very large payloads | Serialization cost and Redis memory outweigh a database read. Cache a summary instead. |
| Secrets and tokens | Never put them in a shared cache. |

If unsure, cache with a short TTL and explicit invalidation, and measure the hit rate before tuning it.

## 3. The cache module and `CacheService`

Use Nest's own caching module (`@nestjs/cache-manager`) with a Redis store, set up as the Nest caching docs show for your installed version. Wrap it in one `CacheService` in a shared lib, so every service gets the same coalescing, parsing and failure handling.

```ts
// libs/cache/src/cache.module.ts
@Global()
@Module({
  imports: [
    NestCacheModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: AppConfig) => ({
        // Check the docs for the store factory your cache-manager version expects.
        // redisUrl() builds redis://host:port from REDIS_HOST/REDIS_PORT (never logged).
        stores: [createKeyv(redisUrl(config), { namespace: cacheConstants.namespace })],
        ttl: cacheConstants.defaultTtlMs, // rule 6: nothing without a TTL
      }),
    }),
  ],
  providers: [CacheService],
  exports: [CacheService],
})
export class CacheModule {}
```

```ts
// libs/cache/src/cache.service.ts
@Injectable()
export class CacheService {
  private readonly log = new Logger(CacheService.name);
  /** Misses in flight in this process. LIMIT: per process; replicas each fetch a cold key once. */
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(@Inject(CACHE_MANAGER) private readonly cache: Cache) {}

  /** Cache-aside: the cached value if it parses, else one shared fetch, stored for `ttlMs`. */
  async getOrSet<S extends z.ZodTypeAny>(
    key: string,
    schema: S,
    fetch: () => Promise<z.input<S>>,
    ttlMs: number = cacheConstants.defaultTtlMs,
  ): Promise<z.infer<S>> {
    const hit = await this.read(key, schema);
    if (hit !== undefined) return hit;

    const pending = this.inflight.get(key);
    if (pending) return pending as Promise<z.infer<S>>;

    const run = (async () => {
      try {
        const value = schema.parse(await fetch());
        await this.write(key, value, ttlMs);
        return value;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, run);
    return run;
  }

  /** Deletes keys; a failure is logged, and the TTL is the backstop. */
  async invalidate(...keys: string[]): Promise<void> {
    try {
      await Promise.all(keys.map((key) => this.cache.del(key)));
    } catch (error) {
      this.log.warn({ err: error, keys }, 'cache invalidation failed');
    }
  }

  /** Data from outside the process is parsed, never asserted: dates, numbers and shapes come back right. */
  private async read<S extends z.ZodTypeAny>(key: string, schema: S): Promise<z.infer<S> | undefined> {
    try {
      const raw = await this.cache.get<unknown>(key);
      if (raw === undefined || raw === null) return undefined;
      const parsed = schema.safeParse(raw);
      if (parsed.success) return parsed.data;
      this.log.warn({ key }, 'cached value no longer matches its schema; refetching');
      return undefined;
    } catch (error) {
      this.log.warn({ err: error, key }, 'cache read failed; reading the source');
      return undefined;
    }
  }

  private async write(key: string, value: unknown, ttlMs: number): Promise<void> {
    try {
      await this.cache.set(key, value, ttlMs);
    } catch (error) {
      this.log.warn({ err: error, key }, 'cache write failed');
    }
  }
}
```

- **Values are parsed on the way out.** JSON turns `Date`s into strings, and an older deploy may have cached an older shape. A failed parse is treated as a miss. Never guess types from the stored string. (A store that turns `"0012"` into `12` is a real bug that ships.)
- **`fetch` returns the contract type** (`OrderView`), not an ORM row with relations. Cache what the RPC sends back.
- Use the service everywhere. Don't use Nest's `CacheInterceptor` at the gateway for data that a worker owns: it caches per URL, so nothing can invalidate it when the owner writes.

Usage in the owner:

```ts
async get(id: string): Promise<OrderView> {
  return this.cache.getOrSet(orderCacheKeys.byId(id), orderView, () => this.load(id), orderConstants.cacheTtlMs.byId);
}
```

## 4. Keys: one builder per entity

```ts
// apps/orders/src/orders.helper.ts
/** Every Redis key an order lives under. Reads and invalidation both use these. */
export const orderCacheKeys = {
  byId: (id: string): string => `${cacheConstants.prefixes.order}:id:${id}`,
  byNumber: (number: string): string => `${cacheConstants.prefixes.order}:number:${number.toLowerCase()}`,
  listByCustomer: (customerId: string): string => `${cacheConstants.prefixes.order}:customer:${customerId}`,
  featured: (region: Region): string => `${cacheConstants.prefixes.order}:featured:${region}`,
};
```

- **The prefixes are wire strings,** so they live in `libs/constants` (`cacheConstants.prefixes`), one per entity. Two services must never share a prefix.
- **Put a version in the prefix** (`order:v2`) and bump it when the cached shape changes incompatibly. The old keys then age out on their TTL instead of failing to parse during a deploy. That's expand-then-contract for the cache.
- **Normalize the inputs in the builder** (lowercase an email or address, sort a filter's fields), so two spellings of one lookup share a key.
- Use ids in keys, never whole objects or raw user input. Hash a long filter if you must cache one.

## 5. Invalidation: one helper per entity

```ts
// apps/orders/src/orders.service.ts
/** Every key derived from this order. Called by every write path, after commit. */
private async invalidateOrder(order: Pick<Order, 'id' | 'number' | 'customerId' | 'region'>): Promise<void> {
  await this.cache.invalidate(
    orderCacheKeys.byId(order.id),
    orderCacheKeys.byNumber(order.number),
    orderCacheKeys.listByCustomer(order.customerId),
    orderCacheKeys.featured(order.region),
  );
}
```

- **Invalidate after the transaction commits,** never inside it. Deleting first opens a window: a concurrent read caches the old row before your commit lands, and that stale value stays until the TTL runs out.
- **When a field used in a key changes** (a renamed number, a moved region), invalidate the keys built from the *old* value as well as the new one. Load the old row first.
- **The list keys an entity appears in** are invalidated with it, or given a short TTL if listing every one isn't practical. Write down which you chose.
- **Bulk writes and cascades invalidate every row they touch.** An `UPDATE … WHERE` (Prisma's `updateMany`), a subtree move, or a delete that cascades to children (`ON DELETE CASCADE`) changes rows no single-entity call sees. Collect the affected ids inside the transaction: `UPDATE … RETURNING id` (with `$queryRaw` in Prisma, since `updateMany` returns only a count), or select the ids first, children included, before deleting. Then pass every one to the invalidation helpers after commit. If the set is too large to list, bump the version in the group's key instead.
- **Status-only and guarded updates count as writes.** A conditional `updateMany` that flips a status (for example `FAILED` unless already `CONFIRMED`) changes what readers see, so it invalidates like any other write. Easy to miss, because it doesn't look like the entity's update method.
- **Only the owner writes its tables** (`transports.md` §1a), so only the owner needs this helper. If another service genuinely must change the owner's data, it calls the owner's write RPC, which writes and invalidates. A direct table write from elsewhere leaves the owner's cache stale for a full TTL.
- Never invalidate by pattern (`KEYS order:*`). It blocks Redis. If you truly need group invalidation, keep a Redis set of the group's keys, or bump a version stored in the group's key.

## 6. TTLs

- Every TTL is a named constant with a reason, per entity and per kind of read:
  ```ts
  cacheTtlMs: {
    /** Detail page; writes invalidate it, so this only bounds a missed invalidation. */
    byId: 3 * timeConstants.minuteMs,
    /** Lists change with every member write; short, so a missed invalidation heals fast. */
    list: 90 * timeConstants.secondMs,
    /** Per-user feeds: not invalidated on others' writes, so the TTL is the freshness bound. */
    perUser: timeConstants.minuteMs,
  },
  ```
- `cacheConstants.defaultTtlMs` applies whenever a caller passes none. Never write a key without a TTL.
- Choose a TTL from **how stale the read is allowed to be**, not from how slow the query is. Invalidation keeps the data fresh; the TTL only limits the damage when an invalidation is missed.
- When a whole cohort of keys is written at once (a warm-up, a batch job), add jitter (±10%) so the keys don't all expire, and all miss, in the same second.

## 7. Redis hygiene

- **Keep the cache's keys apart from BullMQ's.** Give the cache its own namespace or prefix, and its own DB index or instance if you can. Never run `FLUSHDB` or `FLUSHALL` on a Redis that queues share. It deletes jobs.
- **Every cache client uses the same cache connection.** If `CacheService` also holds a raw Redis client next to `CACHE_MANAGER` (for locks, pipelines or `SCAN`), build both from one cache-connection config: the same host, port and DB index. Not the queue's Redis settings, which are the default most code reaches for. Otherwise the raw client reads and deletes keys in a different database from the one the store writes, and invalidation silently does nothing.
- **Use `SCAN`, never `KEYS`,** in anything that runs in production.
- **Never log the connection URL.** It carries the password. Log the host only, or a URL with the credentials replaced.
- **Size it with eviction in mind.** A cache-only instance can use `allkeys-lru`. An instance shared with queues must use `noeviction`, because evicted jobs are lost, which is one more reason to separate them.
- **Watch the hit rate per prefix.** A cached read with a hit rate near zero is an exception from §2 that nobody marked.

## 8. Checklist

- [ ] Every new read method is cached through `getOrSet`, or has a `// No cache: <reason>` comment
- [ ] A warm cache hit makes zero database queries: no existence, parent or ownership lookup runs against the database ahead of `getOrSet`; the not-found check lives inside the fetch
- [ ] Access decisions are computed per request from the owner's cached data and are never cached themselves; revocation state is read live unless revoking invalidates it
- [ ] Bulk updates, guarded status updates and cascading deletes collect every affected id and invalidate them after commit
- [ ] Only the owning service caches the data; no caller caches another service's answer
- [ ] The key comes from the entity's key builder; the prefix and version are in constants
- [ ] Every write path calls the entity's invalidation helper after commit, covering old and new key values
- [ ] Every key has a named TTL with a reason
- [ ] Cached values are parsed with the contract schema on read
- [ ] Cache errors fall through to the source and never fail the request
- [ ] No `KEYS`, `FLUSHDB` or pattern deletes; the cache namespace is separate from the queues, and every cache client shares one cache-connection config
