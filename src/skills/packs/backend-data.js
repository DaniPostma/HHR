'use strict';

module.exports = [
  {
    "name": "node-backend",
    "description": "Node.js APIs, streams, backpressure, error middleware, graceful shutdown, and CJS/ESM rigor.",
    "category": "Backend",
    "principles": [
      "Never block the Node event loop with synchronous crypto, compression, or large JSON/fs loops inside request handlers.",
      "Respect stream backpressure (`pipeline()`, checking `.write()` return boolean, waiting for `drain`).",
      "Configure explicit timeouts (`requestTimeout`, `headersTimeout`, `AbortSignal.timeout`) on every outbound call and server.",
      "Separate pure domain logic from HTTP/Express/Fastify transport adapters for deterministic unit testing.",
      "Validate headers, params, query, and body at the route boundary and return structured RFC-style error JSON without stack traces in prod.",
      "Implement graceful shutdown on `SIGINT`/`SIGTERM`: stop accepting connections, drain active requests, close DB pools.",
      "Ensure idempotency for retries on mutating endpoints using idempotency keys and database constraints.",
      "Bind filesystem/path operations strictly inside an approved root after `path.resolve` + symlink checks."
    ],
    "patterns": [
      "`stream/promises` `pipeline(readable, transform, writable)` for automatic error propagation and fd cleanup.",
      "Centralized async error wrapper + typed `AppError` with HTTP status and safe public code.",
      "Bounded LRU/TTL caches with max-entry caps instead of unbounded module-level `Map`s.",
      "Structured JSON logging with correlation `requestId` attached via `AsyncLocalStorage`.",
      "Atomic config/state writes via temp file (`wx`, mode `0600`) -> `fsync` -> `rename`.",
      "Rate limiting, body size limits (`1mb` default), and strict CORS allowlists on public APIs.",
      "Health endpoints distinguishing liveness (`/healthz`) from dependency readiness (`/readyz`).",
      "Worker threads or child_process `spawn` (never `exec` with user strings) for CPU/subprocess work."
    ],
    "pitfalls": [
      "Unhandled Promise rejections crashing the process or leaving sockets hanging open forever.",
      "Memory leaks from growing event listeners, un-cleared `setInterval`s, or unclosed HTTP response bodies in `fetch`.",
      "Path traversal via `path.join(base, userInput)` without verifying `resolved.startsWith(base + path.sep)`.",
      "Prototype pollution when deep-merging untrusted JSON objects (`__proto__`, `constructor`, `prototype`).",
      "Shell command injection from template strings inside `exec()` instead of argument arrays in `execFile()`/`spawn()`.",
      "Swallowing `ECONNRESET` or `EPIPE` on sockets/pipes causing unhandled error events.",
      "Calling `process.exit(0)` immediately before flushing stdout/logs or closing DB transactions.",
      "Using `Math.random()` for tokens/IDs instead of `crypto.randomBytes()` / `crypto.randomUUID()`."
    ],
    "commands": [
      "node --check src/*.js bin/*.js",
      "npm run lint && npm test",
      "node --test"
    ],
    "checklist": [
      "Every external `fetch`/socket call has an explicit timeout and error/cancel cleanup.",
      "Zero shell interpolation of untrusted inputs; zero synchronous blocking I/O in hot request paths.",
      "Streams, file descriptors, and intervals clean up on completion, error, and shutdown.",
      "Syntax/lint/test suite passes cleanly after final changes."
    ]
  },
  {
    "name": "python-fastapi",
    "description": "Python 3.11+, FastAPI, Pydantic v2, async SQLAlchemy, typing, and clean exception handling.",
    "category": "Backend",
    "principles": [
      "Annotate every function signature and check with `mypy` or `pyright`; prefer Pydantic v2 `BaseModel` for boundaries.",
      "Keep async routes strictly non-blocking: use `asyncpg`/`httpx`/`aiofiles`, or run sync I/O via `anyio.to_thread.run_sync`.",
      "Always use context managers (`with` / `async with`) for files, locks, HTTP clients, and DB sessions.",
      "Catch specific exception classes; never write bare `except:` or silent `except Exception: pass`.",
      "Use `pathlib.Path` over string concatenation and verify `.resolve().is_relative_to(root)` for user paths.",
      "Avoid mutable default arguments (`def f(items=[])`); use `None` or `dataclasses.field(default_factory=list)`.",
      "Use parameterized SQL queries or ORM expressions strictly; never format variables into raw SQL strings.",
      "Separate Pydantic request/response schemas from SQLAlchemy ORM models to prevent over-posting and lazy-load leaks."
    ],
    "patterns": [
      "FastAPI `lifespan` async context manager for startup resource creation and shutdown teardown.",
      "Dependency injection (`Annotated[Service, Depends(get_service)]`) for auth, DB session, and test overrides.",
      "`selectinload` / `joinedload` eager loading to eliminate N+1 and MissingGreenlet async errors.",
      "`subprocess.run([...], check=True)` without `shell=True` whenever invoking external binaries.",
      "Pagination (`limit`/`offset` or cursor) enforced with upper bounds on collection endpoints.",
      "Environment settings validated at startup via `pydantic-settings` `BaseSettings`.",
      "`asyncio.TaskGroup()` (3.11+) for structured concurrency with automatic sibling cancellation.",
      "Pytest fixtures with isolated transaction rollback or tmp_path scopes."
    ],
    "pitfalls": [
      "Calling blocking `requests.get()` or `time.sleep()` directly inside `async def` endpoints, freezing the entire loop.",
      "Returning SQLAlchemy ORM models containing lazy relationships from FastAPI async routes (`DetachedInstanceError`).",
      "Shared mutable module globals across async tasks or Gunicorn workers causing subtle race bugs.",
      "Forgetting `encoding=\"utf-8\"` on `open()` / `read_text()`, failing on platform locale differences.",
      "Late-binding closure bug inside loops (`lambda: x` capturing loop variable by reference).",
      "Swallowing `asyncio.CancelledError` inside broad `except Exception` if improperly structured.",
      "Using `pickle` or `yaml.load` (unsafe) on untrusted input instead of `json` or `yaml.safe_load`.",
      "Circular imports across routers, models, and schemas resolved poorly instead of extracting domain interfaces."
    ],
    "commands": [
      "pytest -q",
      "ruff check . && mypy .",
      "python3 -m compileall -q ."
    ],
    "checklist": [
      "Zero blocking calls inside `async def` routes or background tasks.",
      "All exceptions caught specifically with contextual logging and safe HTTP responses.",
      "Inputs validated with Pydantic; SQL strictly parameterized.",
      "`ruff`, `mypy`, and `pytest` pass cleanly."
    ]
  },
  {
    "name": "rust-systems",
    "description": "Rust ownership, zero-panic error propagation, clippy rigor, async Tokio safety, and FFI bounds.",
    "category": "Systems",
    "principles": [
      "Zero `.unwrap()` / `.expect()` in production library or server paths; propagate errors with `?`, `thiserror`, or `anyhow`.",
      "Model invariants in the type system (newtypes, enums, typestate) so invalid states fail to compile.",
      "Keep lifetimes simple and prefer ownership or `Arc<str>` at thread boundaries before resorting to complex lifetime wiring.",
      "Hold `std::sync::Mutex` guards strictly across non-`.await` scopes; use `tokio::sync::Mutex` only when a lock spans `.await`.",
      "Minimize `unsafe` blocks; every `unsafe` block must carry an explicit `// SAFETY:` invariant proof.",
      "Avoid blocking OS I/O or heavy CPU loops inside Tokio async tasks (`spawn_blocking` instead).",
      "Prefer iterators and slices (`&[T]`, `&str`) over unnecessary `.clone()` or `Vec<T>` allocations.",
      "Enforce `clippy::pedantic` / warnings-as-errors in CI checks."
    ],
    "patterns": [
      "`thiserror` enums for public library error APIs; `anyhow::Context` at application boundaries.",
      "Builder or typestate pattern for multi-step configuration objects with required fields.",
      "`tracing::instrument` spans with structured fields rather than ad-hoc `println!` debugging.",
      "Bounded channels (`tokio::sync::mpsc::channel(cap)`) instead of `unbounded_channel` to enforce backpressure.",
      "`CancellationToken` / `tokio::select!` for cooperative task shutdown.",
      "`Cow<str>` for functions that usually borrow strings but occasionally allocate.",
      "Property-based / fuzz tests around parsers, codecs, and binary slicing.",
      "`checked_add` / `saturating_sub` arithmetic on user-controlled sizes and offsets."
    ],
    "pitfalls": [
      "Holding a `std::sync::MutexGuard` across an `.await`, causing deadlocks or `!Send` futures.",
      "Integer overflow/wrap or unchecked slice indexing `&buf[i..j]` panicking on malformed input (`.get(i..j)` instead).",
      "`tokio::select!` branch cancellation dropping partially read frames inside non-cancel-safe futures.",
      "Lock ordering inversions between two mutexes/RwLocks causing subtle deadlocks under load.",
      "Blocking DNS or `std::fs` calls starving the Tokio reactor threads.",
      "Infinite `.clone()` spamming masking an ownership graph design issue.",
      "Unbounded allocations triggered by untrusted `length` prefixes in deserializers.",
      "Ignoring `#[must_use]` return values on `Result` or channel sends."
    ],
    "commands": [
      "cargo check --all-targets",
      "cargo clippy --all-targets -- -D warnings",
      "cargo test"
    ],
    "checklist": [
      "No `.unwrap()`, `.expect()`, or unchecked slice indexing in runtime request paths.",
      "No synchronous lock held across `.await` points.",
      "`unsafe` either absent or documented with exact `// SAFETY:` invariants.",
      "`cargo clippy -- -D warnings` and `cargo test` both exit 0."
    ]
  },
  {
    "name": "go-services",
    "description": "Idiomatic Go services, context propagation, goroutine lifecycle safety, race checks, and clean errors.",
    "category": "Backend",
    "principles": [
      "Thread `context.Context` as the first parameter on all I/O, DB, and RPC functions; honor `ctx.Done()` promptly.",
      "Handle every returned `error` explicitly with context (`fmt.Errorf(\"load user %s: %w\", id, err)`). Never assign errors to `_` silently.",
      "Every spawned goroutine must have an explicit owner, exit condition (`ctx` / done channel), and panic recovery if needed.",
      "Keep interfaces small (1–3 methods) and defined on the consumer package, not the implementation package.",
      "Guard shared maps and mutable structs with `sync.Mutex`/`sync.RWMutex` or channels; verify with `go test -race`.",
      "Always drain/close `resp.Body.Close()` after checking `err == nil` on HTTP responses.",
      "Set explicit `Timeout` on `http.Client` and `ReadHeaderTimeout`/`WriteTimeout` on `http.Server` (never use `http.DefaultClient`).",
      "Prefer simple table-driven tests and explicit structs over clever reflection or framework magic."
    ],
    "patterns": [
      "`errgroup.WithContext(ctx)` for bounded parallel work with shared cancellation.",
      "Defer cleanup paired immediately with resource acquisition (`defer f.Close()`).",
      "Sentinel errors + `errors.Is` / `errors.As` instead of matching `.Error()` strings.",
      "Graceful server shutdown with `signal.NotifyContext` + `srv.Shutdown(shutdownCtx)`.",
      "Buffered worker pools with semaphores rather than spawning unbounded goroutines per item.",
      "Preallocated slices (`make([]T, 0, len(in))`) in hot transformation loops.",
      "`slog` structured logging with request ID and latency attributes.",
      "Table-driven subtests (`t.Run(tc.name, ...)` with `t.Parallel()`)."
    ],
    "pitfalls": [
      "Goroutine leaks from unbuffered channel sends/receives missing a `select { case <-ctx.Done(): }` escape.",
      "Concurrent map read/write panic crashing the whole Go binary.",
      "Typed `nil` pointer wrapped in an `error` interface (`var e *MyErr = nil; return e`) comparing `err != nil`!",
      "Using `http.DefaultClient` (infinite timeout) in production network calls.",
      "`defer` inside a loop delaying file/body closes until function exit, exhausting file descriptors.",
      "Copying structs containing `sync.Mutex` or `sync.WaitGroup` by value (`go vet` violation).",
      "Forgetting `sql.Rows.Err()` check after iterating `for rows.Next()`.",
      "Subtle slice aliasing (`append(a[:n], x)`) mutating backing arrays shared with another slice."
    ],
    "commands": [
      "go vet ./...",
      "go test -race ./...",
      "golangci-lint run"
    ],
    "checklist": [
      "Zero ignored errors; every error wrapped with clear context.",
      "All HTTP clients/servers set explicit timeouts and close bodies.",
      "All goroutines cancel cleanly via context and have zero race conditions.",
      "`go vet ./...` and `go test -race ./...` pass."
    ]
  },
  {
    "name": "sql-postgres",
    "description": "PostgreSQL query design, indexing, transactions, lock avoidance, and N+1 elimination.",
    "category": "Data",
    "principles": [
      "Use parameterized queries strictly — zero string concatenation or interpolation for values.",
      "Wrap multi-step state mutations in explicit ACID transactions (`BEGIN`/`COMMIT`) with narrow lock duration.",
      "Inspect execution plans (`EXPLAIN (ANALYZE, BUFFERS)`) before adding indexes or rewriting slow queries.",
      "Eliminate N+1 query loops with JOINs, CTEs, `WHERE id = ANY($1)`, or dataloader batching.",
      "Design constraints (`NOT NULL`, `UNIQUE`, `FOREIGN KEY`, `CHECK`) in the DB so invalid state cannot be written.",
      "Prefer keyset/cursor pagination (`WHERE (created_at, id) < ($1, $2)`) over large `OFFSET` scans.",
      "Always use `TIMESTAMPTZ` (UTC) for timestamps and `NUMERIC`/`INTEGER` cents (never float) for money.",
      "Keep database roundtrips minimal; never hold a transaction open while calling external HTTP APIs."
    ],
    "patterns": [
      "Composite indexes ordered by equality columns first, then range/sort columns (`(tenant_id, status, created_at DESC)`).",
      "Partial indexes (`WHERE deleted_at IS NULL`) to shrink index size and speed active lookups.",
      "Upsert with `INSERT ... ON CONFLICT (...) DO UPDATE SET ...` for idempotent writes.",
      "Atomic queue dequeue using `SELECT ... FOR UPDATE SKIP LOCKED`.",
      "Lock timeout & statement timeout set explicitly on migrations and batch jobs (`SET LOCAL lock_timeout = '2s'`).",
      "Covering indexes (`INCLUDE (...)`) for index-only scans on hot read paths.",
      "Soft-delete or audit triggers kept fast and predictable.",
      "Explicit column lists in `SELECT` instead of `SELECT *` in production services."
    ],
    "pitfalls": [
      "Adding `NOT NULL` or non-`CONCURRENTLY` indexes on huge active tables, locking reads/writes.",
      "Missing foreign key indexes causing sequential scans on parent deletes and joins.",
      "Wrapping functions around indexed columns (`WHERE LOWER(email) = ...`) bypassing normal B-tree indexes.",
      "Using `OFFSET 100000` forcing Postgres to discard 100k rows per page.",
      "Read-modify-write race condition instead of atomic `UPDATE ... WHERE balance >= $1 RETURNING ...`.",
      "Connection pool exhaustion from unreturned connections or long idle-in-transaction sessions.",
      "Floating-point rounding drift in financial/billing math.",
      "Silently swallowing constraint violation codes (`23505` unique violation) instead of handling cleanly."
    ],
    "commands": [
      "psql \"$DATABASE_URL\" -c \"\\d+\"",
      "psql \"$DATABASE_URL\" -c \"EXPLAIN (ANALYZE, BUFFERS) SELECT 1;\""
    ],
    "checklist": [
      "Zero raw string interpolation in SQL queries.",
      "Read-modify-write updates use atomic SQL or appropriate row locking.",
      "Hot queries backed by verified indexes and bounded pagination.",
      "Transactions never wrap slow external network calls."
    ]
  },
  {
    "name": "api-design",
    "description": "Consistent REST/JSON API contracts, pagination, idempotency, versioning, and clear error envelopes.",
    "category": "Backend",
    "principles": [
      "Use predictable resource nouns, standard HTTP methods, and accurate status codes (`200`, `201`, `204`, `400`, `401`, `403`, `404`, `409`, `422`, `429`).",
      "Return one consistent error envelope (`{ error: { code, message, details?, requestId? } }`) across every endpoint.",
      "Enforce strict schema validation on all inputs and strip unknown fields to prevent mass assignment.",
      "Make `PUT`/`DELETE` idempotent and support `Idempotency-Key` headers on non-idempotent `POST` creation/billing routes.",
      "Bound every list endpoint with cursor/limit pagination and explicit `maxLimit` caps.",
      "Never break existing clients silently: evolve responses additively or version routes (`/v1/` -> `/v2/`).",
      "Include rate-limit headers (`X-RateLimit-*`, `Retry-After`) on throttled endpoints.",
      "Document request/response examples and status codes alongside schema definitions."
    ],
    "patterns": [
      "Cursor pagination `{ items: [...], nextCursor, hasMore }` for stable ordering under concurrent inserts.",
      "Standard ISO-8601 UTC timestamps (`2026-11-20T12:00:00Z`) everywhere in payloads.",
      "Optimistic concurrency control via `ETag` / `If-Match` or monotonically increasing `version` column (`409 Conflict`).",
      "Async job pattern (`202 Accepted` + `Location: /jobs/<id>`) for operations >2s.",
      "Envelope-free JSON arrays avoided at top level in favor of extensible objects (`{ data: [...], meta: {...} }`).",
      "Clear distinction between `400 Bad Request` (malformed syntax) and `422 Unprocessable Entity` (domain rule fail).",
      "Webhook payload signing + `X-Event-Id` deduplication.",
      "Strict Content-Type enforcement (`application/json`)."
    ],
    "pitfalls": [
      "Returning `200 OK` with `{ error: \"...\" }` instead of proper 4xx/5xx HTTP status codes.",
      "Offset pagination skipping or duplicating rows when new records arrive.",
      "Exposing internal DB integer auto-increment IDs without access checks (inviting enumeration).",
      "Accepting unbounded `limit=99999999` causing DB timeouts or JSON serialization OOM.",
      "Returning stack traces, DB table names, or SQL syntax details to external callers.",
      "Using `GET` endpoints for state-changing operations (violating cache & CSRF safety).",
      "Inconsistent camelCase vs snake_case field naming across routes.",
      "Missing `429 Retry-After` guidance causing aggressive client retry storms."
    ],
    "commands": [
      "npm test && npm run lint"
    ],
    "checklist": [
      "All endpoints validate request body/query/params and cap page sizes.",
      "Error responses share a consistent, safe structure without internal leaks.",
      "HTTP verbs and status codes follow standard semantics."
    ]
  },
  {
    "name": "graphql",
    "description": "Schema-first GraphQL safety, DataLoader N+1 prevention, query depth/cost limits, and authorization.",
    "category": "Backend",
    "principles": [
      "Enforce depth limits, query complexity limits, and pagination bounds on every GraphQL endpoint.",
      "Use per-request `DataLoader` instances inside context so nested fields never trigger N+1 DB queries.",
      "Authorize every root query, mutation, AND sensitive field resolver — never assume root auth covers child edges.",
      "Return typed union/payload errors (`CreateOrderResult = Order | ValidationError`) for expected domain failures.",
      "Disable introspection and detailed stack traces in unauthenticated production environments if required by threat model.",
      "Prevent batching amplification attacks (cap batched operations per HTTP request).",
      "Keep mutations coarse-grained and action-oriented (`archiveProject`) rather than generic CRUD mirrors.",
      "Co-locate schema tests verifying auth failures on unauthorized nodes."
    ],
    "patterns": [
      "Fresh `createLoaders(db, viewer)` initialized per HTTP request in GraphQL context.",
      "Relay-style Connection pagination (`first`/`after`, capped `first <= 100`).",
      "Explicit `@auth` / policy wrapper inside resolver layer before loading or returning private fields.",
      "Persisted queries allowlist in high-scale production web clients.",
      "Validation rule plugins (`graphql-depth-limit`, cost analysis) before execution.",
      "Clear separation of input types (`CreatePostInput`) and output types (`Post`).",
      "Avoiding deeply recursive cyclic self-references without strict depth caps.",
      "Nullability designed thoughtfully so non-critical subfields degrade rather than nulling the whole payload."
    ],
    "pitfalls": [
      "Global shared `DataLoader` leaking one user's cached private records to another request!",
      "Deep circular query DoS: `user { friends { friends { friends ... } } }` crashing server RAM/DB.",
      "Forgetting authorization checks inside field resolvers reachable via public edges (`node(id: ...)`).",
      "Exposing DB schema column names or stack traces through default resolver exceptions.",
      "Ignoring `info` or over-fetching entire tables in resolvers that only return 2 fields.",
      "Accepting `first: 999999` bypassing list size limits.",
      "Allowing HTTP `GET` mutations.",
      "Aliases bombing (`a1: expensive, a2: expensive, ... a500: expensive`) bypassing naive depth-only limits."
    ],
    "commands": [
      "npm run typecheck && npm test"
    ],
    "checklist": [
      "Depth + complexity + alias/batching limits enforced before execution.",
      "DataLoaders scoped strictly per request, never singleton.",
      "Authorization verified on mutations and nested private resolvers."
    ]
  },
  {
    "name": "redis-caching",
    "description": "Cache invalidation correctness, stampede protection, TTL jitter, atomic Lua/pipelines, and key hygiene.",
    "category": "Data",
    "principles": [
      "Treat cache strictly as a performance layer, never as the sole durable source of truth unless persistence (AOF) is engineered for it.",
      "Every non-persistent cache key MUST have a bounded TTL so stale or orphaned keys expire.",
      "Add random jitter to TTLs (`ttl * (0.9 + Math.random() * 0.2)`) to prevent synchronized thundering-herd expirations.",
      "Protect hot missing keys with single-flight coalescing + short negative caching for 404 lookups.",
      "Prefix keys clearly with namespace and schema version (`v2:user:profile:<id>`) so format changes deploy safely.",
      "Use atomic Redis operations (`SET NX EX`, `INCR`, Lua scripts) for rate limits, locks, and counters.",
      "Configure explicit Redis connection/command timeouts and fail gracefully to DB/degraded mode if Redis blips.",
      "Never run `KEYS *` in production; use `SCAN` with `COUNT` or dedicated Redis Sets."
    ],
    "patterns": [
      "Cache-aside: read cache -> on miss acquire per-key promise/lock -> load DB -> `SET EX` -> return.",
      "Distributed lock safety: `SET key token NX PX 10000` + Lua script verifying `GET == token` before `DEL`.",
      "Sliding-window or token-bucket rate limiting executed atomically in one Lua script.",
      "Redis pipelining when fetching or invalidating batches of keys to avoid N network roundtrips.",
      "Stale-while-revalidate metadata storing `freshUntil` earlier than physical Redis `EX` TTL.",
      "Explicit `maxmemory-policy` (`allkeys-lru` for pure cache vs `noeviction` for job queues).",
      "Separating cache Redis instance from BullMQ/Sidekiq queue Redis instance.",
      "Monitoring hit rate, eviction rate, and key size distribution."
    ],
    "pitfalls": [
      "`KEYS *` blocking single-threaded Redis completely for seconds in production.",
      "Releasing a lock with plain `DEL key` after TTL expired, accidentally deleting *another* worker's new lock!",
      "Using `allkeys-lru` eviction on a job queue Redis, silently losing background jobs under RAM pressure.",
      "Storing huge 10MB JSON blobs in single keys blocking network and Redis event loop.",
      "Cache penetration from attackers requesting non-existent IDs that hit DB every single time.",
      "Writing non-idempotent cache invalidations before DB transaction `COMMIT` (concurrent read re-populates stale data!).",
      "Unbounded Redis `SET` / `HASH` cardinality growing until OOM.",
      "Swallowing connection errors cleanly on cache reads while forgetting circuit breakers."
    ],
    "commands": [
      "redis-cli INFO stats",
      "npm test"
    ],
    "checklist": [
      "Zero `KEYS *` calls; `SCAN` or indexed structures used instead.",
      "All cache keys include versioned prefixes and jittered TTLs.",
      "Distributed locks use unique owner tokens + atomic Lua release.",
      "Cache fallback works cleanly if Redis is temporarily unreachable."
    ]
  },
  {
    "name": "database-migrations",
    "description": "Zero-downtime schema evolution, expand-contract rollouts, lock-safe DDL, backfills, and rollback plans.",
    "category": "Data",
    "principles": [
      "Treat every production migration as irreversible forward-progress; make schemas backwards-compatible with N-1 code during rollout.",
      "Never rename/drop active columns or change column types in-place while old app instances still query them (use Expand-and-Contract).",
      "Keep DDL lock acquisition bounded (`lock_timeout`) and build large indexes `CONCURRENTLY` outside transactions.",
      "Validate constraints with `NOT VALID` first, then `VALIDATE CONSTRAINT` separately so reads/writes aren't blocked.",
      "Run large data backfills in throttled batches outside schema DDL migrations.",
      "Make migrations idempotent (`IF NOT EXISTS` / version table) and test them on realistic row-count staging snapshots.",
      "Never run arbitrary app business logic ORM models directly inside migrations (models drift over time!).",
      "Commit schema + migration files strictly together and verify clean up/fresh bootstrap (`schema` from empty DB)."
    ],
    "patterns": [
      "Expand -> Dual-write -> Batch backfill -> Switch reads -> Contract drop in separate deploy waves.",
      "`CREATE INDEX CONCURRENTLY` avoiding write locks on production tables.",
      "`ALTER TABLE ... ADD CONSTRAINT ... CHECK (...) NOT VALID` followed by `VALIDATE CONSTRAINT`.",
      "Batched cursor backfill with small `1000`-row chunks and sleep pacing.",
      "Setting explicit `SET lock_timeout = '2s'; SET statement_timeout = '10s';` around fast metadata DDL.",
      "Immutable committed migration SQL files — never edit already-deployed migration checksums.",
      "Automated schema drift checks comparing migrated empty DB vs expected schema.",
      "Zero-downtime default columns on modern Postgres (`ADD COLUMN ... DEFAULT` is instant metadata-only if non-volatile)."
    ],
    "pitfalls": [
      "Volatile default (`DEFAULT gen_random_uuid()` / `clock_timestamp()` on older DBs) rewriting an entire 100M-row table under AccessExclusiveLock!",
      "Non-`CONCURRENTLY` index creation taking down production checkout for 5 minutes.",
      "Deploying code expecting a new column BEFORE the migration runs (rolling deploy crash).",
      "Backfilling 5M rows inside one giant single transaction bloating WAL and replication lag.",
      "Editing a previously applied migration file locally, breaking checksum verification in staging/prod.",
      "Forgetting `ON DELETE` strategy (CASCADE vs RESTRICT) when adding foreign keys.",
      "Using ORM auto-sync (`synchronize: true`) against production databases.",
      "Testing migrations only against an empty local database with 0 rows."
    ],
    "commands": [
      "ls -la migrations/"
    ],
    "checklist": [
      "Schema changes remain compatible with running code during rollout.",
      "Indexes/constraints use non-blocking DDL patterns (`CONCURRENTLY`, `NOT VALID`).",
      "Large data backfills are batched and idempotent."
    ]
  }
];
