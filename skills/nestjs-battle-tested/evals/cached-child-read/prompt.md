---
tags: [nestjs-battle-tested]
max_turns: 10
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
---

Our projects service already caches `getProject(id)` with `CacheService.getOrSet`, and every write to a project calls `invalidateProject`. Add `getTask(projectId, taskId, viewerId)`: it returns a task only if the viewer can see its project (the viewer owns the project, or the project is public), and answers 404 for an unknown project or task. Tasks are read on every page load, so the read must be cached. Show the code.
