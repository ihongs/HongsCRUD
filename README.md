# HongsCRUD

一套基于 **TypeScript** 与 **Mongoose** 构建的规则数据集成与管理平台。围绕三条主线展开：

1. **简化 CRUD** —— 标准化的 `search` / `create` / `update` / `delete` 能力，以及 `statis` / `upsert` / `schema` 补充；同一套 MongoDB 查询语法可无缝衔接 ElasticSearch / OpenSearch，增强检索、排序与统计能力。
2. **数据结构自省** —— `schema` 方法整理 Mongoose Schema，输出结构化的字段、枚举、关联描述，供前端表单、文档生成，亦可供 AI Agent 消费。
3. **权限简单可控** —— 全接口强制角色权限校验 + `isPermitted` 内部补充校验，多层防线把控外部调用。

> 核心机制详见 [crud/README.md](./crud/README.md)，Elasticsearch / OpenSearch 支持详见其第 5 节。

## 技术栈

- **接口协议**：JSON-RPC 2.0
- **基础语言**：[TypeScript](https://www.typescriptlang.org/)
- **服务框架**：[Koa](https://koajs.com/) `^2.15.0`（含 `koa-bodyparser`）
- **数据建模**：[Mongoose](https://mongoosejs.com/) `^8 || ^9`
- **数据检索（可选）**：[Elasticsearch](https://www.elasticsearch.org/)（`@elastic/elasticsearch` `^8 || ^9`）/ [OpenSearch](https://opensearch.org/)（`@opensearch-project/opensearch` `^3`）
- **中文分词（可选，默认 intlSegmenter）**：[Jieba](https://github.com/node-rs/node-rs/tree/master/packages/jieba)（`@node-rs/jieba` `^2`）
- **键值缓存（可选，亦可 mongoose）**：[Redis](https://redis.io/)（`redis` `^4`）

## 目录结构

```
HongsCRUD/
├── crud/                        核心库 hongs-crud（独立 npm 包）
│   ├── src/
│   │   ├── index.ts             Cradle（CRUD 基类）+ 注册器（Crud/Func/Role/Hook）+ callFunc
│   │   ├── types.ts             共享类型（SearchParams / Context / Crud 等）
│   │   ├── ms/                  MS 检索组件：MongoDB text 索引 + 分词
│   │   ├── es/                  ES 检索组件：ElasticSearch 查询 + 同步
│   │   ├── os/                  OS 检索组件：OpenSearch 查询 + 同步
│   │   └── kv/                  键值组件：接口 + mongo / redis 实现
│   ├── test/                    测试（crud / ms / es / os / kv）
│   ├── dist/                    构建产物
│   └── README.md                核心机制详细文档
├── crud-api/                    服务端 API（Koa + JSON-RPC 2.0）
│   ├── src/
│   │   ├── index.ts             启动入口：连接 Mongo、注册、路由、监听
│   │   ├── roles.ts             角色 → 动作集合
│   │   ├── api/
│   │   │   ├── rest/            REST 扩展预留
│   │   │   ├── sses/            SSE  场景注册
│   │   │   ├── rpc.ts           POST /api/rpc
│   │   │   ├── sse.ts           GET  /api/sse（SSE 流）
│   │   │   ├── upload.ts        PUT  /api/upload（裸流上传）
│   │   │   └── static.ts        静态资源 + SPA 兜底
│   │   ├── cruds/               Crud 实例
│   │   ├── funcs/               RPC  方法
│   │   ├── hooks/               RPC  钩子
│   │   ├── schemas/             Mongoose Schema 等
│   │   ├── types/               共享类型
│   │   ├── utils/               challenge、upload（local / oss / s3）
│   │   └── scripts/             初始化脚本
│   └── .env.example             环境变量示例
├── crud-admin/                  管理端 Web（Vue 3 + Vite + Pinia）
│   ├── src/
│   │   ├── api/                 RPC 封装（rpc / users / apiKeys / profile / upload / pow）
│   │   ├── views/               页面（Login / Overview / Users / ApiKeys / Profile）
│   │   ├── stores/              Pinia 状态（session）
│   │   ├── config/              功能点与角色配置
│   │   ├── router/              路由
│   │   ├── styles/              样式
│   │   ├── layouts/             布局
│   │   ├── components/          通用组件
│   │   ├── composables/         组合式函数
│   │   └── workers/             Web Worker（PoW）
│   └── vite.config.ts
├── template/                    模板引擎 hongs-template（独立 npm 包）
│   ├── src/
│   │   ├── index.ts             compile / compileFile / Template / TemplateError
│   │   ├── parser.ts            模板结构解析、独立行裁剪、include 预编译
│   │   ├── blocks.ts            Block AST、渲染与作用域
│   │   ├── expr.ts              JS 表达式预编译与作用域
│   │   └── data.ts              GLOBAL 与基础函数
│   ├── test/                    断言式测试
│   ├── dist/                    构建产物
│   └── README.md                语法、API 与安全边界
├── docs/                        设计文档与开发计划
└── README.md
```

- `crud/` —— 核心组件库，封装 `Cradle` 类、注册器（`Crud` / `Func` / `Hook` / `Role`）、`callFunc` 调度入口与共享类型，并内置 `ms` / `es` / `os` / `kv` 四个可选子组件；作为独立 npm 包发布（`hongs-crud`），供 `crud-api` 及其他端复用。
- `crud-api/` —— 服务端 API，启动 Koa 服务提供 `/api/rpc`、`/api/sse`、`/api/upload` 与静态资源；Schema 在 `src/schemas/` 定义，Crud 实例在 `src/cruds/` 创建，RPC 方法和钩子分别在 `src/funcs/` 和 `src/hooks/` 定义。
- `crud-admin/` —— 管理端 Web，基于 Vue 3 + Vite + Pinia，覆盖登录、概览、用户管理、API Key 与个人资料。仅作为示例。
- `template/` —— 极简 Jinja 风格模板引擎（`hongs-template`）：`{{ }}` / `{% if/for/set/include %}` / `{# #}`，表达式直接使用 JS 并在编译期预编译；支持 `GLOBAL` 全局数据、`include` 相对路径与安全根目录。面向内部报告与 LLM prompt 模板渲染。
- `docs/` —— 设计文档与开发计划。

## 快速开始

### 1. 启动 MongoDB

本地启动 `mongodb://localhost:27017`，或通过 `MONGO_URI` 环境变量指定。

### 2. 启动 API 服务

```bash
cd crud-api
npm install
npm run dev
```

服务默认监听 `http://localhost:3000`，入口为 `POST /api/rpc`。首次使用需在 `npm run dev` 前执行 `npm run init-admin` 初始化数据库。

## License

MIT
