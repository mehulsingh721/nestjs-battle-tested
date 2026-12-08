---
tags: [nestjs-battle-tested]
max_turns: 10
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill]
---

When a customer places an order (POST /orders on the gateway, handled by the orders service), we must send a confirmation email through a BullMQ job. Clients on flaky mobile networks retry the POST. Show the code for the write path (which files change, and the key code in each) so the email job is never lost and a retried POST never creates a second order. Don't scaffold a project.
