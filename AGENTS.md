<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Frontend interaction

全站禁止下三角、旋转箭头、手风琴及 `<details>` / `<summary>` 展开折叠内容。常用内容直接展示，长明细通过有明确名称的按钮打开对话框或详情页。保留选择框、菜单和文件树的交互语义，文件树使用加号和减号表示目录展开状态。

# Architecture Rule

Configuration and code must remain decoupled: a failed code release must not block configuration recovery, and configuration changes must not require code changes.

## Fugue Architecture

Keep these layers separate:

1. Configuration intent — what should be served.
2. Constraint policy — which changes are allowed.
3. Immutable artifacts — signed, digest-addressed traffic and DNS bundles.
4. Runtime facts — heartbeats, ACKs, loaded digests, and serving state.
5. Code execution — validates and applies artifacts; it must not own serving configuration.

A failed code release must not invalidate the currently serving artifact. A failed configuration rollout must preserve the previous positive LKG.
