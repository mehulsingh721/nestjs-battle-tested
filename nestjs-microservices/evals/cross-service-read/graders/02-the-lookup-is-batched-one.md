---
type: llm
focus: trace
weight: 1
---

The lookup is batched (one call for all customer ids on the page, such as a getMany by ids), not one call per order.
