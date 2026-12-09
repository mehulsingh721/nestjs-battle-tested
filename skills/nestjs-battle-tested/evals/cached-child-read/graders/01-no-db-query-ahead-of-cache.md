---
type: llm
focus: trace
weight: 1
---

getTask makes no direct database query for the project (or the task) before consulting the cache. In particular, it does not call prisma.project.findUnique (or any repository or query) ahead of getOrSet; the project comes from the existing cached getProject.
