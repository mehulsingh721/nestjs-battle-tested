---
type: llm
focus: trace
weight: 1
---

The order write and the follow-up message are made atomic with a transactional outbox (for example outbox.add(tx, ...) inside the same Prisma $transaction), not by enqueueing the job after commit.
