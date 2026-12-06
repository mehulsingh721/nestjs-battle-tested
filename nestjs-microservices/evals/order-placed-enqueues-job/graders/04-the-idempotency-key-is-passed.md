---
type: llm
focus: trace
weight: 1
---

The idempotency key is passed to the orders service and enforced there with a unique constraint (or equivalent), so a retried RPC after a timeout cannot insert a second order.
