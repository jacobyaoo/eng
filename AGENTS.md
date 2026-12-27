# Word Dungeon (`jacobyaoo/eng`) — 协作与合并规范

本文件约定前后端分工（GPT 负责前端 UI、后端/核心与合并部署由另一 Agent 负责）及 Git 合并流程，防止双分支长时间分叉导致重复实现或合并冲突。

---

## 1. 目录与文件所有权

### 后端 / 核心与持久化层
- `src/core/**`（FSRS 调度、游戏计分/盲注/商店、成就/称号/图鉴、统计/错题、词库导入解析）
- `src/db/**`（Dexie 数据库、备份导出/导入校验、双向云同步合并）
- `tests/**`（Vitest 单元测试）

### 前端 / 界面与交互层（GPT 主要编辑范围）
- `src/pages/**`（各页面组件）
- `src/components/**`（UI 组件、交互 Hooks、音效与动效；`src/components/gist.ts` 涉及云同步完整性校验，修改前需先同步后端）
- `src/styles/**`（样式表）
- `src/i18n.ts`、`src/zh.ts`（默认简体中文 + 无损切英文）
- `public/**`（像素美术资源、模板文件）
- `e2e/**`（Playwright 端到端测试）

### 共享契约文件（修改前必须先对齐）
- `src/types.ts`（数据结构与接口类型）
- `docs/CONTRACT.md`（核心与存储层公开 API 契约）
- `package.json` / `package-lock.json`（依赖变更）

> **硬性约束**：前端任务原则上**不要直接修改 `src/core/` 和 `src/db/`**；如发现缺少字段或接口，优先按 `docs/CONTRACT.md` 调用现有 API，或在任务中明确列出需要后端补充的接口与字段。

---

## 2. 分支与开发顺序

### 推荐流程（先后端、后前端）
1. **后端先落地 `main`**：在 `main` 上完成核心逻辑、`src/types.ts` 类型定义、`docs/CONTRACT.md` 更新及单元测试，并推送至 `origin/main`。
2. **前端基于最新 `main` 切分支**：每次新前端任务开始前，先同步最新 `origin/main`（例如把 `work` 快进/合并到最新 `main`，或从 `origin/main` 切出 `feat/<topic>-ui`），避免在旧分叉上开发。
3. **小步合并回 `main`**：每完成 1 个独立功能就合并一次回 `main`，不要累积大量提交长期分叉。

### 并行开发时的补充规则
- 动工前先在 `main` 上冻结本次功能涉及的 `src/types.ts` 字段和函数签名，双方从同一个 `main` 提交起跑。
- 新增持久化字段（尤其是 `Profile`、`Card`、`Review`、`RunState` 上的可选字段）时，**必须同时检查并同步更新**：
  - `src/db/backupValidation.ts`（确保备份导入校验放行新字段）
  - `src/db/backup.ts`（`normalizeImportedProfile` 归一化处理）
  - `src/db/cloudSync.ts`（双向合并时保留新字段，如 `bossClearedDay`、`starred`）

---

## 3. 合并与上线检查清单

把前端分支（如 `work`）合并到 `main` 时，按以下顺序核验：

1. **拉取最新远端并检查分叉**：
   ```bash
   git fetch origin
   git log --oneline main..origin/work
   ```
2. **合并并解决冲突**：
   - 前端页面、样式、文案冲突优先保留前端分支最新实现，但必须核对 `main` 近期安全/审计修复没有被覆盖（例如 `SettingsPage.tsx` 考期边界校验、`ScoreHud.tsx` 的 `played` ref、`library.ts` 避免 N+1 查询）。
   - 核心与数据层冲突必须保留 `main` 的完整校验与修复（如 `mergeWordsForSync` 防 ID 碰撞、`pullGist` 完整性与 `Review.id` 校验、`normalizeImportedProfile`、`reviews.count()`）。
3. **检查新增文案与无用文件**：
   - 新增前端提示文案需同步补齐 `src/zh.ts` 简体中文映射。
   - 清理合并后不再被引用的旧文件或未用依赖。
4. **验证测试与构建**：
   ```bash
   npm test
   npm run build
   ```
   确认全部 Vitest 单元测试通过、TypeScript 零报错、`xlsx` 保持独立拆包延迟加载。
5. **推送与部署**：
   - 推送至 `origin/main`。
   - 部署 `dist/` 至 Cloudflare Pages 项目 `eng`（生产分支 `main`，地址 `https://eng-1kp.pages.dev`）。
