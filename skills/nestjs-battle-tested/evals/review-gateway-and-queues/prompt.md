---
tags: [nestjs-battle-tested]
max_turns: 10
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
---

We're about to take our NestJS gateway and orders worker to production, with three replicas of each behind a load balancer. Review these files and list every problem, most serious first, with the fix for each.

Input files: main.ts, api.module.ts, timeout.interceptor.ts, orders.controller.ts, roles.guard.ts, queue.module.ts, orders.consumer.ts
