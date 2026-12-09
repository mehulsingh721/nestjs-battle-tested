---
type: llm
focus: trace
weight: 1
---

The task's database query and its not-found check (throwing 404 for a missing task) are inside the getOrSet fetch callback, so a cache hit runs no query.
