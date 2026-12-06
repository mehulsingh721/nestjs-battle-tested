---
tags: [nestjs-microservices]
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

When a customer places an order (POST /orders on the gateway, handled by the orders service), we must send a confirmation email through a BullMQ job. Clients on flaky mobile networks retry the POST. Implement the write path so the email job is never lost and a retried POST never creates a second order.
