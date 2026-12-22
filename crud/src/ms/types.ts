// AI 注意：我有对齐强迫症，不要删除用于对齐的空格

/** 分词器：输入文本，返回词条数组 */
export type MsSegmenter = (text: string) => string[];

/** Chaser 扩展选项：MS 检索的可调项，随 new Schema(definition, { chaser: { ... } }) 传入 */
export interface ChaserOpts {
  /** 分词器，默认 intlSegmenter；可换 buildJiebaSegmenter / 自定义 */
  segmenter?: MsSegmenter;
  /** 是否由组件自动建 text 索引，默认 false；自行创建索引时保持不设 / false */
  autoIndex?: boolean;
  /** 全文字段名，默认 '_text'  */
  fullText? : string;
  /** 打分字段名，默认 '_score' */
  scoreKey? : string;
}

/** Chaser 选项的规范化形式（默认值已填，见 4.1） */
export interface MsOpts {
  segmenter: MsSegmenter;
  autoIndex: boolean;
  fullText : string;
  scoreKey : string;
}
