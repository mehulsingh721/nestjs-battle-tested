---
type: llm
weight: 1
---

The review flags the timeout interceptor: it answers 408 (Request Timeout) where a slow upstream should be 504, and/or it never reads the @SetTimeout metadata, so the export route's 60-second timeout has no effect.
