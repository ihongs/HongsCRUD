// AI 注意：我有对齐强迫症，不要删除用于对齐的空格

/** 分词器：输入文本，返回词条数组 */
export type MsSegmenter = (text: string) => string[];

/** Schema 级扩展选项：MS 检索的可调项，随 new Schema(definition, options) 传入 */
export interface MsSchemaOpts {
  /** 分词器，默认 intlSegmenter；可换 buildJiebaSegmenter / 自定义 */
  msSegmenter?: MsSegmenter;
  /** 是否由组件自动建 text 索引，默认 false；自行创建索引时保持不设 / false */
  msAutoIndex?: boolean;
  /** 全文字段名，默认 '_text' */
  msFullText?: string;
  /** 打分字段名，默认 '_score' */
  msScoreKey?: string;
}

/** Schema 搜索配置项 */
export interface MsOpts {
  segmenter: MsSegmenter;
  fullText : string;
  scoreKey : string;
}
