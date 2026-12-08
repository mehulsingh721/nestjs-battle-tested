---
type: regex
target:
  source: file
  path: src/products/products.controller.ts
pattern: 'from\s+[''"](?:zod|nestjs-zod)[''"]'
match: not_contains
---
