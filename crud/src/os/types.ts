// AI 注意：我有对齐强迫症，不要删除用于对齐的空格

import type { Find, FindParams } from '../types';

export type { TextSpec, VectSpec } from '../types';

// Chaser（OpenSearch 检索组件）的类型声明，经 subpath 'hongs-crud/os' 导出；
// 主入口 hongs-crud 不含本目录，与 es 子项目平级且互不依赖，用不到搜索的项目无需安装 @opensearch-project/opensearch。
// 同步选项见 docs/plan-crud-search.md 5.2，Schema 扩展选项与字段扩展项见 1.1。

/* ---------- 同步选项与结果 ---------- */

export interface SyncOpts {
  refresh?: boolean | 'wait_for';   // 默认 false，测试或写后即读时传 'wait_for'
}

export interface SyncFindOpts extends SyncOpts {
  batch?: number;                   // 每批文档数，默认 1000
}

export interface SyncCullOpts extends SyncOpts {
  since : Date;                     // 水位，删除同步戳早于此时间的文档，必传
}

export interface SyncStat {
  total  : number;   // 扫描到的文档数
  indexed: number;   // 写入数
  deleted: number;   // 删除数
  failed : number;   // 失败数
  errors : any[];    // 失败明细（截断保留前 20 条）
}

/* ---------- Schema 扩展选项与字段扩展项 ---------- */

/** Schema 级扩展选项：OpenSearch 索引与同步的可调项，随 new Schema(definition, options) 传入 */
export interface OsSchemaOpts {
  /** OpenSearch 索引名，默认取 collection */
  osIndex?: string;
  /** 合并搜索字段名，顶层 $text 缺省 $path 的查询目标，默认 'fullText' */
  osFullText?: string;
  /** 同步戳字段名，每次写入 OpenSearch 时置为当前时间，默认 'syncTime' */
  osSyncTime?: string;
  /** 索引内所有 text 字段（含合并字段）的默认分词器，可被字段级 analyzer 覆盖，默认不设（OpenSearch 的 standard） */
  osAnalyzer?: string;
  /** 写入（add / set / putAll / delAll）后是否自动同步 OpenSearch，默认 true；false 则完全交给定时 syncFind */
  osAutoSync?: boolean;
  /** 同步失败回调，默认 console.error */
  osSyncError?: (err: any, info: Record<string, any>) => void;
}

/** 向量字段配置：映射为 knn_vector，供顶层 $vect 检索 */
export interface VectorOpts {
  /** 向量维度，必填正整数 */
  dims: number;
  /** 相似度度量，默认 'cosine'；映射为 ES similarity / OpenSearch space_type */
  similarity?: 'cosine' | 'l2' | 'dot';
}

/** 字段级扩展项：是否入索引 / 并入全文、nested 与分词器，随字段定义传入 */
export interface OsFieldOpts {
  /** 是否纳入 OpenSearch 索引，默认 true；false 则该字段（容器字段则整棵子树）不进索引，find / $text / sort 均不可用 */
  syncable?: boolean;
  /** String 是否附 .text 子字段并入全文（$text / 字段级 $search 可搜），默认 false；只有 textable: true 的 String 视为文本 */
  textable?: boolean;
  /** 数组子文档声明 nested 才保留元素关联（映射为 OpenSearch nested），默认按扁平模式 */
  nested?: boolean;
  /** 字段级分词器，覆盖 Schema 级 osAnalyzer，仅 textable: true 的 String 有效 */
  analyzer?: string;
  /** textable 的 keyword 主视角截断阈值（ignore_above）：默认 256；0 不要 keyword 视角（主字段纯 text，等值 / 排序 / 聚合不可用）；-1 不限 */
  termsize?: number;
  /** 向量字段配置（Number / [Number]）：映射为 knn_vector，仅支持顶层 $vect 查询，不可排序 / 统计 */
  vector?: VectorOpts;
}

/** Schema 扩展选项的规范化形式（默认值已填，见 1.1） */
export interface OsOpts {
  osIndex    : string;
  osFullText : string;
  osSyncTime : string;
  osAnalyzer?: string;
  osAutoSync : boolean;
  osSyncError: (err: any, info: Record<string, any>) => void;
}

/** 叶子字段的推导结果：OpenSearch 类型、分词器与清单归属 */
export interface OsLeaf {
  name     : string;                          // 完整点号路径，即 keyword 主视角字段名
  kind     : 'boolean' | 'date' | 'double' | 'keyword' | 'text' | 'vector';   // 主字段类型：String 默认 keyword，textable 且 termsize: 0 时纯 text
  analyzer?: string;                          // .text 视角分词器：字段级 analyzer > Schema 级 osAnalyzer
  termsize?: number;                          // keyword 主视角截断阈值（ignore_above），仅 textable 生效，见 leafMapping
  textable : boolean;                         // String 标了 textable: true，附 .text 子字段并入全文
  countable: boolean;                         // 字段定义项标了 countable: true
  vector?  : { dims: number; similarity: 'cosine' | 'l2' | 'dot' };   // 向量字段配置（规范化后 similarity 已填默认）
}

/** OpenSearch find 接口：在通用 Find 上增加 OpenSearch 查询相关的额外函数 */
export interface OsFind extends Find {
  /** 绑定 OpenSearch 查询的 track_total_hits，默认 false；count 会自动置为 true */
  total(total: boolean): this;
  /** 打分模式：0 不打分 / 1 仅搜索条件打分 / 2 搜索条件与正向条件均参与打分 */
  score(mode: 0 | 1 | 2): this;
  /** 获取 OpenSearch 查询结果并暂存（同一查询重复调用返回同一结果） */
  query(): Promise<any>;
}

/** 翻译的中间态：完整 OpenSearch 子句；叶子字段条件另带所属 nested path 链，供 and 语境归组 */
export interface OsCond {
  clause   : Record<string, any>;
  chain?   : string[];
  score?   : 1 | 2;    // 打分等级：1 = 搜索条件，2 = 正向条件；'search' 模式取 1，'filter' 模式取 1 与 2；缺省不参与
}

/** $search 对象形式参数：query 必填，boost 加权，logic 词间关系（all -> and，any -> or） */
export interface SearchSpec {
  query : string;
  boost?: number;
  logic?: 'all' | 'any';
}
