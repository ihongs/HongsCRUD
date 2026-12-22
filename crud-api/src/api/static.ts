import { createReadStream } from 'fs';
import { stat } from 'fs/promises';
import { resolve, sep } from 'path';
import type { Context } from 'koa';
import { STATIC_MIME } from '../types/mimeTypes';

/**
 * 网站根目录
 */
const WWW_DIR = resolve(process.env.WWW_DIR || './data/www');

/**
 * SPA 子应用：形如 app1,app2:/path/to/app2（逗号分隔，前后均无'/'，可指定目录）
 * - app1 未指定目录时默认取 WWW_DIR/app1；支持多级前缀，如 abc/def，默认 WWW_DIR/abc/def；
 * - app2:/path/to/app2 指定目录为 /path/to/app2（支持 Windows 盘符，如 app2:d:\abc\def）；
 * 请求路径 /app/foo 映射到 应用目录/foo，其下文件、目录不存在时回落到该应用的 index.html；
 * 未配置的路径不兜底（交给 nginx 等外部处理）
 */
const APPS = (() => {
  const apps = new Map<string, { uri: string; dir: string }>();
  for (const entry of String(process.env.WWW_APPS || '').split(',')) {
    const s = entry.trim();
    if (!s) continue;
    const i = s.indexOf(':');
    const app = (i >= 0 ? s.slice(0, i) : s).trim().replace(/^\/+|\/+$/g, '');
    const dir = i >= 0 ? s.slice(i + 1).trim() : '';
    if (! app) continue;
    const uri = `/${app}`;
    if (apps.has(uri)) continue;   // 同 URI 去重，先配者生效
    apps.set(uri, { uri, dir: dir ? resolve(dir) : resolve(WWW_DIR, app) });
  }
  // 前缀匹配时优先更长的 URI（如同时配置 /app 与 /app/sub）
  return [...apps.values()].sort((a, b) => b.uri.length - a.uri.length);
})();

/** 目标文件状态：目录回落到其 index.html；不存在或不是文件返回 null（target 随目录回落更新） */
async function statTarget(target: string): Promise<{ target: string; size: number; mtimeMs: number } | null> {
  try {
    let st = await stat(target);
    if (st.isDirectory()) {
      target = resolve(target, 'index.html');
      st = await stat(target);
    }
    return st.isFile() ? { target, size: st.size, mtimeMs: st.mtimeMs } : null;
  } catch {
    return null;
  }
}

/**
 * 默认静态行为：GET/HEAD 请求映射到网站目录（默认 ./data/www）。
 * 流式发送（不整文件读入内存），防路径穿越，目录请求到 index.html。
 */
export async function handleStatic(ctx: Context): Promise<void> {
  if (ctx.method !== 'GET' && ctx.method !== 'HEAD') {
    ctx.status = 405;
    ctx.set('Allow', 'GET, HEAD');
    ctx.body = { error: 'Method Not Allowed', reason: 'method_not_allowed' };
    return;
  }

  let pathname: string;
  try {
    pathname = decodeURIComponent(ctx.path);
  } catch {
    ctx.status = 400;
    return;
  }

  const app = APPS.find(a => pathname === a.uri || pathname.startsWith(a.uri + '/'));
  const rel = app ? pathname.slice(app.uri.length) : pathname;
  const top = app ? app.dir : WWW_DIR;
  let target = resolve(top, '.' + rel);
  // 防路径穿越：必须落在对应根目录内
  if (target !== top && !target.startsWith(top + sep)) {
    ctx.status = 404;
    return;
  }

  let found = await statTarget(target);
  if (! found && app) {
    // SPA 兜底：交给该应用的 index.html 处理前端路由
    found = await statTarget(resolve(app.dir, 'index.html'));
  }
  if (! found) {
    ctx.status = 404;
    return;
  }
  target = found.target;

  const ext = target.toLowerCase().substring(target.lastIndexOf('.') + 1);
  ctx.set('Content-Type', STATIC_MIME[ext] || 'application/octet-stream');
  ctx.set('X-Content-Type-Options', 'nosniff');

  // 开发期用协商缓存：允许缓存但每次带 If-None-Match 回源校验；线上由 nginx 对 /upload 等单独配置
  const etag = `W/"${found.size}-${Math.floor(found.mtimeMs / 1000)}"`;
  ctx.set('Cache-Control', 'no-cache');
  ctx.set('ETag', etag);
  if (ctx.get('if-none-match') === etag) {
    ctx.status = 304;
    return;
  }

  ctx.set('Content-Length', String(found.size));
  if (ctx.method === 'HEAD') {
    ctx.status = 200;
    return;
  }
  ctx.body = createReadStream(target);
}
