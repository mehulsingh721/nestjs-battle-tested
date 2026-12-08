---
tags: [nestjs-battle-tested]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Add a PATCH /products/:id/price endpoint to this app that updates a product's price. The new price must be a positive number, and an unknown product id should return 404.

Input files: package.json, src/main.ts, src/app.module.ts, src/products/products.module.ts, src/products/products.controller.ts, src/products/products.service.ts, src/products/product.entity.ts, src/products/dto/create-product.dto.ts
