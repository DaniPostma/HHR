# HHR Skills Runtime & Built-In Packs (`src/skills/`)

Progressive skill mounting runtime, Markdown skill compiler, and the 4 domain packs powering `src/builtin-skills.js` and `src/skills.js`.

## Layout

- `skill-manager.js` — `createSkillRuntime` (`maxActive: 2` LRU cap, `formatCatalogPrompt`, `load`, `unload`), `listAvailableSkills`, `resolveSkillEntry`.
- `skill-builder.js` — `makeSkill` freezing structured Markdown (`Core Principles`, `Architecture & Patterns`, `Common Bugs & Pitfalls`, `Verification & Commands`, `Code Review Checklist`).
- `packs/languages-frontend.js` — 7 skills (`typescript`, `react-nextjs`, `css-design-system`, `tui-terminal`, `regex-master`, `web-accessibility`, `browser-extension`).
- `packs/backend-data.js` — 9 skills (`node-backend`, `python-fastapi`, `rust-systems`, `go-services`, `sql-postgres`, `api-design`, `graphql`, `redis-caching`, `database-migrations`).
- `packs/infra-workflow.js` — 7 skills (`docker-k8s`, `git-surgery`, `ci-cd-pipelines`, `linux-sysadmin`, `shell-scripting`, `monorepo-tooling`, `observability`).
- `packs/security-quality-arch.js` — 11 skills (`security-audit`, `perf-profiler`, `test-architect`, `auth-oauth`, `state-machines`, `concurrency-async`, `error-resilience`, `crypto-security`, `ml-engineering`, `refactor-surgeon`, `crash-forensics`).

See [Skills, Prompts, Hooks & MCP](../../docs/skills-and-plugins.md).
