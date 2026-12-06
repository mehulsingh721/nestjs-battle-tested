---
tags: [nestjs-microservices]
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Our catalog service has getProduct(id) and searchProducts(query, filters, cursor). Both feel slow. Add Redis caching to the catalog service.
