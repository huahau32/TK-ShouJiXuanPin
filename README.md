# TikTok 选品协同工具（TK-ShouJiXuanPin）

TikTok 巴西站 / 墨西哥站选品协同系统。多台手机 + 电脑同时作业，共享同一份榜单数据，判定进度实时同步，最后按"要"导出带图 Excel。

线上：<https://4kv5z3fu91tay.doubaoapps.com/app/app_17fyhnpndzq>

## 功能

**榜单导入**
- 支持两种导出格式：郑和数据（22 列，含「地区」列）与 Kalodata（19 列，工作表 `LIST_PRODUCT`）
- 自动识别表头别名、跳过说明页（Intro）、兼容表头带单位括号（如 `价格(¥)`）
- 批次地区自动判定并锁定只读：优先取表格「地区」列 → 全表一致取该值、出现多国标「混合地区」→ 无该列则按文件名（BR/巴西、MX/墨西哥、US/美国、东南亚）→ 都没有标「未标注」

**逐个精选（手机优先）**
- 商品卡片流，大按钮单手操作，三态判定：要 / 弃 / 待定
- 顶部五态统计（要 / 弃 / 待定 / 剩余 / 全部），点数字即筛选
- 默认「全部」模式连续浏览，已处理商品置灰但保留在列表，判定后 +1 前进，不跳号
- 筛选「剩余」时只显示未处理商品，判定后自动跳到下一个未处理项
- 推荐排序：按已判定样本反推偏好打分（单达人产出、价格、类目、销量），角标保留真实序号

**批量初筛（电脑）**
- 卡片网格 + 多选，批量判「要」/「待定」，全选本页、清空选择

**多机协同**
- 3 秒轮询进度统计，5 秒增量拉取判定变更（`decision-sync`），一端判定另一端自动更新

**导出**
- 按「要 / 弃 / 待定 / 全部」导出带商品图的 Excel，文件名自动带地区前缀（如 `巴西_榜单名_要.xlsx`）
- 图片并发下载（10 张/批）、导出按钮即时 loading 反馈

## 技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | React 19 + TypeScript + Vite + Tailwind CSS + shadcn/ui |
| 后端 | NestJS 10 + TypeScript |
| 数据库 | PostgreSQL（Drizzle schema，平台注入连接） |
| 解析 / 导出 | ExcelJS |

## 目录结构

```
client/    React 前端
  src/pages/home/HomePage.tsx           批次列表 + 上传
  src/pages/selection/SelectionPage.tsx 选品页（逐个精选 / 批量初筛）
  src/components/selection/             ProductCard、BulkScreener、BatchRegionTag
server/    NestJS 后端
  modules/selection/selection.service.ts    Excel 解析、判定、进度、导出
  modules/selection/region-detect.ts        地区判定（表格列 → 文件名）
  modules/selection/selection.controller.ts REST 接口
shared/    前后端共享类型（api.interface.ts）
scripts/   dev / build / lint / precommit
```

## 数据表

- `batches`：批次（文件名、商品总数、`region` / `region_source`、创建时间、软删除标记）
- `products`：商品（所属批次、22 列字段、`decision` 判定状态、`sort_index` 排序、`updated_at` 增量同步用）

判定状态：`untouched` 未处理 / `keep` 要 / `discard` 弃 / `pending` 待定

## 主要接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/selection/upload` | 上传 Excel 建批次（异步解析） |
| GET | `/api/selection/batches` | 批次列表（含地区标签） |
| GET | `/api/selection/batches/:id/progress` | 五态统计 |
| GET | `/api/selection/batches/:id/products` | 商品分页（`decision`、`sort=recommend`） |
| GET | `/api/selection/batches/:id/decision-sync` | 增量拉取判定变更 |
| PATCH | `/api/selection/products/:id/decision` | 单条判定 |
| POST | `/api/selection/batches/:id/batch-decision` | 批量判定 |
| GET | `/api/selection/batches/:id/export` | 导出 Excel |
| DELETE | `/api/selection/batches/:id` | 删除批次（软删除） |

## 本地运行

环境要求：Node.js >= 22，npm >= 10。

```bash
npm ci          # 安装依赖
npm run dev     # 同时启动 NestJS + Vite
```

分开启动、质量检查与构建：

```bash
npm run dev:server   # 后端 watch
npm run dev:client   # 前端 dev server
npm run type:check   # 前后端类型检查
npm run lint         # eslint + stylelint + 类型检查
npm run build        # 前端 dist + 服务端 dist
npm start            # 生产启动
```

**环境变量**：仓库内 `.env` 只有日志相关配置（`LOG_DIR`、`LOG_REQUEST_BODY`、`LOG_RESPONSE_BODY`），不含任何密钥。数据库连接、身份与飞书凭证由平台运行时注入，自行部署需提供等价的数据库连接等配置，禁止把真实连接串提交到仓库。完整清单见 `README_DEPLOY.md`。

**数据库表结构**：`server/database/schema.ts` 是平台生成的产物，不要手改；改表后用 `npm run gen:db-schema` 重新生成。

## 使用流程

1. 首页上传 Excel 榜单 → 自动生成批次，地区标签自动填好（只读）
2. 手机进选品页逐个看，点「要 / 弃 / 待定」；电脑可进批量初筛多选处理
3. 顶部统计实时反映进度，多台设备互不干扰
4. 导出「要」清单 Excel，图片随行嵌入

## 已知限制

- 手机端筛选「剩余」时判定后自动跳到下一个未处理项，序号会跳变（中间已被处理），这是筛选语义而非缺陷；要看连续序号切到「全部」
- 导出含图 Excel 数据量大时需要等待数十秒，取决于图片数量与网络