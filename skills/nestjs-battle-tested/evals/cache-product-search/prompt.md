---
tags: [nestjs-battle-tested]
max_turns: 10
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill]
---

Our catalog service has getProduct(id) and searchProducts(query, filters, cursor). Both feel slow. Add Redis caching to the catalog service.
