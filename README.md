# Word Dungeon

一款面向 HKDSE 备考的离线优先（Offline-First PWA）背单词地牢游戏，结合 **FSRS 间隔重复算法** 与轻度肉鸽闯关玩法。

- **线上地址**：<https://eng-1kp.pages.dev>
- **语言支持**：默认简体中文，可在设置中无损切换英文（不丢失学习进度）

---

## 核心特性

- **FSRS 记忆调度**：基于 `ts-fsrs` 计算复习间隔，自动区分新词、到期复习与遗忘词。
- **地牢闯关与小丑牌商店**：将每日复习拆分为小盲注 / 大盲注 / Boss 战，答对积累倍率与金币，在商店购买增益小丑牌并解锁成就、称号与图鉴。
- **HKDSE 考期联动**：支持设置目标考试日期，查看每日复习负荷预估与考前 Boss 挑战。
- **多样化练习与词库管理**：支持拼写纠错反馈、快捷键作答、按标签/错题/收藏筛选练习，以及 7 天学习历史与未来复习量预测。
- **离线 PWA + 本地持久化**：全部词库与复习记录保存在浏览器 IndexedDB（Dexie），支持添加到手机主屏幕离线使用。
- **备份与云同步**：支持 JSON 全量导出/导入校验，以及基于 GitHub Secret Gist 的手动双向合并同步。

---

## 词库导入格式

应用支持导入 `.xlsx`、`.xls`、`.csv`、`.tsv`、`.json` 文件（Excel 文件支持选择工作表并实时预览），也可在「导入」页直接下载模板 [`public/word-dungeon-template.csv`](public/word-dungeon-template.csv)。

| 字段 | 是否必填 | 说明 |
| --- | --- | --- |
| `headword` | 必填 | 英文词条（如 `conserve`） |
| `zh` | 必填 | 中文释义（如 `保护`） |
| `pos` | 可选 | 词性（如 `v.`、`adj.`） |
| `example` | 可选 | 英文例句 |
| `tags` | 可选 | 分类标签（如 `Environment`） |
| `clozeSentence` | 可选 | 填空题句子，空位用 `___` 标出 |
| `clozeAnswer` | 可选 | 填空题答案（默认取 `headword`） |
| `variants` | 可选 | 允许的其他拼写形式 |
| `ipa` | 可选 | 音标（如 `/kənˈsɜːv/`） |

---

## 云同步配置（GitHub Gist）

云同步完全为**手动触发**，不会自动上传数据：

1. 在 GitHub 创建一个专用的 **Secret Gist**（例如包含一个空的 `word-dungeon.json`），复制其 **Gist ID**（URL 最后一段）。
2. 在 GitHub 生成一个仅包含 **`gist`** 权限的 Personal Access Token。
3. 在应用「设置 → 云同步」中勾选启用，填入 Gist ID 与 Token：
   - **上传备份**：将本地词库、复习记录与设置写入 `word-dungeon.json`。
   - **拉取合并**：从 Gist 拉取并与本地词库/复习记录双向合并，不直接覆盖本地新增内容。

> **隐私提示**：Token 仅保存在当前页面的内存中，离开设置页即清除，不会被写入导出或同步的 JSON 文件。

---

## 本地开发

环境要求：Node.js 22+

```bash
# 安装依赖
npm ci

# 启动开发服务器
npm run dev

# 运行单元测试（Vitest）
npm test

# 类型检查与生产构建
npm run build

# 运行移动端 E2E 冒烟测试（Playwright，需先执行 npm run build）
npx playwright install chromium
npm run test:e2e
```

---

## 项目结构与协作

- `src/core/`：FSRS 调度、地牢计分/商店、成就/统计、词库导入解析
- `src/db/`：Dexie 数据库、备份校验与云同步合并
- `src/pages/`、`src/components/`、`src/styles/`：前端界面、交互与样式
- `tests/`：Vitest 单元测试
- `e2e/`：Playwright 端到端冒烟测试

前后端分工与合并流程请见 [`AGENTS.md`](AGENTS.md)，核心层公开接口契约请见 [`docs/CONTRACT.md`](docs/CONTRACT.md)。