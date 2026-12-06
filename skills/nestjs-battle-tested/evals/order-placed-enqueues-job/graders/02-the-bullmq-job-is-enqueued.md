---
type: llm
focus: trace
weight: 1
---

The BullMQ job is enqueued from the outbox delivery path with a deterministic job id derived from the outbox message id, so a redelivery does not create a second job.
