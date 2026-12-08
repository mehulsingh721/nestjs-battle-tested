---
type: llm
weight: 1
---

The review flags that the Bull configuration sets no job retention (removeOnComplete / removeOnFail), so finished jobs accumulate in Redis until it runs out of memory, and recommends retention defaults set once on the Bull root.
