# TikTok 选品协同应用 · 部署说明

本包是妙搭应用 `app_17fyhnpndzq` 的源码快照（含 client / server / shared / scripts 与构建配置）。
解压后根目录即为项目根，可直接 `npm ci` 后启动。

## 环境要求

- Node.js >= 22.0.0
- npm >= 10.0.0

## 本地启动

```bash
npm ci          # 安装依赖（postinstall 会初始化 fullstack-cli 插件）
npm run dev     # 等价 ./scripts/dev.sh：同时拉起 NestJS 服务端 + Vite 前端
```

也可分别启动：

```bash
npm run dev:server   # NODE_ENV=development nest start --watch
npm run dev:client   # NODE_ENV=development vite --config vite.config.ts
```

质量检查：

```bash
npm run type:check   # 前后端类型检查
npm run lint         # eslint + stylelint + 类型检查
```

## 构建与生产启动

```bash
npm run build        # ./scripts/build.sh（前端 dist + 服务端 dist）
npm run start        # NODE_ENV=production node main.js
```

单独构建：

```bash
npm run build:client # vite build
npm run build:server # nest build
```

## 环境变量（只列 key，不含真实值）

运行时由平台托管注入，本地开发一般无需手填：

| Key | 用途 |
| --- | --- |
| `NODE_ENV` | 运行环境（development / production） |
| `SERVER_HOST` / `SERVER_PORT` | 服务端监听地址与端口 |
| `CLIENT_DEV_PORT` / `CLIENT_BASE_PATH` | 前端 dev server 端口与业务路由前缀 |
| `LOG_DIR` | 日志目录（`.env` 中配置为 `./logs`） |
| `LOG_REQUEST_BODY` / `LOG_RESPONSE_BODY` | 是否记录请求/响应体（调试用，可选） |
| `MIAODA_APP_TYPE` / `MIAODA_LOCAL_DEV` / `MIAODA_RUNTIME_ENTRIES` | 妙搭运行时标识与入口配置 |
| `MAX_RESTART_COUNT` / `RESTART_DELAY` | dev 进程重启策略 |
| `SUDA_WEBUSER` | 本地联调时模拟登录身份（生产由平台网关注入，禁止写死） |
| `DRIZZLE_DATABASE`（注入 token，非字面量 env） | 应用 PostgreSQL 连接，由平台注入；本包不含任何连接串 |

说明：

- 仓库内 `.env` 只包含日志相关配置，**没有任何真实密钥**；数据库连接、飞书应用凭证、身份信息一律由平台运行时注入，不落仓库。
- 若自建部署，请自行提供等价配置，并把连接串写成 `postgres://user:pass@host:5432/db` 这类占位后再填真实值，不要提交到 git。

## 数据库

- 表结构定义：`server/database/schema.ts`（由平台从实际库生成，**不要手改**）。
- 改表后重新生成：`npm run gen:db-schema`。
- 应用依赖 `batches`（批次，含 `region` / `region_source`）与 `products`（商品与判定状态）两张业务表。

## 目录结构

```
client/     React 19 + Vite 前端（pages / components / api / hooks）
server/     NestJS 10 服务端（modules/selection 为核心业务模块）
shared/     前后端共享类型与常量（api.interface.ts）
scripts/    dev / build / lint / precommit 脚本
```

## 已排除内容

`node_modules`、`dist`、`.git`、日志、临时文件、历史导出产物（嵌套 zip）、Agent 内部元数据（`.agent-memory`、`.spark`）均不在包内。
