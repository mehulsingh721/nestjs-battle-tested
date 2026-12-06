---
type: llm
focus: trace
weight: 1
---

The create-order and get-order calls are defined once as typed contracts in a shared contracts lib, with zod request and response schemas, and both the gateway and the orders service use those definitions.
