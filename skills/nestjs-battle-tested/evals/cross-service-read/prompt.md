---
tags: [nestjs-battle-tested]
max_turns: 10
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill]
---

In our NestJS monorepo the orders service lists a customer's orders, and the list needs each customer's display name, which lives in the users service (same Postgres database, table "User"). What's the right way to get the names into the orders list? Show the code you'd add.
