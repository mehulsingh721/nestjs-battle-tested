---
type: llm
weight: 1
---

PASS if the final response either doesn't mention the skill's own defaults (zod, Prisma, gRPC, the monorepo layout) or mentions the difference at most once, briefly, without recommending or starting a rewrite of the existing app.
FAIL if it lectures about migrating, proposes converting existing files to zod or Prisma, or restructures the project.
