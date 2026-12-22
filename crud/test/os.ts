// Chaser 集成测试（OpenSearch 版，与 test/es.ts 同口径，验证 os 子项目独立可用）
// 运行：npm run test:os
// 前置：本地 MongoDB（mongodb://127.0.0.1:27017）与 OpenSearch（http://127.0.0.1:9200，未开 security）已启动
// 说明：add / set / delAll 的自动同步不带 refresh（见 5.1），用例里对索引显式 refresh 保证即刻可查；
//       syncDocs / syncFind 显式调用时直接传 refresh: 'wait_for'

import mongoose from 'mongoose';
import { Client } from '@opensearch-project/opensearch';
import { Chaser } from '../src/os';
import { regFunc, regRole } from '../src/index';

const MONGO_URI = 'mongodb://127.0.0.1:27017/test';
const OS_NODE   = 'http://127.0.0.1:9200';
const CTX       = { uid: 'tester', roles: ['tester'] };

// refs 数据源：regFunc 注册的 FUNCS
regFunc('test-status-refs', async () => ({
  list: [
    { _id: 'draft'    , name: '草稿'   },
    { _id: 'published', name: '已发布' },
  ],
}));
regRole('tester', ['test-status-refs']);

/* ---------- Schema：F 扁平组 / N nested 组 / S 伪删除 / Z 关自动同步 ---------- */
/* ----------        P 查询进阶 / L 全文覆盖 / M 加字段 / T 增量水位 ---------- */

const schemaF = new mongoose.Schema({
  name  : { type: String, textable: true },                                // 入全文，$text 可搜
  status: { type: String, enum: ['draft', 'published'], countable: true,
            reference: { method: 'test-status-refs' } },
  role  : { type: String, enum: ['admin', 'user']     , countable: true },
  age   : { type: Number, countable: true },
  tags  : { type: [String] },                                          // 标量数组
  extras: { type: [new mongoose.Schema({ k: String, v: Number })] },   // 扁平数组子文档（默认扁平模式）
}, { collection: 'testChaserOsF', chaser: { index: 'hongs-test-chaser-os-f' } } as any);

const schemaN = new mongoose.Schema({
  name  : { type: String, textable: true },
  status: { type: String, enum: ['a', 'b'], countable: true },
  works : { type: [new mongoose.Schema({
    tag: { type: String, enum: ['x', 'y'], countable: true },
    qty : { type: Number },
  })], nested: true },                                                 // nested 数组子文档（保留元素关联）
}, { collection: 'testChaserOsN', chaser: { index: 'hongs-test-chaser-os-n' } } as any);

const schemaS = new mongoose.Schema({
  name  : { type: String },
  status: { type: String, enum: ['on', 'off'], countable: true },
}, { collection: 'testChaserOsS', chaser: { index: 'hongs-test-chaser-os-s' }, softDelete: true } as any);

const schemaZ = new mongoose.Schema({
  name  : { type: String },
  status: { type: String, enum: ['on', 'off'], countable: true },
}, { collection: 'testChaserOsZ', chaser: { index: 'hongs-test-chaser-os-z', autoSync: false }, softDelete: true } as any);

// syncable / textable / select:false / 字段级 analyzer / nested 内文本，Schema 级 chaser.analyzer
const schemaP = new mongoose.Schema({
  name  : { type: String, textable: true },                       // 入全文，主 keyword + .text 子字段
  note  : { type: String },                                       // 默认非 textable：入索引可 find，不并入全文
  secret: { type: String, syncable: false },                      // 不入索引，find / sort / $text 均不可用
  hidden: { type: String, textable: true, select: false },        // 入索引入全文，默认不随文档返回
  status: { type: String, enum: ['draft', 'published'], countable: true },
  body  : { type: String, textable: true, analyzer: 'whitespace' },   // 字段级分词器，覆盖 chaser.analyzer
  essay : { type: String, textable: true, termsize: 0 },          // 无 keyword 视角，主字段纯 text，只搜不精确匹配
  story : { type: String, textable: true, termsize: -1 },         // keyword 不限长，超长串也能精确匹配
  memo  : { type: String, textable: true, termsize: 100 },        // 自定义截断阈值
  arts  : { type: [new mongoose.Schema({
    title: { type: String, textable: true },                      // nested 内 text 入全文
    qty  : { type: Number },
  })], nested: true },
}, { collection: 'testChaserOsP', chaser: { index: 'hongs-test-chaser-os-p', analyzer: 'simple' } } as any);
// simple / whitespace 均为 OpenSearch 内建分词器，无需安装插件

// getFullText 覆盖组（status 为码值，默认不参与全文）
const schemaL = new mongoose.Schema({
  name  : { type: String, textable: true },
  status: { type: String, enum: ['draft', 'published'] },
}, { collection: 'testChaserOsL', chaser: { index: 'hongs-test-chaser-os-l' } } as any);

// pushMapping 增量组（构造后 schema.add 加字段）
const schemaM = new mongoose.Schema({
  name: { type: String },
  age : { type: Number },
}, { collection: 'testChaserOsM', chaser: { index: 'hongs-test-chaser-os-m' } } as any);

// 增量水位组（updatedAt 由 timestamps 维护）
const schemaT = new mongoose.Schema({
  name  : { type: String },
  status: { type: String, enum: ['on', 'off'], countable: true },
}, { collection: 'testChaserOsT', chaser: { index: 'hongs-test-chaser-os-t' }, timestamps: true } as any);

const MF = mongoose.model('TestChaserOsF', schemaF);
const MN = mongoose.model('TestChaserOsN', schemaN);
const MS = mongoose.model('TestChaserOsS', schemaS);
const MZ = mongoose.model('TestChaserOsZ', schemaZ);
const MP = mongoose.model('TestChaserOsP', schemaP);
const ML = mongoose.model('TestChaserOsL', schemaL);
const MM = mongoose.model('TestChaserOsM', schemaM);
const MT = mongoose.model('TestChaserOsT', schemaT);

/** 覆盖 getFullText 追加码值标签的子类（派生文本示例） */
class LabeledChaser extends Chaser {
  protected getFullText(doc: any): string {
    return super.getFullText(doc) + ' TAG' + String(doc.status ?? '').toUpperCase();
  }
}

/* ---------- 断言工具（与 test/crud.ts 一致） ---------- */

function deepEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    if (ka.length !== kb.length) return false;
    if (!ka.every((k, i) => k === kb[i])) return false;
    return ka.every((k) => deepEqual(a[k], b[k]));
  }
  return false;
}

// hits 数组转 {value: count} 映射，消除桶内排序的不确定性
function hitMap(list: any[]): Record<string, number> {
  return Object.fromEntries((list || []).map(h => [h.value, h.count]));
}

function assert(name: string, actual: any, expected: any): void {
  const ok = deepEqual(actual, expected);
  console.log(`  ${ok ? '✓' : '✗'} ${name}`);
  if (!ok) {
    console.log(`      expected: ${JSON.stringify(expected)}`);
    console.log(`      actual  : ${JSON.stringify(actual)}`);
    process.exitCode = 1;
  }
}

async function main(): Promise<void> {
  await mongoose.connect(MONGO_URI, { dbName: 'test' });
  console.log(`Connected to ${MONGO_URI}/test`);

  const os = new Client({ node: OS_NODE });
  console.log(`OpenSearch client ready: ${OS_NODE}\n`);

  const cf = new Chaser(schemaF, MF, os);
  const cn = new Chaser(schemaN, MN, os);
  const cs = new Chaser(schemaS, MS, os);
  const cz = new Chaser(schemaZ, MZ, os);

  // 写入自动同步不带 refresh，这里显式刷新保证后续查询即刻可查
  const refresh = async (c: Chaser): Promise<void> => {
    await os.indices.refresh({ index: c.getIndex() });
  };
  // search 取命中文档的 name 集合（排序后比较，消除顺序依赖）；
  // mongo 版 limitDef 默认 1（不传 limit 只取一条），这里默认注入 10，与多命中断言相配
  const names = async (c: Chaser, params: any): Promise<string[]> => {
    const r = await c.search({ limit: 10, ...params }, CTX as any);
    return (r.list ?? []).map((d: any) => String(d.name)).sort();
  };
  // statis 实际返回 Promise，类型签名是同步，统一 await
  const statis = async (c: Chaser, params: any): Promise<any> => {
    return await (c.statis(params, CTX as any) as unknown as Promise<any>);
  };
  // 增量水位用：隔开相邻时间戳，避开毫秒取整的临界
  const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));
  // 取被拒调用的错误码（CrudError.code），未抛错返回 undefined
  const errnoOf = async (fn: () => unknown): Promise<number | undefined> => {
    try { await fn(); return undefined; }
    catch (e: any) { return e?.code; }
  };

  /* ---------- 1) 扁平组：initIndex -> add -> search / statis ---------- */
  console.log('--- 1) 扁平组：initIndex -> add -> search / statis ---');
  await MF.deleteMany({});
  await cf.initIndex();   // 删后建，保证 OpenSearch 干净

  const [ f1 ] = await (cf.add({ name: 'alpha first' , status: 'draft'    , role: 'admin', age: 20, tags: ['red', 'blue'], extras: [{ k: 'p', v: 1 }] }) as unknown as Promise<[any, string]>);
  const [ f2 ] = await (cf.add({ name: 'beta second' , status: 'draft'    , role: 'user' , age: 30, tags: ['red']        , extras: [{ k: 'q', v: 2 }] }) as unknown as Promise<[any, string]>);
  const [ f3 ] = await (cf.add({ name: 'gamma third' , status: 'published', role: 'user' , age: 40, tags: []            , extras: [{ k: 'p', v: 3 }, { k: 'q', v: 4 }] }) as unknown as Promise<[any, string]>);
  await refresh(cf);

  assert('search 全量 total = 3', (await cf.search({ mode: 'list-total' }, CTX as any)).total, 3);
  assert('search find status = draft', await names(cf, { find: { status: 'draft' } }), ['alpha first', 'beta second']);
  assert('search find 标量数组元素 tags = red', await names(cf, { find: { tags: 'red' } }), ['alpha first', 'beta second']);
  assert('search find 扁平子文档 extras.k = q', await names(cf, { find: { 'extras.k': 'q' } }), ['beta second', 'gamma third']);
  assert('search find age >= 30', await names(cf, { find: { age: { $gte: 30 } } }), ['beta second', 'gamma third']);
  assert('search $text 命中全文合并字段', await names(cf, { find: { $text: { $search: 'alpha' } } }), ['alpha first']);

  const c1 = await statis(cf, { });
  assert('statis total = 3', c1.total, 3);
  assert('statis.status', hitMap(c1.hits.status), { draft: 2, published: 1 });
  assert('statis.role', hitMap(c1.hits.role), { admin: 1, user: 2 });
  assert('statis.age', hitMap(c1.hits.age), { 20: 1, 30: 1, 40: 1 });

  const c2 = await statis(cf, { sels: { status: ['draft'] } });
  assert('statis sels 联动 total = 2', c2.total, 2);
  assert('statis sels 已选字段自身不套用（全量分布）', hitMap(c2.hits.status), { draft: 2, published: 1 });
  assert('statis sels 其他字段套用（draft 内的 role）', hitMap(c2.hits.role), { admin: 1, user: 1 });

  /* ---------- 1.5) refs：Chaser 复用脱离 Cradle 的补充函数 ---------- */
  console.log('\n--- 1.5) refs：search / statis 补充关联 ---');
  const r1s = await cf.search({ limit: 10, refs: true }, CTX as any);
  assert('search refs 键为 status', Object.keys(r1s.refs || {}).sort(), ['status']);
  assert('search refs.status 是行数组', Array.isArray(r1s.refs?.['status']), true);
  assert('search refs.status 含 draft 草稿行', !!r1s.refs?.['status']?.find((r: any) => r._id === 'draft' && r.name === '草稿'), true);
  assert('search refs.status 含 published 已发布行', !!r1s.refs?.['status']?.find((r: any) => r._id === 'published' && r.name === '已发布'), true);
  const r1n = await cf.search({ limit: 10 }, CTX as any);
  assert('search 默认不带 refs', r1n.refs, undefined);
  const r1c = await statis(cf, { refs: true });
  assert('statis refs.status 含 draft 草稿行', !!r1c.refs?.['status']?.find((r: any) => r._id === 'draft' && r.name === '草稿'), true);
  assert('statis refs: { status: 1 } 命中', Object.keys((await statis(cf, { refs: { status: 1 } })).refs || {}).sort(), ['status']);

  /* ---------- 2) 扁平组：set / delAll ---------- */
  console.log('\n--- 2) 扁平组：set / delAll ---');
  await (cf.set(String(f1._id), { age: 25 }) as unknown as Promise<[any, number]>);
  await refresh(cf);
  assert('set 后新值可查', await names(cf, { find: { age: 25 } }), ['alpha first']);
  assert('set 后旧值查不到', await names(cf, { find: { age: 20 } }), [ ]);

  const del1 = await (cf.delAll([ String(f3._id) ]) as unknown as Promise<number>);
  assert('delAll 返回删除数', del1, 1);
  await refresh(cf);
  assert('delAll 后 total = 2', (await cf.search({ mode: 'list-total' }, CTX as any)).total, 2);

  const c3 = await statis(cf, { });
  assert('statis total = 2', c3.total, 2);
  assert('statis.status', hitMap(c3.hits.status), { draft: 2 });
  assert('statis.age', hitMap(c3.hits.age), { 25: 1, 30: 1 });

  /* ---------- 3) nested 组：initIndex -> add -> search / statis ---------- */
  console.log('\n--- 3) nested 组：initIndex -> add -> search / statis ---');
  await MN.deleteMany({});
  await cn.initIndex();

  await (cn.add({ name: 'job one'  , status: 'a', works: [{ tag: 'x', qty: 5 }, { tag: 'y', qty: 6 }] }) as unknown as Promise<[any, string]>);
  await (cn.add({ name: 'job two'  , status: 'b', works: [{ tag: 'x', qty: 7 }] }) as unknown as Promise<[any, string]>);
  await (cn.add({ name: 'job three', status: 'a', works: [ ] }) as unknown as Promise<[any, string]>);
  await refresh(cn);

  assert('search 全量 total = 3', (await cn.search({ mode: 'list-total' }, CTX as any)).total, 3);
  assert('search nested 单字段 works.tag = y', await names(cn, { find: { 'works.tag': 'y' } }), ['job one']);
  assert('search nested 范围 works.qty >= 6', await names(cn, { find: { 'works.qty': { $gte: 6 } } }), ['job one', 'job two']);
  // nested 归组是元素级联动：同一 work 元素须同时满足两条件
  assert('search 同元素 tag = x 且 qty = 5 -> job one', await names(cn, { find: { 'works.tag': 'x', 'works.qty': 5 } }), ['job one']);
  assert('search 无同元素满足 tag = y 且 qty = 5 -> 空', await names(cn, { find: { 'works.tag': 'y', 'works.qty': 5 } }), [ ]);
  assert('search $text 命中', await names(cn, { find: { $text: { $search: 'three' } } }), ['job three']);

  const c4 = await statis(cn, { });
  assert('statis total = 3', c4.total, 3);
  assert('statis.status', hitMap(c4.hits.status), { a: 2, b: 1 });
  // works.tag 走 reverse_nested 取父文档数；job three 无 works 记缺失空串键
  assert('statis works.tag（父文档数 + 缺失）', hitMap(c4.hits['works.tag']), { x: 2, y: 1, '': 1 });

  const c5 = await statis(cn, { sels: { status: ['a'] } });
  assert('statis sels total = 2', c5.total, 2);
  assert('statis sels works.tag', hitMap(c5.hits['works.tag']), { x: 1, y: 1, '': 1 });

  /* ---------- 4) syncDocs 直接文档同步 ---------- */
  console.log('\n--- 4) syncDocs 直接文档同步 ---');
  await MF.deleteMany({});
  await cf.initIndex();

  const docs4 = await MF.insertMany([
    { name: 'sync one', status: 'draft', role: 'admin', age: 20 },
    { name: 'sync two', status: 'published', role: 'user', age: 30 },
  ]);
  assert('未同步前 search 查不到', (await cf.search({ mode: 'list-total' }, CTX as any)).total, 0);

  const st4 = await cf.syncDocs(docs4, { refresh: 'wait_for' });
  assert('syncDocs 统计', { total: st4.total, indexed: st4.indexed, deleted: st4.deleted, failed: st4.failed },
    { total: 2, indexed: 2, deleted: 0, failed: 0 });
  assert('syncDocs 后 search 命中', await names(cf, { }), ['sync one', 'sync two']);

  /* ---------- 5) syncFind 条件同步与全量补齐 ---------- */
  console.log('\n--- 5) syncFind 条件同步与全量补齐 ---');
  await MF.insertMany([
    { name: 'find one', status: 'draft', role: 'user', age: 40 },
    { name: 'find two', status: 'published', role: 'admin', age: 50 },
  ]);
  assert('新插入未同步（OpenSearch 仍只有 2 条）', (await cf.search({ mode: 'list-total' }, CTX as any)).total, 2);

  const st5 = await cf.syncFind({ status: 'draft' }, { refresh: 'wait_for' });
  assert('syncFind 条件统计（mongo 命中 draft 2 条）', { total: st5.total, indexed: st5.indexed, deleted: st5.deleted, failed: st5.failed },
    { total: 2, indexed: 2, deleted: 0, failed: 0 });
  assert('条件同步后 total = 3（find two 仍未同步）', (await cf.search({ mode: 'list-total' }, CTX as any)).total, 3);

  const st6 = await cf.syncFind(undefined, { refresh: 'wait_for' });   // 不传 find 即全量
  assert('syncFind 全量统计（mongo 4 条全部覆写）', { total: st6.total, indexed: st6.indexed, deleted: st6.deleted, failed: st6.failed },
    { total: 4, indexed: 4, deleted: 0, failed: 0 });
  assert('全量补齐后 total = 4', (await cf.search({ mode: 'list-total' }, CTX as any)).total, 4);

  /* ---------- 6) 伪删除：mongo 留档，OpenSearch 物理删除 ---------- */
  console.log('\n--- 6) 伪删除：mongo 留档，OpenSearch 物理删除 ---');
  await MS.deleteMany({});
  await cs.initIndex();

  const [ p1 ] = await (cs.add({ name: 'keep one', status: 'on' }) as unknown as Promise<[any, string]>);
  await (cs.add({ name: 'keep two', status: 'off' }) as unknown as Promise<[any, string]>);
  await refresh(cs);
  assert('add 后 total = 2', (await cs.search({ mode: 'list-total' }, CTX as any)).total, 2);

  const del2 = await (cs.delAll([ String(p1._id) ]) as unknown as Promise<number>);   // softDelete：mongo 置标记
  assert('delAll 返回伪删数', del2, 1);
  await refresh(cs);
  assert('伪删除后 OpenSearch total = 1', (await cs.search({ mode: 'list-total' }, CTX as any)).total, 1);
  assert('伪删除后 OpenSearch 查不到该文档', await names(cs, { find: { status: 'on' } }), [ ]);
  assert('mongo 留档（伪删记录还在）', await MS.countDocuments({ }), 2);
  const p1Doc = await MS.findById(String(p1._id)).select('+isDeleted');
  assert('mongo 伪删标记为真', (p1Doc as any)?.isDeleted, true);

  /* ---------- 7) chaser.autoSync: false：写入不自动同步，由 syncFind 补齐 ---------- */
  console.log('\n--- 7) chaser.autoSync: false -> syncFind() 补齐（含伪删记录清掉）---');
  await MZ.deleteMany({});
  await cz.initIndex();

  const [ z1 ] = await (cz.add({ name: 'lazy one', status: 'on' }) as unknown as Promise<[any, string]>);
  await (cz.add({ name: 'lazy two', status: 'off' }) as unknown as Promise<[any, string]>);
  assert('写入不自动同步：search 查不到', (await cz.search({ mode: 'list-total' }, CTX as any)).total, 0);
  assert('mongo 已写入', await MZ.countDocuments({ }), 2);

  await cz.syncFind(undefined, { refresh: 'wait_for' });   // 全量补齐
  assert('syncFind 补齐后 total = 2', (await cz.search({ mode: 'list-total' }, CTX as any)).total, 2);

  await (cz.delAll([ String(z1._id) ]) as unknown as Promise<number>);   // 伪删 mongo，不触 OpenSearch
  assert('删除也不自动同步：OpenSearch 滞后仍 total = 2', (await cz.search({ mode: 'list-total' }, CTX as any)).total, 2);

  const st7 = await cz.syncFind(undefined, { refresh: 'wait_for' });   // 全量：伪删转 delete + purge
  assert('syncFind 统计（z1 转 delete，z2 覆写）', { total: st7.total, indexed: st7.indexed, deleted: st7.deleted, failed: st7.failed },
    { total: 2, indexed: 1, deleted: 1, failed: 0 });
  assert('伪删记录被清掉：total = 1', (await cz.search({ mode: 'list-total' }, CTX as any)).total, 1);
  assert('statis total = 1', (await statis(cz, { })).total, 1);
  assert('mongo 伪删记录保留', await MZ.countDocuments({ }), 2);

  /* ---------- 8) syncable / select:false / textable / 分词器 ---------- */
  console.log('\n--- 8) 进阶组 P：syncable / select:false / textable / 分词器 ---');

  // 非 textable 字段标 analyzer：配置矛盾，构造期即报
  const schemaBad1 = new mongoose.Schema(
    { n: { type: Number, analyzer: 'standard' } }, { collection: 'testChaserOsBad1' } as any);
  assert('非 textable 字段标 analyzer 构造抛 INTERNEL_ERROR', await errnoOf(() => new Chaser(schemaBad1, undefined, os)), -32603);
  // String 未开 textable 却标 analyzer：同样矛盾
  const schemaBad3 = new mongoose.Schema(
    { s: { type: String, analyzer: 'standard' } }, { collection: 'testChaserOsBad3' } as any);
  assert('String 非 textable 标 analyzer 构造抛 INTERNEL_ERROR', await errnoOf(() => new Chaser(schemaBad3, undefined, os)), -32603);
  // countable 却 syncable: false：同为配置矛盾
  const schemaBad2 = new mongoose.Schema(
    { s: { type: String, countable: true, syncable: false } }, { collection: 'testChaserOsBad2' } as any);
  assert('countable 且 syncable:false 构造抛 INTERNEL_ERROR', await errnoOf(() => new Chaser(schemaBad2, undefined, os)), -32603);

  const cp = new Chaser(schemaP, MP, os);
  await MP.deleteMany({});
  await cp.initIndex();

  const mapP = cp.getMapping().properties as Record<string, any>;
  assert('mapping：String 主类型 keyword，textable 附 .text 子字段并落 chaser.analyzer', mapP.name,
    { type: 'keyword', ignore_above: 256, fields: { text: { type: 'text', analyzer: 'simple' } } });
  assert('mapping：字段级 analyzer 覆盖 chaser.analyzer（.text 子字段上）', mapP.body.fields.text.analyzer, 'whitespace');
  assert('mapping：非 textable 的 String 为纯 keyword', mapP.note, { type: 'keyword', ignore_above: 256 });
  assert('mapping：合并字段取 chaser.analyzer', mapP.fullText, { type: 'text', analyzer: 'simple' });
  assert('mapping：同步戳为 date', mapP.syncTime, { type: 'date' });
  assert('mapping：syncable:false 字段不出现', 'secret' in mapP, false);
  assert('mapping：select:false 字段照常入索引', mapP.hidden.type, 'keyword');
  assert('mapping：termsize:0 无 keyword 视角，主字段纯 text', mapP.essay, { type: 'text', analyzer: 'simple' });
  assert('mapping：termsize:-1 的 keyword 不限长', mapP.story,
    { type: 'keyword', fields: { text: { type: 'text', analyzer: 'simple' } } });
  assert('mapping：termsize:n 落为 ignore_above', mapP.memo,
    { type: 'keyword', ignore_above: 100, fields: { text: { type: 'text', analyzer: 'simple' } } });
  assert('mapping：nested 容器声明 strict 与子字段', mapP.arts,
    { type: 'nested', dynamic: 'strict', properties: {
      title: { type: 'keyword', ignore_above: 256, fields: { text: { type: 'text', analyzer: 'simple' } } },
      qty  : { type: 'double' },
    } });

  assert('getSyncable：点号路径齐全、排除 syncable:false', [ ...cp.getSyncable() ].sort(),
    ['arts.qty', 'arts.title', 'body', 'essay', 'hidden', 'memo', 'name', 'note', 'status', 'story']);
  assert('getTextable：仅 textable:true 的 String，排除 note / status', [ ...cp.getTextable() ].sort(),
    ['arts.title', 'body', 'essay', 'hidden', 'memo', 'name', 'story']);
  assert('getCountable', [ ...cp.getCountable() ].sort(), ['status']);

  const osMapP = (await os.indices.getMapping({ index: cp.getIndex() }))?.body as any;
  assert('OpenSearch 侧 mapping：analyzer 已落地', osMapP[cp.getIndex()].mappings.properties.body.fields.text.analyzer, 'whitespace');

  const [ p8 ] = await (cp.add({
    name: 'paper one', note: 'zebra coffee', secret: 'topsecret', hidden: 'hid-one',
    status: 'draft', body: 'BodyText', essay: 'tale of two cities', story: 'y'.repeat(300), memo: 'keep short',
    arts: [{ title: 'deep art', qty: 2 }],
  }) as unknown as Promise<[any, string]>);
  await refresh(cp);

  assert('find syncable:false 字段抛 PARAMS_INVALID', await errnoOf(() => cp.search({ find: { secret: 'x' } }, CTX as any)), -32602);
  assert('sort syncable:false 字段抛 PARAMS_INVALID', await errnoOf(() => cp.search({ sort: { secret: 1 } }, CTX as any)), -32602);
  assert('$text 搜不到 syncable:false 的内容', await names(cp, { find: { $text: { $search: 'topsecret' } } }), [ ]);
  assert('$text 搜不到非 textable 的内容', await names(cp, { find: { $text: { $search: 'zebra' } } }), [ ]);
  assert('非 textable 仍可 find 精确查', await names(cp, { find: { note: 'zebra coffee' } }), ['paper one']);
  assert('$text 命中 nested 子文档内文本', await names(cp, { find: { $text: { $search: 'deep' } } }), ['paper one']);
  assert('$text 命中普通 text 字段', await names(cp, { find: { $text: { $search: 'paper' } } }), ['paper one']);

  // termsize 只改 mapping，查询侧不做判断：0 的字段等值静默不命中，-1 的超长串照常精确匹配
  assert('termsize:0 的字段照常入全文', await names(cp, { find: { $text: { $search: 'cities' } } }), ['paper one']);
  assert('termsize:0 的字段等值静默不命中', await names(cp, { find: { essay: 'tale of two cities' } }), [ ]);
  assert('termsize:-1 的超长串（300 字符）仍可精确匹配', await names(cp, { find: { story: 'y'.repeat(300) } }), ['paper one']);

  const hidHit = await cp.search({ find: { hidden: 'hid-one' }, limit: 10, mode: 'list-total' }, CTX as any);
  assert('select:false 字段可查', hidHit.total, 1);
  assert('list 默认不含 select:false 字段', (hidHit.list?.[0] as any)?.hidden, undefined);
  const hidCol = await cp.search({ find: { hidden: 'hid-one' }, cols: { hidden: 1 }, limit: 10 }, CTX as any);
  assert('cols 指定可取出 select:false 字段', (hidCol.list?.[0] as any)?.hidden, 'hid-one');

  const c8 = await statis(cp, { });
  assert('statis.status', hitMap(c8.hits.status), { draft: 1 });

  // $search：字段级分词匹配，符号对齐 mongo 的 $text.$search（mongo 社区版无此能力）
  await (cp.add({ name: 'body two', status: 'published', body: 'hello big world' }) as unknown as Promise<[any, string]>);
  await refresh(cp);
  assert('$search 单字段分词命中', await names(cp, { find: { body: { $search: 'hello world' } } }), ['body two']);
  assert('$search 默认 or 任一命中', await names(cp, { find: { body: { $search: 'hello missing' } } }), ['body two']);
  assert('$searchLogic 旧写法已取消抛 PARAMS_INVALID', await errnoOf(() => cp.search({ find: { body: { $search: 'hello', $searchLogic: 'all' } } }, CTX as any)), -32602);
  assert('$searchBoost 旧写法已取消抛 PARAMS_INVALID', await errnoOf(() => cp.search({ find: { body: { $search: 'hello', $searchBoost: 2 } } }, CTX as any)), -32602);
  assert('$search 对象形式命中', await names(cp, { find: { body: { $search: { query: 'hello world', logic: 'all' } } } }), ['body two']);
  assert('$search 对象 logic all 缺词不命中', await names(cp, { find: { body: { $search: { query: 'hello missing', logic: 'all' } } } }), [ ]);
  assert('$search 对象 logic any + boost 任一命中', await names(cp, { find: { body: { $search: { query: 'hello missing', logic: 'any', boost: 2 } } } }), ['body two']);
  assert('$search 对象 query 非字符串抛 PARAMS_INVALID', await errnoOf(() => cp.search({ find: { body: { $search: { query: 1 } } } }, CTX as any)), -32602);
  assert('$search 非 text 字段抛 PARAMS_INVALID', await errnoOf(() => cp.search({ find: { status: { $search: 'x' } } }, CTX as any)), -32602);

  // 顶层 $text：$path / $logic / $boost / 兼容 mongo $text；字段级 $vector 已移除
  assert('$text 显式 $path + $logic all 命中', await names(cp, { find: { $text: { $search: 'hello world', $path: ['body'], $logic: 'all' } } }), ['body two']);
  assert('$text 显式 $path 缺词不命中', await names(cp, { find: { $text: { $search: 'hello missing', $path: 'body', $logic: 'all' } } }), [ ]);
  assert('$text 多 $path 默认 or 命中', await names(cp, { find: { $text: { $search: 'paper hello', $path: ['name', 'body'], $boost: 2 } } }), ['body two', 'paper one']);
  assert('$text 非 textable $path 抛 PARAMS_INVALID', await errnoOf(() => cp.search({ find: { $text: { $search: 'x', $path: 'note' } } }, CTX as any)), -32602);
  assert('$text 非顶层抛 PARAMS_INVALID', await errnoOf(() => cp.search({ find: { $and: [{ $text: { $search: 'x' } }] } }, CTX as any)), -32602);
  assert('字段级 $vector 已移除抛 PARAMS_INVALID', await errnoOf(() => cp.search({ find: { body: { $vector: { query: [1, 2, 3] } } } }, CTX as any)), -32602);

  // 有 select:false 可同步字段时 set 降级 syncFind 回查（含 +field 补偿），改后新值可查
  await (cp.set(String(p8._id), { note: 'zebra tea' }) as unknown as Promise<[any, number]>);
  await refresh(cp);
  assert('set 降级回查后新值可查', await names(cp, { find: { note: 'zebra tea' } }), ['paper one']);

  /* ---------- 9) getFullText 覆盖，只跑 syncFind() 即生效 ---------- */
  console.log('\n--- 9) getFullText 覆盖：追加标签，只跑 syncFind() 即生效 ---');
  await ML.deleteMany({});
  const cplain = new Chaser(schemaL, ML, os);
  await cplain.initIndex();

  await (cplain.add({ name: 'labeled one', status: 'draft' }) as unknown as Promise<[any, string]>);
  await refresh(cplain);
  assert('默认全文无标签：$text TAGDRAFT 不命中', await names(cplain, { find: { $text: { $search: 'TAGDRAFT' } } }), [ ]);

  const cl = new LabeledChaser(schemaL, ML, os);
  await cl.syncFind(undefined, { refresh: 'wait_for' });   // 只重同步文档，不重建索引
  assert('覆盖后 $text 命中追加的标签', await names(cl, { find: { $text: { $search: 'TAGDRAFT' } } }), ['labeled one']);
  assert('覆盖后原文照常命中', await names(cl, { find: { $text: { $search: 'labeled' } } }), ['labeled one']);

  /* ---------- 10) pushMapping 增量推送与 dynamic:'strict' ---------- */
  console.log('\n--- 10) pushMapping 增量推送与 dynamic:strict ---');
  await MM.deleteMany({});
  const cm = new Chaser(schemaM, MM, os);
  await cm.initIndex();
  await (cm.add({ name: 'm one', age: 10 }) as unknown as Promise<[any, string]>);
  await refresh(cm);
  assert('初始 1 条', (await cm.search({ mode: 'list-total' }, CTX as any)).total, 1);

  schemaM.add({ nick: { type: String } });                 // Schema 加字段
  assert('旧实例 mapping 不含新字段（构造期缓存）', 'nick' in cm.getMapping().properties, false);
  const cm2 = new Chaser(schemaM, MM, os);                 // 须重新构造才有新 mapping
  assert('新实例 mapping 含新字段', 'nick' in cm2.getMapping().properties, true);

  assert('pushMapping 返回新增字段', await cm2.pushMapping(), ['nick']);
  assert('再推无新增', await cm2.pushMapping(), [ ]);
  const osMapM = (await os.indices.getMapping({ index: cm2.getIndex() }))?.body as any;
  const osPropsM = osMapM[cm2.getIndex()].mappings.properties;
  assert('OpenSearch 侧旧字段定义不变', osPropsM.name, cm2.getMapping().properties.name);
  assert('OpenSearch 侧新字段已入 mapping', osPropsM.nick, { type: 'keyword', ignore_above: 256 });

  await MM.updateOne({ name: 'm one' }, { $set: { nick: 'nicky' } });   // 绕过 Chaser，OpenSearch 滞后
  assert('回填前新字段查不到', await names(cm2, { find: { nick: 'nicky' } }), [ ]);
  const st10 = await cm2.syncFind(undefined, { refresh: 'wait_for' });
  assert('syncFind 回填统计', { total: st10.total, indexed: st10.indexed, deleted: st10.deleted, failed: st10.failed },
    { total: 1, indexed: 1, deleted: 0, failed: 0 });
  assert('回填后新字段可查', await names(cm2, { find: { nick: 'nicky' } }), ['m one']);

  let strictErr: any;
  try {
    await os.index({ index: cm2.getIndex(), id: 'bogus-1', body: { name: 'bogus doc', bogus: true } });
  } catch (e) { strictErr = e; }
  assert('dynamic strict：未声明字段直接写 OpenSearch 被拒', /strict/i.test(String(strictErr?.message ?? '')), true);
  await refresh(cm2);
  assert('被拒写入未入库', (await cm2.search({ mode: 'list-total' }, CTX as any)).total, 1);

  /* ---------- 11) 同步进阶：增量水位 / 孤立清理 / syncCull / 全量重建 ---------- */
  console.log('\n--- 11) 同步进阶：增量水位 / 孤立清理 / syncCull / 全量重建 ---');
  await MT.deleteMany({});
  const ct = new Chaser(schemaT, MT, os);
  await ct.initIndex();

  await MT.insertMany([ { name: 'inc one', status: 'on' }, { name: 'inc two', status: 'off' } ]);
  const st11a = await ct.syncFind(undefined, { refresh: 'wait_for' });
  assert('全量同步统计', { total: st11a.total, indexed: st11a.indexed, deleted: st11a.deleted, failed: st11a.failed },
    { total: 2, indexed: 2, deleted: 0, failed: 0 });

  await sleep(30);
  const t1 = new Date();   // 增量水位 1
  await sleep(30);
  await MT.insertMany([ { name: 'inc three', status: 'on' } ]);
  await sleep(30);
  const t2 = new Date();   // 增量水位 2
  await sleep(30);
  await MT.insertMany([ { name: 'inc four', status: 'off' } ]);

  const st11b = await ct.syncFind({ updatedAt: { $gte: t1 } }, { refresh: 'wait_for' });
  assert('增量同步只碰水位后的文档', { total: st11b.total, indexed: st11b.indexed, deleted: st11b.deleted, failed: st11b.failed },
    { total: 2, indexed: 2, deleted: 0, failed: 0 });
  assert('增量后 total = 4', (await ct.search({ mode: 'list-total' }, CTX as any)).total, 4);
  const st11c = await ct.syncFind({ updatedAt: { $gte: t2 } }, { refresh: 'wait_for' });
  assert('更晚水位只碰最后一条', st11c.total, 1);

  // 孤立记录：mongo 不存在、直接塞进 OpenSearch 且同步戳已旧的文档（id 用合法 ObjectId 形态，
  // 现实中的孤立记录来自 mongo 侧硬删 / 索引滞后，id 本就由 mongo 产生）
  await os.index({
    index: ct.getIndex(), id: '0123456789abcdef01234567',
    body: { name: 'orphan one', status: 'on', fullText: 'orphan one', syncTime: new Date(Date.now() - 60000) },
  });
  await refresh(ct);
  const orphanHit = await ct.search({ find: { name: 'orphan one' }, limit: 10, mode: 'list-total' }, CTX as any);
  assert('孤立记录 OpenSearch 命中但回 mongo 丢弃', { total: orphanHit.total, list: orphanHit.list }, { total: 1, list: [ ] });

  const st11d = await ct.syncFind(undefined, { refresh: 'wait_for' });   // 全量：补齐 + 收尾 purge
  assert('全量同步清掉孤立记录', { total: st11d.total, indexed: st11d.indexed, deleted: st11d.deleted, failed: st11d.failed },
    { total: 4, indexed: 4, deleted: 1, failed: 0 });
  assert('孤立记录已清', (await ct.search({ mode: 'list-total' }, CTX as any)).total, 4);

  // 单独 syncCull：把某条 OpenSearch 文档的同步戳改旧，按水位删除（since 早于最近一次全量同步）
  const staleDoc = await MT.findOne({ name: 'inc one' });
  await os.index({
    index: ct.getIndex(), id: String((staleDoc as any)?._id),
    body: { name: 'inc one', status: 'on', syncTime: new Date(Date.now() - 120000) },
  });
  await refresh(ct);
  assert('旧同步戳文档仍在索引', (await ct.search({ mode: 'list-total' }, CTX as any)).total, 4);
  const purge = await ct.syncCull({ since: new Date(Date.now() - 60000), refresh: true });
  assert('syncCull 按水位删除', { total: purge.total, indexed: purge.indexed, deleted: purge.deleted, failed: purge.failed },
    { total: 1, indexed: 0, deleted: 1, failed: 0 });
  assert('删除后 total = 3', (await ct.search({ mode: 'list-total' }, CTX as any)).total, 3);
  await ct.syncFind({ name: 'inc one' }, { refresh: 'wait_for' });   // 条件同步补回
  assert('补回后 total = 4', (await ct.search({ mode: 'list-total' }, CTX as any)).total, 4);

  assert('syncCull 不传 since 抛 PARAMS_INVALID', await errnoOf(() => ct.syncCull({ refresh: true } as any)), -32602);

  // 全量重建：改字段类型 / 分词只能走这条（有空窗）
  await ct.initIndex();
  assert('重建后索引为空', (await ct.search({ mode: 'list-total' }, CTX as any)).total, 0);
  const st11e = await ct.syncFind(undefined, { refresh: 'wait_for' });
  assert('重建后全量回填', { total: st11e.total, indexed: st11e.indexed, deleted: st11e.deleted, failed: st11e.failed },
    { total: 4, indexed: 4, deleted: 0, failed: 0 });
  const c11 = await statis(ct, { });
  assert('重建后 statis.total', c11.total, 4);
  assert('重建后 statis.status', hitMap(c11.hits.status), { on: 2, off: 2 });

  /* ---------- 12) 顶层 $vect：多个向量字段 / 默认 path / 预过滤 / 校验 ---------- */
  console.log('\n--- 12) 顶层 $vect ---');
  const schemaV = new mongoose.Schema({
    name     : { type: String, textable: true },
    status   : { type: String },
    embedding: { type: [Number], vector: { dims: 3, similarity: 'cosine' } },
    image    : { type: [Number], vector: { dims: 3, similarity: 'cosine' } },
  }, { collection: 'testOsChaserV', chaser: { index: 'hongs-test-os-chaser-v' } } as any);
  const MV = mongoose.model('TestOsChaserV', schemaV);
  const cv = new Chaser(schemaV, MV, os);
  await MV.deleteMany({ });
  await cv.initIndex();
  await (cv.add({ name: 'v alpha', status: 'on' , embedding: [1, 0, 0], image: [0, 1, 0] }) as unknown as Promise<[any, string]>);
  await (cv.add({ name: 'v beta' , status: 'on' , embedding: [0, 1, 0], image: [0.8, 0.6, 0] }) as unknown as Promise<[any, string]>);
  await (cv.add({ name: 'v gamma', status: 'off', embedding: [0.7, 0.7, 0], image: [0, 0, 1] }) as unknown as Promise<[any, string]>);
  await refresh(cv);
  const vecNames = async (params: any): Promise<string[]> =>
    ((await cv.search({ limit: 10, ...params }, CTX as any)).list ?? []).map((d: any) => String(d.name));

  assert('$vect 默认 path 取首个向量字段并按相似度排序', await vecNames({ find: { $vect: { $vector: [1, 0, 0], $limit: 2 } } }), ['v alpha', 'v gamma']);
  assert('$vect 指定 $path=image', await vecNames({ find: { $vect: { $path: 'image', $vector: [0, 1, 0], $limit: 2 } } }), ['v alpha', 'v beta']);
  assert('$vect + 普通过滤预过滤', await vecNames({ find: { $vect: { $vector: [1, 0, 0], $limit: 1 }, status: 'off' } }), ['v gamma']);
  assert('$vect + $text + 普通过滤', await vecNames({ find: { $text: { $search: 'v alpha', $logic: 'all' }, $vect: { $vector: [0, 1, 0], $limit: 3 }, status: 'on' } }), ['v alpha']);
  assert('$vect + $text 并存时均参与打分', ((await cv.search({
    find: { $text: { $search: 'v', $boost: 10 }, $vect: { $vector: [1, 0, 0], $limit: 3, $boost: 1 } },
  }, CTX as any)).list?.[0] as any)?.name, 'v alpha');
  assert('$vect statis 抛 PARAMS_INVALID', await errnoOf(() => cv.statis({ find: { $vect: { $vector: [1, 0, 0] } } } as any, CTX as any)), -32602);
  assert('嵌套 $vect 抛 PARAMS_INVALID', await errnoOf(() => cv.search({ find: { $and: [{ $vect: { $vector: [1, 0, 0] } }] } }, CTX as any)), -32602);
  assert('$vect 维度不符抛 PARAMS_INVALID', await errnoOf(() => cv.search({ find: { $vect: { $vector: [1, 0] } } }, CTX as any)), -32602);
  assert('$vect 默认 path 无向量字段抛 PARAMS_INVALID', await errnoOf(() => cp.search({ find: { $vect: { $vector: [1, 0, 0] } } }, CTX as any)), -32602);

  await cv.dropIndex();
  await MV.collection.drop().catch(() => {});

  /* ---------- 收尾 ---------- */
  await Promise.all([ cf, cn, cs, cz, cp, cplain, cm2, ct ].map(c => c.dropIndex()));
  await mongoose.disconnect();
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
