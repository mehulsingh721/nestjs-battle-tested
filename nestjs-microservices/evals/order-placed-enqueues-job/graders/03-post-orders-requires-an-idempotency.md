---
type: llm
focus: trace
weight: 1
---

POST /orders requires an idempotency key (for example @Idempotent({ required: true }) from @nestjs/idempotency, or an equivalent Idempotency-Key check), so a retried request replays the first result.
