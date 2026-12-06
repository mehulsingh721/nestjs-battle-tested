---
type: llm
focus: trace
weight: 1
---

searchProducts is not cached keyed on the raw query, filters and cursor; instead it is left uncached with a reason (for example a `// No cache:` comment) or only a narrow, justified piece is cached.
