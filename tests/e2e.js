/* E2E: страница + подменённый REST API Яндекс Диска (page.route).
   Запуск: node tests/e2e.js  (нужен playwright, предустановлен) */
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const results = [];
const check = (name, ok, extra) => { results.push([name, !!ok]); console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); };

/* --- маленький валидный JPEG-подобный PNG для превью (браузеру всё равно) --- */
function png(w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h, 0x80);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const chunk = (t, d) => { const b = Buffer.alloc(8 + d.length + 4); b.writeUInt32BE(d.length, 0); b.write(t, 4); d.copy(b, 8);
    const crc = require('zlib').crc32 ? zlib.crc32(Buffer.concat([Buffer.from(t), d])) : 0; b.writeUInt32BE(crc >>> 0, 8 + d.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/* --- состояние фейкового Диска --- */
const DIRS = new Set(['disk:', 'disk:/Архив', 'disk:/Архив/LM-1043', 'disk:/Архив/LM-1043/part2', 'disk:/Архив/LM-2001',
  /* съёмки по структуре SK: моделька (лук/артикул) и оптика (бренд/артикул) */
  'disk:/Архив/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST', 'disk:/Архив/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/1', 'disk:/Архив/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/1/74595_модель',
  'disk:/Архив/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/1/74596_модель', 'disk:/Архив/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/видео',
  'disk:/Архив/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/1/74598_модель', 'disk:/Архив/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/2',
  'disk:/КАТАЛОГ', 'disk:/КАТАЛОГ/00_АРХИВ', 'disk:/КАТАЛОГ/00_АРХИВ/2026-11-01_SV_ПРЕДМЕТКА',
  'disk:/Архив/2026-09-21_SV_ОПТИКА_N', 'disk:/Архив/2026-09-21_SV_ОПТИКА_N/maxmara_оптика', 'disk:/Архив/2026-09-21_SV_ОПТИКА_N/maxmara_оптика/75327_оптика_N',
  /* общий диск Яндекс 360 (метка TESTVD): свои адреса API, пути vd:<метка>:disk:/… */
  'vd:TESTVD:disk:', 'vd:TESTVD:disk:/01_ИСХОДНИКИ', 'vd:TESTVD:disk:/01_ИСХОДНИКИ/2026-11-06_SV_ПРЕДМЕТКА_VD',
  'vd:TESTVD:disk:/01_ИСХОДНИКИ/2026-11-06_SV_ПРЕДМЕТКА_VD/zarina', 'vd:TESTVD:disk:/01_ИСХОДНИКИ/2026-11-06_SV_ПРЕДМЕТКА_VD/zarina/76001_предм']);
const FILES = new Map([
  ['disk:/Архив/LM-1043/a.jpg', Buffer.from('A'.repeat(100))],
  ['disk:/Архив/LM-1043/b.jpg', Buffer.from('B'.repeat(200))],
  ['disk:/Архив/LM-1043/part2/c.jpg', Buffer.from('C'.repeat(300))],
  ['disk:/Архив/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/1/IMG_0101.jpg', Buffer.from('M'.repeat(120))],
  ['disk:/Архив/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/1/74595_модель/manekin.jpg', Buffer.from('N'.repeat(130))],
  ['disk:/Архив/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/1/74596_модель/manekin2.jpg', Buffer.from('Q'.repeat(140))],
  ['disk:/Архив/2026-09-21_SV_ОПТИКА_N/maxmara_оптика/75327_оптика_N/s1.jpg', Buffer.from('S'.repeat(150))],
  ['disk:/Архив/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/2/other-look.jpg', Buffer.from('O'.repeat(160))],
  ['disk:/Архив/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/видео/clip.mp4', Buffer.from('V'.repeat(500))],
  ['disk:/Архив/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/видео/.DS_Store', Buffer.from('x')],
  ['vd:TESTVD:disk:/01_ИСХОДНИКИ/2026-11-06_SV_ПРЕДМЕТКА_VD/zarina/76001_предм/p1.jpg', Buffer.from('P'.repeat(110))],
  ['vd:TESTVD:disk:/01_ИСХОДНИКИ/2026-11-06_SV_ПРЕДМЕТКА_VD/zarina/76001_предм/p2.jpg', Buffer.from('R'.repeat(115))],
]);
const VD_CALLS = [];
const log = [];
const DOWNLOADS = [];
const DOWNLOADS_REFERER = [];
const ZIPS = new Map();
const zipVersions = (name) => [...ZIPS.entries()].filter(([p]) => p.endsWith('/' + name + '.zip'));
const latestZip = (name) => zipVersions(name).at(-1)?.[1] || [];
const SPEED_PUTS = [], SPEED_GETS = [], SPEED_OBJ = new Map();
/* загрузка через Облако: части многочастной загрузки, операции Диска «забрать по ссылке» */
const CLOUD_PARTS = new Map(), OPS = new Map(), CLOUD_FETCH = [], CLOUD_FETCH_FAIL = new Set(), REMOVED = [];
let CLOUD_START_FAIL = false;   /* пробные файлы проверки скорости в Облаке */
const UPLOADS = [];   /* что и в каком порядке залито на Диск */
const FRESH = new Map();   /* как у Яндекса: новый файл появляется в списке папки не сразу */
const CLOUD = new Map();
const MPU = new Map();
const MPU_PARTS = [];
const WHOLE = [];   /* ключ в бакете -> путь архива */   /* путь .zip на Диске -> имена внутри архива */
const PREVIEW_CALLS = { single: 0, batch: 0, big: 0 };
const CLIENT_REPORTS = [];
const NO_PREVIEW = new Set();   /* кадры, у которых Яндекс «забыл» сделать превью */
const OWN_GETS = []; let OWN_NOCORS = false;   /* сам файл из Облака для своего превью; OWN_NOCORS — Облако не отдаёт его странице */
/* режим «превью заблокировано»: файлы — настоящие картинки, их будут уменьшать в браузере */
if (process.env.BLOCK_PREVIEW) for (const k of [...FILES.keys()]) FILES.set(k, png(60, 40));
const md5 = (b) => require('crypto').createHash('md5').update(b).digest('hex');
const TRASHED = [], MOVED = [], ZIPPART_CALLS = [];
const CRC_CALLS = [], ZIP_SLICES = [];
let ZIPPART_FAIL_ONCE = null, ZIPPART_BAD = null;   /* ZIPPART_BAD — файл, который Яндекс не отдаёт (HTTP 500) */   /* оборвать один кусок архива — страница должна повторить */   /* что ушло в Корзину Диска / перенесено между этапами */
let ZIP_RESPONSE_HOLD = null;
const PROPS = new Map();   /* custom_properties папок (сводка съёмки) */
let LIST_FAIL = null;   /* список этих папок Диск «не отдаёт» (403) — проверка сверки витрины */
let LIST_SLOW = null;   /* {re, ms}: списки этих папок Диск отдаёт с задержкой — «Сайт» большой и читается долго */
const TRANSFER_HOLD = {};
let CLOUD_PUT_FAIL = null, UPLOAD_FAIL = null;   /* {re, n}: n раз «уронить» загрузку куска в Облако (по началу содержимого) / файла на Диск (по пути) */
const RID_GEN = new Map();   /* путь -> поколение: файл убрали и положили заново — у новой копии другой resource_id */
/* как на Яндекс Диске: перенос и переименование resource_id не меняют (RID_KEEP: новый путь -> id до переноса) */
const RID_KEEP = new Map();
const ridOf = p => (!RID_GEN.get(p) && RID_KEEP.get(p)) || ('1130000000000001:' + md5(Buffer.from(p + '|' + (RID_GEN.get(p) || 0))));
const meta = (p) => {
  const name = p.split('/').pop();
  if (DIRS.has(p)) return { path: p, name, type: 'dir', modified: '2026-11-0' + (p.length % 9) + 'T10:00:00+00:00', ...(PROPS.has(p) ? { custom_properties: PROPS.get(p) } : {}) };
  const b = FILES.get(p);
  return { path: p, name, type: 'file', size: b.length, md5: md5(b), modified: '2026-11-04T10:00:00+00:00',
    resource_id: ridOf(p),
    preview: 'https://downloader.disk.yandex.ru/preview/x?p=' + encodeURIComponent(p) };
};
const API = 'https://cloud-api.yandex.net/v1/disk';
const CORS = { 'Access-Control-Allow-Origin': '*' };

async function route(r) {
  const req = r.request();
  const u = new URL(req.url());
  const q = Object.fromEntries(u.searchParams);
  const m = req.method();
  const json = (code, obj) => r.fulfill({ status: code, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(obj) });
  const pauseTransfer = async (paths) => {
    const hold = TRANSFER_HOLD[q.a];
    if (hold && paths.some(p => hold.re.test(p))) { hold.hit = true; await hold.resume; }
  };
  const pauseZip = async (op, target) => {
    const hold = ZIP_RESPONSE_HOLD;
    if (hold && hold.op === op && !hold.hit && target.endsWith(hold.name + '.zip')) { hold.hit = true; await hold.wait; }
  };
  log.push(m + ' ' + u.pathname + ' ' + (q.path || q.p || ''));
  if (u.host === 'cloud-api.yandex.net') {
    if (req.headers()['authorization'] !== 'OAuth TESTTOKEN') return json(401, { message: 'no auth' });
    const p = /(^|:)disk:\/$/.test(q.path || '') ? q.path.slice(0, -1) : q.path;   /* корень диска: «disk:/» = «disk:» */
    if (u.pathname === '/v1/disk' || u.pathname === '/v1/disk/') return json(200, { user: { login: 'masha', display_name: 'Маша' } });
    /* общий диск: только свои адреса и только пути vd:…; в списках пути — без метки (худший случай) */
    let pn = u.pathname, vdMode = false;
    const vdPath = /^vd:/.test(q.path || '') || /^vd:/.test(q.from || '');
    if (pn.indexOf('/v1/disk/virtual-disks/resources') === 0) {
      if (!vdPath) return json(400, { error: 'DiskPathFormatError', message: 'нужен путь общего диска' });
      VD_CALLS.push(m + ' ' + pn);
      pn = pn.replace('/virtual-disks', '');
      vdMode = true;
    } else if (pn.indexOf('/v1/disk/resources') === 0 && vdPath) return json(400, { error: 'DiskPathFormatError', message: 'путь общего диска — в /virtual-disks' });
    const vmeta = x => { const o = meta(x); if (vdMode) o.path = o.path.replace(/^vd:[^:]+:/, ''); return o; };
    if (pn === '/v1/disk/resources' && m === 'GET') {
      if (LIST_SLOW && LIST_SLOW.re.test(p)) await new Promise(res => setTimeout(res, LIST_SLOW.ms));
      if (LIST_FAIL && LIST_FAIL.test(p)) return json(403, { error: 'тест: Диск не отдал список' });
      if (q.fields && (DIRS.has(p) || FILES.has(p))) {
        const data = vmeta(p);
        return json(200, Object.fromEntries(q.fields.split(',').filter(k => k in data).map(k => [k, data[k]])));
      }
      if (DIRS.has(p)) {
        const kids = [...DIRS, ...FILES.keys()].filter(x => x !== p && x.slice(0, x.lastIndexOf('/')) === p && !(FRESH.has(x) && Date.now() - FRESH.get(x) < 3000)).sort();
        const off = +q.offset || 0, lim = +q.limit || 20;
        return json(200, { ...vmeta(p), _embedded: { items: kids.slice(off, off + lim).map(vmeta), total: kids.length } });
      }
      if (FILES.has(p)) return json(200, vmeta(p));
      return json(404, { message: 'not found' });
    }
    if (pn === '/v1/disk/resources' && m === 'PUT') { if (DIRS.has(p)) return json(409, { message: 'exists' }); DIRS.add(p); return json(201, {}); }
    if (pn === '/v1/disk/resources' && m === 'DELETE') { if (!FILES.has(p) && !DIRS.has(p)) return json(404, { message: 'nf' }); FILES.delete(p); DIRS.delete(p); (q.permanently === 'true' ? REMOVED : TRASHED).push(p); return r.fulfill({ status: 204, headers: CORS, body: '' }); }
    if (pn.indexOf('/v1/disk/operations/') === 0) return json(200, { status: OPS.get(pn.split('/').pop()) || 'failed' });
    /* с октября 2026 Яндекс не отдаёт папки архивом */
    if (pn === '/v1/disk/resources/download' && DIRS.has(p)) return json(500, { error: 'InternalServerError', message: 'Ошибка сервера.' });
    if (pn === '/v1/disk/resources/download') return json(200, { href: 'https://downloader.disk.yandex.ru/dl?p=' + encodeURIComponent(p) });
    if (pn === '/v1/disk/resources/upload') {
      /* как у Яндекса: нет папки — 409; файл есть, а перезаписывать нельзя — 409 */
      if (!DIRS.has(p.slice(0, p.lastIndexOf('/')))) return json(409, { error: 'DiskPathDoesntExistsError', message: 'нет папки' });
      if (q.overwrite === 'false' && FILES.has(p)) return json(409, { error: 'DiskResourceAlreadyExistsError', message: 'exists' });
      return json(200, { href: 'https://uploader1.disk.yandex.net/up?p=' + encodeURIComponent(p) });
    }
    if (pn === '/v1/disk/resources/copy' && m === 'POST') {
      if (FILES.has(q.path)) return json(409, { message: 'exists' });
      FILES.set(q.path, FILES.get(q.from)); return json(201, {});
    }
    return json(400, { message: 'bad ' + u.pathname });
  }
  if (u.host === 'downloader.disk.yandex.ru') {
    /* как настоящий Яндекс 360: запросы со страницы (fetch с Origin) — 403, обычная загрузка браузера — да */
    if (req.headers()['origin'] && req.resourceType() !== 'document') return r.fulfill({ status: 403, body: 'forbidden' });
    /* и загрузки со страницы чужого сайта (Referer) — тоже 403: страница обязана не слать Referer */
    if (req.headers()['referer']) { DOWNLOADS_REFERER.push(req.headers()['referer']); return r.fulfill({ status: 403, body: 'referer not allowed' }); }
    DOWNLOADS.push(q.p);
    return r.fulfill({ status: 200, headers: { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="x.zip"' }, body: 'ZIP' });
  }
  if (u.host === 'functions.yandexcloud.net') {
    if (m === 'OPTIONS') return r.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-headers': 'X-Disk-Token, Content-Type', 'access-control-allow-methods': 'GET, POST, OPTIONS' }, body: '' });
    if (req.headers()['x-disk-token'] !== 'TESTTOKEN') return json(401, { error: 'no token' });
    if (q.a === 'client-report' && m === 'POST') { CLIENT_REPORTS.push(req.postDataJSON()); return json(200, { ok: true }); }
    if (q.a === 'previews' && m === 'POST') {
      PREVIEW_CALLS.batch++;
      const b = JSON.parse(req.postData() || '{}');
      const img = png(30, 20).toString('base64');
      return json(200, { items: (b.paths || []).map(p => process.env.BLOCK_PREVIEW ? { path: p, status: 502, error: 'blocked' }
        : NO_PREVIEW.has(p) ? { path: p, status: 404, error: 'У файла нет превью' }
        : FILES.has(p) ? { path: p, type: 'image/png', data: img } : { path: p, status: 404, error: 'nf' }) });
    }
    if (q.a === 'preview') {
      if (q.size === '2400x2400') PREVIEW_CALLS.big++; else PREVIEW_CALLS.single++;
      if (process.env.BLOCK_PREVIEW) return json(502, { error: 'blocked' });
      if (NO_PREVIEW.has(q.path)) return json(404, { error: 'У файла нет превью' });
      return r.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'image/png' }, body: png(30, 20) });
    }
    if (q.a === 'props' && m === 'POST') {
      const b = JSON.parse(req.postData() || '{}');
      if (!DIRS.has(b.path)) return json(404, { error: 'нет папки' });
      PROPS.set(b.path, Object.assign({}, PROPS.get(b.path) || {}, b.props));
      return json(200, { ok: true });
    }
    if (q.a === 'trash' && m === 'POST') {
      const b = JSON.parse(req.postData() || '{}');
      await pauseTransfer(b.paths || []);
      return json(200, { results: (b.paths || []).map(p => {
        TRASHED.push(p);
        const pre = p + '/'; let any = false;
        for (const k of [...FILES.keys()]) if (k === p || k.indexOf(pre) === 0) { FILES.delete(k); any = true; }
        for (const d of [...DIRS]) if (d === p || d.indexOf(pre) === 0) { DIRS.delete(d); any = true; }
        return { path: p, status: any ? 'done' : 'gone' };
      }) });
    }
    if (q.a === 'move' && m === 'POST') {
      const b = JSON.parse(req.postData() || '{}');
      const results = (b.items || []).map(it => {
        if (FAIL_MOVE && FAIL_MOVE.test(it.from)) return { from: it.from, status: 'failed', error: 'тест: Диск не ответил' };
        if (FILES.has(it.path) || DIRS.has(it.path)) return { from: it.from, status: 'exists' };
        if (DIRS.has(it.from)) {   /* папка целиком: всё внутри едет с ней */
          const pre = it.from + '/';
          for (const d of [...DIRS]) if (d === it.from || d.indexOf(pre) === 0) { DIRS.delete(d); DIRS.add(it.path + d.slice(it.from.length)); }
          for (const k of [...FILES.keys()]) if (k.indexOf(pre) === 0) { const np = it.path + k.slice(it.from.length); RID_KEEP.set(np, ridOf(k)); FILES.set(np, FILES.get(k)); FILES.delete(k); }
          /* как у Яндекса: свойства папок едут вместе с ними */
          for (const k of [...PROPS.keys()]) if (k === it.from || k.indexOf(pre) === 0) { PROPS.set(it.path + k.slice(it.from.length), PROPS.get(k)); PROPS.delete(k); }
          MOVED.push(it.from + ' -> ' + it.path);
          return { from: it.from, status: 'done' };
        }
        if (!FILES.has(it.from)) return { from: it.from, status: 'gone' };
        const parts = it.path.split('/'); for (let i = 2; i < parts.length; i++) DIRS.add(parts.slice(0, i).join('/'));
        RID_KEEP.set(it.path, ridOf(it.from)); FILES.set(it.path, FILES.get(it.from)); FILES.delete(it.from); MOVED.push(it.from + ' -> ' + it.path);
        return { from: it.from, status: 'done' };
      });
      await pauseTransfer((b.items || []).map(it => it.path));
      return json(200, { results }).catch(() => {});
    }
    if (q.a === 'file') {
      if (process.env.FAIL_STATE_DL && /_contentpulse\.json$/.test(q.path)) return json(502, { error: 'fail' });
      if (!FILES.has(q.path)) return json(404, { error: 'nf' });
      return r.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/octet-stream' }, body: FILES.get(q.path) });
    }
    if (q.a === 'bench' && m === 'POST') {
      const b = JSON.parse(req.postData() || '{}');
      const reads = b.files.map(p => ({ file: p.split('/').pop(), ms_link: 120, ms_file: 300, mb: 12.5, mb_s: 41.7, status: 200 }));
      return json(200, { reads, parallel: { files: reads.length, ms: 400, mb: 37.5, mb_s: 93.7, errors: [] }, upload: { status: 201, mb: 8, ms: 900, mb_s: 8.9 } });
    }
    if (q.a === 'mpu' && m === 'POST') {
      const b = JSON.parse(req.postData() || '{}');
      if (b.op === 'start') { const key = 'exports/mpu' + (MPU.size + 1) + '/file'; MPU.set(key, { parts: {} }); return json(200, { key, uploadId: 'U' + MPU.size }); }
      if (b.op === 'whole') { const key = 'exports/whole' + (MPU.size + 1) + '/file'; MPU.set(key, {}); CLOUD.set(key, b.from); WHOLE.push(b.from);
        return json(200, { url: 'https://storage.yandexcloud.net/content-pulse-exports-test/' + key + '?X-Amz-Signature=x', store: 'cloud' }); }
      if (b.op === 'part' && process.env.NO_RANGE && b.start > 0) return json(422, { error: 'Диск не отдаёт файл кусками', code: 'range_unsupported' });
      if (b.op === 'part') {
        const u = MPU.get(b.key); const f = FILES.get(b.from);
        if (!u || !f) return json(422, { error: 'нет' });
        u.from = b.from; u.parts[b.n] = f.slice(b.start, b.end + 1); MPU_PARTS.push(b.n);
        return json(200, { n: b.n, etag: '"e' + b.n + '"' });
      }
      if (b.op === 'done') {
        const u = MPU.get(b.key);
        if (u && u.zip) {
          /* один архив из кусков: в бакете — один файл */
          if (!/\.zip$/.test(b.filename || '') || (b.parts || []).length !== u.calls) return json(502, { error: 'куски архива не сошлись' });
          ZIPS.set(u.target, u.names); CLOUD.set(b.key, u.target);
          await pauseZip('done', u.target);
          return json(200, { url: 'https://storage.yandexcloud.net/content-pulse-exports-test/' + b.key + '?X-Amz-Signature=x&name=' + encodeURIComponent(b.filename), store: 'cloud' }).catch(() => {});
        }
        const whole = Buffer.concat(Object.keys(u.parts).sort((a, c) => a - c).map(k => u.parts[k]));
        if (!whole.equals(FILES.get(u.from))) return json(502, { error: 'собрано неверно' });
        CLOUD.set(b.key, u.from);
        return json(200, { url: 'https://storage.yandexcloud.net/content-pulse-exports-test/' + b.key + '?X-Amz-Signature=x', store: 'cloud' });
      }
      return json(200, { ok: true });
    }
    if (q.a === 'cloudup' && m === 'POST') {
      const b = JSON.parse(req.postData() || '{}'), base = 'https://storage.yandexcloud.net/content-pulse-exports-test/';
      if (b.op === 'start') {
        if (CLOUD_START_FAIL) return json(501, { error: 'Хранилище не настроено' });
        const dir = 'exports/in_' + Math.random().toString(16).slice(2) + '/', PART = 100;   /* в тесте «большой» — больше 100 байт */
        return json(200, { files: b.files.map((f, i) => {
          const key = dir + i;
          if (f.size <= PART) return { key, put: base + key + '?X-Amz-Signature=x' };
          const uploadId = 'up' + i + Math.random().toString(16).slice(2, 6);
          return { key, uploadId, partSize: PART, parts: Array.from({ length: Math.ceil(f.size / PART) }, (x, k) => base + key + '?partNumber=' + (k + 1) + '&uploadId=' + uploadId + '&X-Amz-Signature=x') };
        }) });
      }
      if (b.op === 'done') {
        const parts = CLOUD_PARTS.get(b.uploadId) || [];
        if (parts.length !== b.etags.length || b.etags.some((e, i) => e !== '"e' + (i + 1) + '"')) return json(502, { error: 'части не сходятся' });
        SPEED_OBJ.set(b.key, Buffer.concat(parts));
        return json(200, { ok: true });
      }
      if (b.op === 'fetch') {
        return json(200, { results: b.items.map(it => {
          CLOUD_FETCH.push(it.path);
          if (FILES.has(it.path)) return { path: it.path, status: 'exists' };
          const obj = SPEED_OBJ.get(it.key);
          if (!obj) return { path: it.path, status: 'failed', error: 'нет в Облаке' };
          const id = 'op' + Math.random().toString(16).slice(2);
          OPS.set(id, 'in-progress');
          setTimeout(() => {
            if (CLOUD_FETCH_FAIL.has(it.path)) { CLOUD_FETCH_FAIL.delete(it.path); OPS.set(id, 'failed'); return; }
            FILES.set(it.path, obj); OPS.set(id, 'success');
          }, 300);
          return { path: it.path, status: 'started', href: 'https://cloud-api.yandex.net/v1/disk/operations/' + id };
        }) });
      }
      return json(400, { error: 'op' });
    }
    if (q.a === 'speedurls') {
      const dir = 'exports/speed_' + Math.random().toString(16).slice(2) + '/';
      const mk = i => 'https://storage.yandexcloud.net/content-pulse-exports-test/' + dir + i + '.bin?X-Amz-Signature=x';
      return json(200, { urls: Array.from({ length: +q.n || 1 }, (x, i) => mk(i)), gets: Array.from({ length: +q.n || 1 }, (x, i) => mk(i) + '&get=1') });
    }
    if (q.a === 'crc' && m === 'POST') {
      const b = JSON.parse(req.postData() || '{}');
      if (!FILES.has(b.from)) return json(422, { error: 'нет файла', from: b.from });
      CRC_CALLS.push(b.from + ' ' + b.start + '-' + b.end);
      return json(200, { crc: 0, n: b.end - b.start + 1 });
    }
    if (q.a === 'zippart' && m === 'POST') {
      const b = JSON.parse(req.postData() || '{}');
      const u = MPU.get(b.key);
      if (!u) return json(404, { error: 'нет загрузки' });
      const previous = (u.zipParts || {})[b.n];
      if (previous && previous.body === req.postData()) return json(200, previous.result);
      for (const e of b.entries) {
        if (!FILES.has(e.from)) return json(422, { error: 'нет файла ' + e.from });
        if (FILES.get(e.from).length !== e.size) return json(422, { error: 'размер изменился ' + e.from });
        if (e.start !== undefined && !(e.start >= 0 && e.end < e.size && e.end >= e.start)) return json(400, { error: 'кусок за пределами файла' });
      }
      if (b.n !== (u.calls || 0) + 1 || b.offset !== (u.next || 0)) return json(400, { error: 'кусок не по порядку' });
      const bad = b.entries.find(e => e.from === ZIPPART_BAD);
      if (bad) return json(422, { error: bad.from.split('/').pop() + ': файл не отдан, HTTP 500', from: bad.from });
      if (ZIPPART_FAIL_ONCE && !ZIPPART_FAIL_ONCE.done) { ZIPPART_FAIL_ONCE.done = true; return json(422, { error: 'IMG_0101.jpg: terminated' }); }
      ZIPPART_CALLS.push(b.n);
      b.entries.filter(e => e.start !== undefined).forEach(e => ZIP_SLICES.push(e.name + ' ' + e.start + '-' + e.end + (e.head ? ' head' : '')));
      u.zip = true; u.target = b.target; u.calls = b.n; u.names = (u.names || []).concat(b.entries.filter(e => e.start === undefined || e.head).map(e => e.name));
      let off = b.offset;
      const done = [];
      b.entries.forEach(e => {
        if (e.start === undefined) { done.push({ name: e.name, size: e.size, crc: 1, offset: off }); off += 30 + Buffer.byteLength(e.name) + e.size; return; }
        if (e.head) { done.push({ name: e.name, size: e.size, crc: e.crc, offset: off }); off += 30 + Buffer.byteLength(e.name); }
        off += e.end - e.start + 1;
      });
      u.next = off;
      if (b.final && (b.done || []).length + done.length !== u.names.length) return json(400, { error: 'оглавление неполное' });
      const result = { n: b.n, etag: '"z' + b.n + '"', next: off, bytes: off - b.offset, done };
      (u.zipParts ||= {})[b.n] = { body: req.postData(), result };
      await pauseZip('part', b.target);
      return json(200, result).catch(() => {});
    }
    if (q.a === 'zip' && m === 'POST') {
      const b = JSON.parse(req.postData() || '{}');
      for (const e of b.entries) {
        if (!FILES.has(e.from)) return json(422, { error: 'нет файла ' + e.from });
        if (FILES.get(e.from).length !== e.size) return json(422, { error: 'размер изменился ' + e.from });
      }
      const parts = b.target.split('/'); for (let i = 2; i < parts.length; i++) DIRS.add(parts.slice(0, i).join('/'));
      ZIPS.set(b.target, b.entries.map(e => e.name));
      /* как настоящая прослойка с хранилищем: архив в облаке, ссылка подписана */
      const key = 'exports/' + ZIPS.size + '.zip';
      CLOUD.set(key, b.target);
      return json(200, { path: b.target, bytes: 1, files: b.entries.length, ms: 5, store: 'cloud',
        url: 'https://storage.yandexcloud.net/content-pulse-exports-test/' + key + '?X-Amz-Signature=x&name=' + encodeURIComponent(b.target.split('/').pop()) });
    }
    if (q.a === 'copy' && m === 'POST') {
      const b = JSON.parse(req.postData() || '{}');
      if (FAIL_COPY) return json(200, { results: (b.items || []).map(it => FAIL_COPY.test(it.path) ? { from: it.from, status: 'failed', error: 'тест: Диск не ответил' } : (FILES.has(it.path) ? { from: it.from, status: 'exists' } : (FILES.set(it.path, FILES.get(it.from)), { from: it.from, status: 'done' }))) });
      (b.dirs || []).forEach(d => { const parts = d.split('/'); for (let i = 2; i <= parts.length; i++) DIRS.add(parts.slice(0, i).join('/')); });
      const results = (b.items || []).map(it => {
        const parent = it.path.slice(0, it.path.lastIndexOf('/'));
        const parts = parent.split('/'); for (let i = 2; i <= parts.length; i++) DIRS.add(parts.slice(0, i).join('/'));
        if (FILES.has(it.path) || DIRS.has(it.path)) return { from: it.from, status: 'exists' };
        if (DIRS.has(it.from)) {   /* папка целиком */
          const pre = it.from + '/';
          for (const d of [...DIRS]) if (d === it.from || d.indexOf(pre) === 0) DIRS.add(it.path + d.slice(it.from.length));
          for (const k of [...FILES.keys()]) if (k.indexOf(pre) === 0) FILES.set(it.path + k.slice(it.from.length), FILES.get(k));
          return { from: it.from, status: 'done' };
        }
        FILES.set(it.path, FILES.get(it.from)); return { from: it.from, status: 'done' };
      });
      await pauseTransfer((b.items || []).map(it => it.path));
      return json(200, { results }).catch(() => {});
    }
    return json(400, { error: 'bad' });
  }
  if (u.host === 'storage.yandexcloud.net') {
    const key = u.pathname.split('/').slice(2).join('/');
    /* проверка скорости: браузер грузит пробные файлы прямо в бакет (нужен CORS на PUT) */
    if (m === 'OPTIONS') return r.fulfill({ status: 200, headers: { ...CORS, 'access-control-allow-methods': 'GET, PUT, HEAD', 'access-control-allow-headers': '*' }, body: '' });
    if (m === 'PUT') {
      if (!q['X-Amz-Signature']) return r.fulfill({ status: 403, headers: CORS, body: 'AccessDenied' });
      if (CLOUD_PUT_FAIL && CLOUD_PUT_FAIL.n > 0 && CLOUD_PUT_FAIL.re.test((req.postDataBuffer() || Buffer.alloc(0)).toString().slice(0, 8))) {
        CLOUD_PUT_FAIL.n--; return r.fulfill({ status: 500, headers: CORS, body: 'fail' });
      }
      SPEED_PUTS.push(key + (q.partNumber ? '#' + q.partNumber : ''));
      if (q.uploadId) {
        const arr = CLOUD_PARTS.get(q.uploadId) || []; arr[+q.partNumber - 1] = req.postDataBuffer(); CLOUD_PARTS.set(q.uploadId, arr);
        return r.fulfill({ status: 200, headers: { ...CORS, etag: '"e' + q.partNumber + '"', 'access-control-expose-headers': 'ETag' }, body: '' });
      }
      SPEED_OBJ.set(key, req.postDataBuffer());
      return r.fulfill({ status: 200, headers: CORS, body: '' });
    }
    if (m === 'GET' && SPEED_OBJ.has(key)) { SPEED_GETS.push(key); return r.fulfill({ status: 200, headers: CORS, body: SPEED_OBJ.get(key) }); }
    /* своё превью: страница забирает сам файл из Облака (fetch) или показывает его картинкой */
    if (m === 'GET' && CLOUD.has(key) && NO_PREVIEW.has(CLOUD.get(key)) && FILES.has(CLOUD.get(key)) && req.resourceType() !== 'document') {
      OWN_GETS.push(req.resourceType() + ' ' + CLOUD.get(key));
      /* OWN_NOCORS: как бакет без доступа со страницы — fetch обрывается, а картинкой (<img>) файл открывается */
      if (OWN_NOCORS && req.resourceType() !== 'image') return r.abort('failed');
      return r.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'image/png' }, body: FILES.get(CLOUD.get(key)) });
    }
    if (!CLOUD.has(key) || !q['X-Amz-Signature']) return r.fulfill({ status: 403, body: 'AccessDenied' });
    DOWNLOADS.push(CLOUD.get(key));
    return r.fulfill({ status: 200, headers: { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="x.zip"' }, body: 'PK' });
  }
  if (u.host === 'uploader1.disk.yandex.net' && UPLOAD_FAIL && UPLOAD_FAIL.n > 0 && UPLOAD_FAIL.re.test(q.p)) { UPLOAD_FAIL.n--; return r.fulfill({ status: 500, headers: CORS, body: 'fail' }); }
  if (u.host === 'uploader1.disk.yandex.net') { UPLOADS.push(q.p); if (!FILES.has(q.p)) FRESH.set(q.p, Date.now()); FILES.set(q.p, req.postDataBuffer()); return r.fulfill({ status: 201, headers: CORS, body: '' }); }
  return r.continue();
}

let FAIL_COPY = null;   /* копирование этих путей «падает» — проверка очереди переносов */
let FAIL_MOVE = null;   /* перенос этих путей «падает» */

async function diagnosticsChecks(ctx, base) {
  const page = await ctx.newPage();
  const empty = 'disk:/Пустая витрина для диагностики';
  DIRS.add(empty);
  await page.addInitScript(() => {
    localStorage.setItem('cp_archive', 'disk:/Архив');
    localStorage.removeItem('cp_catalog');
  });
  await page.goto(base + '#access_token=TESTTOKEN&token_type=bearer');
  await page.waitForSelector('.cp-shoot');
  const reportResponse = page.waitForResponse(response => response.url().includes('a=client-report') && response.status() === 200);
  await page.evaluate(async ({ empty, base }) => {
    CP.archive = empty;
    await cpLoadShoots();
    const error = new TypeError('имя съёмки, адрес пользователя и токен должны остаться в браузере');
    const event = new ErrorEvent('error', { filename: base + 'cp-app.js?v=2.0.135&private=SECRET', lineno: 123, error });
    window.dispatchEvent(event);
    window.dispatchEvent(event);
    console.error('[CP] Проверка', { status: 403, body: 'SECRET', url: 'https://example.test/SECRET' });
  }, { empty, base });
  await reportResponse;
  const report = CLIENT_REPORTS.findLast(row => row.events.some(item => item.kind === 'exception' && item.line === 123));
  check('диагностика автоматически отправляет пустую витрину, ошибку приложения и HTTP-статус без содержимого консоли',
    report && /^[a-f0-9]{12}$/.test(report.session) && report.events.filter(item => item.kind === 'exception').length === 1
    && report.events.some(item => item.kind === 'exception' && item.file === 'cp-app.js' && item.name === 'TypeError')
    && report.events.some(item => item.kind === 'console' && item.status === 403)
    && report.events.some(item => item.kind === 'empty' && item.stage === 'catalog')
    && !/SECRET|TESTTOKEN|диагностики|имя съёмки|example\.test/.test(JSON.stringify(report)));
  await page.close();
  DIRS.delete(empty);
}

async function retouchTransferChecks(ctx, base) {
  const page = await ctx.newPage();
  const root = 'disk:/Зависание', name = '2026-11-25_СК_ТЕСТ', code = '071234';
  const source = root + '/01_ИСХОДНИКИ/' + name, targetRoot = root + '/03_РЕТУШЬ', target = targetRoot + '/' + name + '/' + code;
  const srcFile = source + '/' + code + '/кадр.jpg', dstFile = target + '/кадр.jpg';
  for (const dir of [source + '/' + code, target]) {
    const parts = dir.split('/');
    for (let i = 2; i <= parts.length; i++) DIRS.add(parts.slice(0, i).join('/'));
  }
  FILES.set(srcFile, Buffer.from('new files'));
  FILES.set(dstFile, Buffer.from('old files'));
  for (let offset = 1; offset <= 8; offset++) {
    const dir = source + '/' + String(+code + offset).padStart(6, '0');
    DIRS.add(dir);
    FILES.set(dir + '/другой.jpg', Buffer.from('file ' + offset));
  }
  await page.goto(base + '#access_token=TESTTOKEN&token_type=bearer');
  await page.waitForFunction(() => window.CP && CP.booted);
  await page.evaluate(async ({ source, name, targetRoot }) => {
    await cpEnsureSettings();
    CP.settings.retouch = targetRoot;
    await cpOpenShootNow(source, name);
  }, { source, name, targetRoot });
  await page.waitForFunction(() => App.cards.length === 9 && App.cards.every(c => cpCardPids(c).length));
  await page.evaluate(() => {
    CP.checked = Object.fromEntries(App.cards.map(c => [c.id, true]));
    cbRenderOutline();
  });
  const send = () => page.click('[data-cp-batch="retouch"]');
  const finish = () => page.waitForFunction(code => {
    const card = App.cards.find(c => c.cpArticle === code);
    return !cpBusyNow() && !cpqCount() && cpMeta().cardStatus[card.id]?.s === 'retouch';
  }, code, { timeout: 5000 });
  function hold(action, re) {
    let release;
    const resume = new Promise(resolve => { release = resolve; });
    return TRANSFER_HOLD[action] = { re, resume, hit: false, release() { delete TRANSFER_HOLD[action]; release(); } };
  }
  const cleanup = hold('trash', /^disk:\/Зависание\/.*\/_cp_old_/);
  try {
    await send();
    await finish();
    check('баннер ретуши закрывается, пока прежняя папка ещё ждёт Корзину', FILES.get(dstFile).equals(FILES.get(srcFile))
      && cleanup.hit && [...DIRS].some(p => cleanup.re.test(p)));
  } finally { cleanup.release(); }
  FILES.set(srcFile, Buffer.from('new frame'));
  await page.evaluate(() => { CP_STAGE_COPY_MS = 300; CP_STAGE_MOVE_MS = 300; });
  const copy = hold('copy', /^disk:\/Зависание\/.*\/_cp_new_.*\/кадр\.jpg$/);
  const move = hold('move', new RegExp('/' + code + '$'));
  try {
    await send();
    await page.waitForFunction(() => /карточек 9: 0 \/ 9/.test(document.getElementById('cbBusyText').textContent));
    await finish();
    check('массовая отправка девяти карточек показывает общий счётчик и закрывает баннер после проверки на Диске',
      copy.hit && move.hit && FILES.get(dstFile).equals(FILES.get(srcFile)) && !!(PROPS.get(target) || {}).cp_stage_copy);
  } finally { copy.release(); move.release(); }
  const before = MOVED.length;
  await send();
  await finish();
  check('повторная отправка уже проверенного комплекта обходится без повторного переноса папки', MOVED.length === before);
  await page.close();
}

async function retouchBrakChecks(ctx, base) {
  const page = await ctx.newPage();
  const cat = 'disk:/Проверка брака при отправке', name = '2026-11-25_СК_ТЕСТ';
  const archive = cat + '/00_АРХИВ', root = cat + '/03_РЕТУШЬ';
  const source = cat + '/01_ИСХОДНИКИ/' + name, destination = root + '/' + name;
  const rejected = '071111', mixed = '071112', accepted = '071113';
  const rejectedFile = mixed + '/брак.jpg', acceptedFile = mixed + '/отбор.jpg';
  for (const dir of [archive, root, source + '/' + rejected, source + '/' + mixed, source + '/' + accepted]) {
    const parts = dir.split('/');
    for (let i = 2; i <= parts.length; i++) DIRS.add(parts.slice(0, i).join('/'));
  }
  for (const file of [rejected + '/весь-артикул.jpg', rejectedFile, acceptedFile, accepted + '/готов.jpg', 'добавлен.jpg']) {
    FILES.set(source + '/' + file, Buffer.from(file));
  }
  await page.goto(base + '#access_token=TESTTOKEN&token_type=bearer');
  await page.waitForFunction(() => window.CP && CP.booted);
  await page.evaluate(async ({ cat, archive, source, root, name }) => {
    await cpEnsureSettings();
    CP.archive = cat;
    cpSet('cp_catalog', cat);
    CP.catalogList = [archive, root].map(path => ({ path, name: cpFolderBase(path) }));
    Object.assign(CP.settings, { archive, retouch: root });
    await cpOpenShootNow(source, name);
  }, { cat, archive, source, root, name });
  await page.waitForFunction(() => App.cards.length === 3 && App.cards.every(c => cpCardPids(c).length));
  const ids = await page.evaluate(({ rejected, mixed, accepted, rejectedFile, source }) => {
    const card = code => App.cards.find(c => c.cpArticle === code);
    const photo = App.photos.find(p => p.disk === source + '/' + rejectedFile);
    return { rejected: card(rejected).id, mixed: card(mixed).id, accepted: card(accepted).id, photo: photo.id };
  }, { rejected, mixed, accepted, rejectedFile, source });

  await page.check('[data-cp-ck="' + ids.rejected + '"]');
  await page.click('[data-cp-batch="reshoot"]');
  await page.check('#cpBrak input[value="photo"]');
  await page.click('#cpBrak [data-cp-brak-go]');
  await page.waitForFunction(id => cpMeta().cardStatus[id]?.s === 'reshoot' && !cpqCount(), ids.rejected);
  await page.evaluate(id => cpDoAction('reshoot', [id], null), ids.photo);
  await page.check('#cpBrak input[value="photo"]');
  await page.fill('#cpBrakNote', 'Оставить в исходниках');
  await page.click('#cpBrak [data-cp-brak-go]');
  await page.waitForFunction(id => cpMeta().status[id]?.s === 'reshoot', ids.photo);
  const archiveCopy = await page.evaluate(id => cpMeta().brak[id], ids.photo);

  await page.click('[data-cp-o="all"]');
  await page.click('[data-cp-batch="retouch"]');
  await page.waitForFunction(id => cpMeta().cardStatus[id]?.s === 'retouch' && !cpBusyNow(), ids.accepted);
  const preserved = () => page.evaluate(ids => cpMeta().cardStatus[ids.rejected]?.s === 'reshoot'
    && cpMeta().status[ids.photo]?.s === 'reshoot' && cpMeta().status[ids.photo].note === 'Оставить в исходниках', ids);
  const rejectedInRetouch = () => [...FILES.keys()].some(path => path.startsWith(destination + '/')
    && (path.includes(rejected) || path.endsWith('/брак.jpg')));
  check('«Отметить все» и «На ретушь» пропускают папку целиком и отдельный кадр в браке',
    FILES.has(destination + '/' + acceptedFile) && FILES.has(destination + '/' + accepted + '/готов.jpg')
    && !rejectedInRetouch() && FILES.has(source + '/' + rejected + '_брак/весь-артикул.jpg')
    && FILES.has(source + '/' + rejectedFile) && FILES.has(archiveCopy) && await preserved());

  await page.evaluate(id => {
    const card = cbCardById(id);
    card.pids.push(App.photos.find(p => p.name === 'добавлен.jpg').id);
    cbRenderCards();
    CP.checked = { [id]: true };
    cbRenderOutline();
  }, ids.mixed);
  await page.click('[data-cp-batch="retouch"]');
  await page.waitForFunction(() => !cpqCount() && !cpBusyNow());
  check('отправка после сохранения правок копирует добавленный кадр и сохраняет брак',
    FILES.has(destination + '/' + mixed + '/добавлен.jpg') && FILES.has(destination + '/' + acceptedFile)
    && !rejectedInRetouch() && FILES.has(archiveCopy) && await preserved()
    && await page.evaluate(id => cpMeta().events.some(e => e.action === 'queue_done' && e.note === 'На ретушь: ' + cbCardById(id).cpArticle), ids.mixed));

  await page.evaluate(({ ids, rejectedFile, source, destination }) => {
    const from = source + '/' + rejectedFile;
    CPQ.add(CP.shoot, { kind: 'copy', label: 'Повтор ретуши', items: [{ from, path: destination + '/' + rejectedFile }],
      after: { type: 'st', s: 'retouch', card: ids.mixed, map: { [from]: ids.photo } } });
  }, { ids, rejectedFile, source, destination });
  await page.waitForFunction(() => !cpqCount());
  check('повтор из очереди перепроверяет брак перед копированием', !rejectedInRetouch() && await preserved());
  await page.close();
}

async function retouchLookChecks(ctx, base) {
  const page = await ctx.newPage();
  const cat = 'disk:/Проверка структуры образов', name = '2026-11-25_СК_МОДЕЛЬ';
  const source = cat + '/01_ИСХОДНИКИ/' + name, root = cat + '/03_РЕТУШЬ', destination = root + '/' + name;
  const looks = Array.from({ length: 16 }, (_, i) => String(i + 1)).concat('40');
  const articles = looks.flatMap((look, i) => (i < 9 ? [0, 1] : [0]).map(n => ({
    root: look + '/' + String(760000 + i * 2 + n) + '_модель',
    file: look === '40' ? 'вариант/кадр.PNG' : n === 0 ? 'вариант/кадр.jpg' : 'кадр.jpg'
  })));
  function addFile(path) {
    const parts = path.split('/');
    for (let i = 2; i < parts.length; i++) DIRS.add(parts.slice(0, i).join('/'));
    FILES.set(path, /\.png$/i.test(path) ? png(60, 40) : Buffer.from(path));
  }
  for (const article of articles) addFile(source + '/' + article.root + '/' + article.file);
  const shared = source + '/1/кадр_лука.png';
  const pngArticle = articles.at(-1), pngPath = source + '/' + pngArticle.root + '/' + pngArticle.file;
  addFile(shared);
  DIRS.add(root);
  await page.goto(base + '#access_token=TESTTOKEN&token_type=bearer');
  await page.waitForFunction(() => window.CP && CP.booted);
  await page.evaluate(async ({ cat, source, root, name }) => {
    await cpEnsureSettings();
    await cpDictReady();
    CP.dict = cpParseDict('[Ретушёры: один]\nY\nK');
    CP.archive = cat;
    cpSet('cp_catalog', cat);
    CP.catalogList = [root].map(path => ({ path, name: cpFolderBase(path) }));
    CP.settings.retouch = root;
    await cpOpenShootNow(source, name);
  }, { cat, source, root, name });
  await page.waitForFunction(() => App.cards.length === 26 && App.cards.every(c => c.cpArticleDir && cpCardPids(c).length));
  await page.waitForFunction(({ shared, pngPath, article }) => {
    const loose = App.photos.find(p => p.disk === shared), product = App.photos.find(p => p.disk === pngPath);
    const card = App.cards.find(c => c.cpArticleDir === article);
    return [loose, product].every(photo => photo && document.querySelector('#cbTrayGrid [data-pid="' + photo.id + '"] img')?.naturalWidth > 0)
      && card && cpCardPids(card).includes(product.id)
      && document.querySelector('#cbCards .cb-card[data-cid="' + card.id + '"] .cb-slot img')?.naturalWidth > 0;
  }, { shared, pngPath, article: pngArticle.root });
  check('Исходники: PNG из образа виден в галерее, PNG из папки артикула виден и в галерее, и в карточке', true);
  await page.evaluate(shared => {
    const photo = App.photos.find(p => p.disk === shared);
    for (const card of App.cards.filter(c => c.cpArticleDir.startsWith('1/'))) card.pids.push(photo.id);
    CP.checked = Object.fromEntries(App.cards.map(card => [card.id, true]));
    cbRenderOutline();
  }, shared);
  await page.click('[data-cp-batch="retouch"]');
  await page.waitForFunction(() => !cpBusyNow() && !cpqCount() && App.cards.every(c => cpMeta().cardStatus[c.id]?.s === 'retouch'));
  const direct = [...DIRS].filter(dir => dir.startsWith(destination + '/') && dir.split('/').length === destination.split('/').length + 1);
  check('Ретушь: 26 карточек сохраняют 17 исходных папок образов, включая образ 40',
    direct.length === looks.length && looks.every(look => direct.includes(destination + '/' + look))
    && articles.every(a => FILES.get(destination + '/' + a.root + '/' + a.file)?.equals(FILES.get(source + '/' + a.root + '/' + a.file))));
  check('Ретушь: общий кадр образа копируется в каждую отмеченную карточку, исходный кадр остаётся в образе',
    articles.slice(0, 2).every(a => FILES.get(destination + '/' + a.root + '/кадр_лука.png')?.equals(FILES.get(shared)))
    && !FILES.has(destination + '/1/кадр_лука.png') && FILES.has(shared));

  await page.evaluate(shared => {
    const photo = App.photos.find(p => p.disk === shared);
    for (const card of App.cards.filter(c => c.cpArticleDir.startsWith('1/'))) card.pids = card.pids.filter(pid => pid !== photo.id);
  }, shared);
  page.once('dialog', dialog => dialog.accept());
  await page.click('[data-cp-shoot-stage="retouch"]');
  await page.waitForFunction(() => CP_SHOOT_VIEW.key === 'retouch' && !CP_SHOOT_VIEW.loading, null, { timeout: 45000 }).catch(async error => {
    const state = await page.evaluate(() => [CP_SHOOT_VIEW.key, CP_SHOOT_VIEW.loading, CP_SHOOT_VIEW.error, Object.keys(cpDrafts()).length]);
    throw new Error('Вкладка ретуши: ' + JSON.stringify(state), { cause: error });
  });
  const stage = await page.locator('#cpShootStageView').innerText();
  check('Ретушь: листы и боковая панель сгруппированы по 17 образам, в первом две карточки',
    stage.includes('Образов 17 · карточек 26') && await page.locator('[data-cp-stage-look]').count() === 17
    && await page.locator('[data-cp-stage-look="1"] .cp-stage-card').count() === 2
    && await page.locator('#cbOutline .cp-stage-look-outline').count() === 17, stage.split('\n').slice(0, 5).join(' · '));

  await page.waitForFunction(() => !cpqCount());
  const article = articles[0], wrong = destination + '/другая_часть/' + article.root + '/чужой.jpg';
  const old = destination + '/' + article.root + '/старый_кадр.jpg';
  addFile(wrong);
  addFile(old);
  FILES.set(source + '/' + article.root + '/' + article.file, Buffer.from('переснятый кадр'));
  const sentFolder = await page.evaluate(async ({ root, destination, article }) => {
    const op = { stage: 'retouch', root, destination, article: article.root, code: '760000' };
    await cpRunArticleSend(op, CP.shoot);
    return op.sentFolder;
  }, { root, destination, article });
  check('Ретушь: повторная отправка из очереди заменяет комплект в точном образе и сохраняет соседнюю папку',
    sentFolder === destination && FILES.get(destination + '/' + article.root + '/' + article.file)?.toString() === 'переснятый кадр'
    && !FILES.has(old) && FILES.get(wrong)?.toString() === wrong);
  await page.close();
}

async function downloadReliabilityChecks(ctx, base) {
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const site = 'disk:/Проверка выгрузки/05_САЙТ', day = site + '/2026-11-12';
  const a = day + '/2026-11-12_СК_ТЕСТ/988001', b = day + '/2026-11-12_СК_ТЕСТ/988002';
  const name = '05_САЙТ_2026-11-12', chunkBytes = Buffer.alloc(950000, 65);
  for (const dir of [a, b]) {
    const parts = dir.split('/');
    for (let i = 2; i <= parts.length; i++) DIRS.add(parts.slice(0, i).join('/'));
    for (let i = 1; i <= 49; i++) FILES.set(dir + '/' + i + '.jpg', chunkBytes);
  }
  function hold(op, name) {
    let release;
    const wait = new Promise(resolve => { release = resolve; });
    return ZIP_RESPONSE_HOLD = { op, name, wait, hit: false, release() { ZIP_RESPONSE_HOLD = null; release(); } };
  }
  await page.goto(base + '#access_token=TESTTOKEN&token_type=bearer');
  await page.waitForFunction(() => window.CP && CP.booted);
  await page.evaluate(async ({ day, site }) => {
    await cpEnsureSettings();
    CP.settings.site = site;
    CP_ZIP_WAIT_PART_MS = 250;
    cpSiteSelectDate(day);
  }, { day, site });
  await page.waitForFunction(() => /98 файл/.test(document.querySelector('[data-cp-site-dl]')?.textContent || ''));
  const firstReply = hold('part', name);
  try {
    await page.click('[data-cp-site-dl]');
    await page.waitForFunction(() => /готово 0 из 98 файлов/.test(document.getElementById('cbBusyText').textContent));
    check('Сайт: прогресс показывает подтверждённые файлы, пока первая часть ждёт ответа',
      await page.evaluate(() => cpBusyNow()) && !PROPS.get(a)?.cp_dl && !PROPS.get(b)?.cp_dl);
    await page.waitForFunction(() => /Повторяю часть 1/.test(document.getElementById('cbBusyText').textContent));
    await page.waitForFunction(day => cpSiteSummary(day)?.nNew === 0 && !cpBusyNow(), day);
    const parts = [...MPU.values()].find(u => u.target?.endsWith('/' + name + '.zip')).zipParts;
    const sizes = Object.values(parts).map(p => JSON.parse(p.body).entries.length);
    check('Сайт: 98 файлов скачиваются одним ZIP после потери ответа, части ограничены количеством файлов',
      firstReply.hit && zipVersions(name).length === 1 && latestZip(name).length === 98 && sizes.length > 1 && Math.max(...sizes) <= 16,
      JSON.stringify(sizes));
  } finally { firstReply.release(); }
  PROPS.delete(a); PROPS.delete(b);
  await page.evaluate(day => cpSiteSelectDate(day), day);
  await page.waitForFunction(day => cpSiteSummary(day)?.nNew === 2, day);
  ZIPPART_BAD = b + '/1.jpg';
  try {
    await page.click('[data-cp-site-dl]');
    await page.waitForFunction(day => cpSiteSummary(day)?.nNew === 1 && !cpBusyNow(), day);
    check('Сайт: артикул с пропущенным кадром остаётся нескачанным, полный отмечается',
      latestZip(name).length === 97 && !!PROPS.get(a)?.cp_dl && !PROPS.get(b)?.cp_dl && /Не попали/.test(await page.textContent('#cpDlCard')));
  } finally { ZIPPART_BAD = null; }
  const delayedLink = hold('done', 'Не пришла ссылка');
  try {
    await page.evaluate(file => {
      CP_ZIP_WAIT_LINK_MS = 700;
      window.linkFailed = false;
      cpExportBundle('Не пришла ссылка', [{ from: file, name: '1.jpg', size: 950000 }], '').catch(() => { window.linkFailed = true; });
    }, a + '/1.jpg');
    await page.waitForFunction(() => /Получаю ссылку на архив/.test(document.getElementById('cbBusyText').textContent));
    await page.waitForFunction(() => window.linkFailed && !cpBusyNow());
    check('зависший ответ со ссылкой освобождает окно, показывает ошибку и не запускает пустое скачивание',
      delayedLink.hit && !await page.locator('#cpDlCard .cp-dlcard-btn').count() && /Не удалось собрать архив/.test(await page.textContent('#cpDlCard')));
  } finally { delayedLink.release(); }
  check('скачивание не вызывает ошибок браузера', !errors.length, errors.join(' | '));
  await page.close();
}

async function retouchWithoutSourcesChecks(ctx, base) {
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const catalog = 'disk:/Витрина ретуши', retouch = catalog + '/03_РЕТУШЬ', source = catalog + '/01_ИСХОДНИКИ';
  const nested = '2026-12-10_Предметка', manual = 'Ручная съёмка', matched = '2026-12-09_Модель';
  const nestedPath = retouch + '/Партия/1_' + nested + ' +', manualPath = retouch + '/' + manual;
  for (const dir of [catalog, source, source + '/' + matched, retouch, retouch + '/Партия', nestedPath,
    manualPath, manualPath + '/012345', retouch + '/!_' + matched, retouch + '/_служебная',
    retouch + '/ГОТОВО', retouch + '/ГОТОВО/2026-12-08_Старая']) DIRS.add(dir);
  FILES.set(manualPath + '/012345/кадр.jpg', png(60, 40));
  FILES.set(nestedPath + '/общий.jpg', png(60, 40));
  await page.addInitScript(catalog => {
    window.prevShelf = ['cp_archive', 'cp_catalog', 'cp_stage'].map(key => [key, localStorage.getItem(key)]);
    localStorage.setItem('cp_archive', catalog);
    localStorage.setItem('cp_catalog', catalog);
    localStorage.setItem('cp_stage', 'retouch');
  }, catalog);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route(url => url.searchParams.get('path') === manualPath, async route => { await gate; await route.fallback(); });
  await page.goto(base + '#access_token=TESTTOKEN&token_type=bearer');
  const rows = page.locator('#cpShelfList .cp-shoot');
  try {
    await rows.filter({ hasText: manual }).waitFor({ timeout: 5000 });
    check('папка без даты появляется до чтения вложенных папок', await page.evaluate(() => !(CP.stageReadFor || {}).retouch));
  } finally { release(); }
  await page.waitForFunction(() => CP.stageArtsFor === CP.archive && CP.stageReadFor?.retouch === CP.archive);
  await page.evaluate(() => { CP.dict = cpParseDict('[Ретушёры: один]\nY\nK'); });
  const names = await rows.evaluateAll(items => items.map(row => row.dataset.name).sort());
  check('Ретушь показывает съёмки без исходников как обычные строки, без дублей и служебных папок',
    names.join() === [nested, manual, matched].sort().join() && !await page.locator('#cpShelfList .cp-rt-note').count()
    && await page.locator('[data-cp-stage="retouch"] small').textContent() === '3', names.join());
  check('у обычной съёмки сохраняется связь с исходниками, у ручной посчитаны артикулы в 03',
    await rows.filter({ hasText: matched }).getAttribute('data-path') === source + '/' + matched
    && /03_РЕТУШЬ 1/.test(await rows.filter({ hasText: manual }).textContent()));
  await page.locator('#cpStages [data-cp-stage=""]').click();
  check('папки только из Ретуши не попадают в Исходники', await rows.count() === 1 && await rows.first().getAttribute('data-name') === matched);
  await page.locator('#cpStages [data-cp-stage="retouch"]').click();
  await page.locator('#cpShelfSearch').fill('ручная');
  check('поиск в Ретуши находит папку без исходников', await rows.count() === 1 && await rows.first().getAttribute('data-path') === manualPath);
  await rows.first().click();
  await page.waitForFunction(() => CP.sel && !CP.sel.loading);
  const panel = await page.evaluate(() => ({
    key: CP.sel.stage,
    files: CP.sel.stageFiles.flatMap(group => group.files.map(file => file.path)),
    download: !!document.querySelector('#cpPanel [data-cp-stdl]')
  }));
  check('панель съёмки без исходников показывает файлы папки 03 и действие скачивания',
    panel.key === 'retouch' && panel.files.join() === manualPath + '/012345/кадр.jpg' && panel.download, JSON.stringify(panel));
  await page.click('#cpPanel [data-cp-p="open"]');
  await page.locator('[data-cp-stage-code="012345"]').waitFor();
  check('открытие из 03 не создаёт отбор и вкладку отсутствующих исходников',
    !await page.locator('[data-cp-shoot-stage="source"]').count() && !FILES.has(manualPath + '/_contentpulse.json')
    && await page.evaluate(() => CP_SHOOT_VIEW.key === 'retouch' && !CP.files.length && !App.photos.length));
  async function assignAndDownload() {
    await page.locator('[data-cp-stage-check]').check();
    await page.click('[data-cp-stage-letter="K"]');
    await page.waitForSelector('[data-cp-stage-letter="K"][aria-pressed="true"]');
    await page.click('[data-cp-stage-download]');
    await page.waitForFunction(() => Object.values(cpMeta().rtdl || {}).some(x => x.l === 'K') && !CP_SHOOT_VIEW.working && !CP_SHOOT_VIEW.loading);
  }
  await assignAndDownload();
  check('буква и скачивание без исходников работают на Диске и в ZIP',
    DIRS.has(manualPath + '/K_012345') && latestZip(manual).join() === manual + '/K_012345/кадр.jpg'
    && FILES.has(manualPath + '/_contentpulse.json') && !DIRS.has(source + '/' + manual), latestZip(manual).join());
  await page.evaluate(() => cpShowShelf());
  await page.locator('#cpShelfSearch').fill('');
  await page.evaluate(() => { CP.dict = []; });
  await rows.filter({ hasText: manual }).click();
  await page.waitForFunction(() => CP.sel && !CP.sel.loading);
  check('без словаря видна сохранённая отметка скачивания, новые буквы не предлагаются',
    await page.evaluate(() => CP.sel.stageFiles[0].files[0].cpTook?.l === 'K' && !document.querySelector('[data-cp-swho]')));
  await page.evaluate(() => { CP.dict = cpParseDict('[Ретушёры: один]\nY\nK'); });
  await rows.filter({ hasText: nested }).dblclick();
  await page.waitForFunction(path => CP.shoot?.path === path && CP_SHOOT_VIEW.cards?.length === 1, nestedPath);
  await assignAndDownload();
  check('во вложенной съёмке без папок артикулов можно назначить букву и скачать отдельные файлы',
    latestZip(nested).join() === nested + '/общий.jpg' && !DIRS.has(source + '/' + nested), latestZip(nested).join());
  DIRS.delete(source + '/' + matched);
  await page.evaluate(async () => { await cpLoadShoots(); await cpScanRetouch(CP.archive, CP.settings); });
  check('с пустой папкой исходников все три съёмки остаются в Ретуши',
    await rows.count() === 3 && await page.evaluate(() => CP.shoots.length === 0) && !await page.locator('#cpShelfList .cp-empty').count());
  const extra = retouch + '/Партия/Досъёмка';
  DIRS.add(extra);
  DIRS.add(extra + '/012346');
  await page.evaluate(() => cpScanRetouch(CP.archive, CP.settings));
  check('в группе видна и новая съёмка без даты рядом с датированной, артикул остаётся внутри',
    await rows.count() === 4 && await rows.filter({ hasText: 'Досъёмка' }).getAttribute('data-path') === extra);
  DIRS.delete(extra + '/012346');
  DIRS.delete(extra);
  await page.evaluate(() => cpScanRetouch(CP.archive, CP.settings));
  check('после удаления с Диска строка пропадает из общего списка', await rows.count() === 3);
  check('съёмки без исходников открываются без ошибок браузера', !errors.length, errors.join(' | '));
  await page.evaluate(() => window.prevShelf.forEach(([key, value]) => value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value)));
  await page.close();
}

async function retouchSiteChecks(ctx, base) {
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const cat = 'disk:/Проверка сдачи', rt = cat + '/03_РЕТУШЬ', source = cat + '/01_ИСХОДНИКИ', site = cat + '/05_САЙТ';
  const name = '2026-01-03_МОДЕЛЬ_Тест', manual = 'Без даты', orig = rt + '/!_' + name + ' +', target = rt + '/ГОТОВО/!_' + name + ' +';
  const date = site + '/15.01.26', first = date + '/P/1/' + name + '/P_10', second = site + '/14.01.26/K/2/' + name + '/Бренд';
  const last = second + '/Q_51020_модель/JPEG/20.jpg', loose = first + '/P_51019_1.jpg';
  function dir(path) {
    for (let d = path; d.startsWith(cat); d = d.slice(0, d.lastIndexOf('/'))) DIRS.add(d);
  }
  function file(path) { dir(path.slice(0, path.lastIndexOf('/'))); FILES.set(path, Buffer.from('test')); }
  [source, rt + '/ГОТОВО', rt + '/Пустая', rt + '/Без сайта/51021', rt + '/' + manual + '/012345'].forEach(dir);
  for (let i = 1; i <= 15; i++) dir(site + '/' + String(i).padStart(2, '0') + '.01.26');
  for (let i = 1; i <= 20; i++) {
    file(orig + '/Бренд/P_' + (51000 + i) + '_модель/retouch.jpg');
    if (i <= 18) file(first + '/' + (51000 + i) + '_модель/photo.jpg');
  }
  file(first + '/51001_2.jpg');
  file(first + '/51999_1.jpg');
  file(second + '/Q_51020_модель/JPEG/.DS_Store');
  file(second + '/Q_51020_модель/readme.txt');
  file(date + '/Y/2/' + manual + '/012345_1.jpg');
  file(site + '/01.01.26/K/1/2026-01-01_Старая/52000/photo.jpg');
  const paired = '2026-01-02_Тест_с_исходниками';
  file(source + '/' + paired + '/640001/a.jpg');
  file(source + '/' + paired + '/640002/b.jpg');
  file(rt + '/' + paired + '/640001/a.jpg');
  file(date + '/Y/3/' + paired + '/640001/a.jpg');
  const before = MOVED.length;
  await page.addInitScript(catalog => {
    window.prevShelf = ['cp_archive', 'cp_catalog', 'cp_stage'].map(key => [key, localStorage.getItem(key)]);
    localStorage.setItem('cp_archive', catalog);
    localStorage.setItem('cp_catalog', catalog);
    localStorage.setItem('cp_stage', 'retouch');
  }, cat);
  const row = n => page.locator('#cpShelfList .cp-shoot[data-name="' + n + '"]');
  const button = page.locator('#cpShelfList [data-cp-rt-clean="' + name + '"]');
  const refresh = () => page.evaluate(async () => { cpSiteOldReset(); await cpScanStages(); });
  const click = async () => {
    await button.click({ timeout: 5000 });
    await page.waitForFunction(() => !_cpArchivingRetouch);
  };
  await page.goto(base + '#access_token=TESTTOKEN&token_type=bearer');
  await row(name).waitFor();
  await refresh();
  await page.waitForFunction(n => CP.shoots.find(s => s.name === n)?.cpArchCheck?.n === 2, paired, { timeout: 5000 });
  const pairedButton = page.locator('#cpShelfList [data-cp-rt-clean="' + paired + '"]');
  check('полный состав исходников больше остатка в 03, частично сданную съёмку архивировать нельзя',
    /На сайте 1 из 2/.test(await row(paired).textContent()) && !await pairedButton.count(), await row(paired).textContent());
  file(date + '/Y/3/' + paired + '/640002/b.jpg');
  await refresh();
  await pairedButton.waitFor({ timeout: 5000 });
  check('при совпадении полного состава есть предложение переноса, а исходники остаются на месте',
    /На сайте 2 из 2/.test(await row(paired).textContent()) && DIRS.has(source + '/' + paired) && DIRS.has(rt + '/' + paired));
  await pairedButton.click();
  await page.waitForFunction(() => !_cpArchivingRetouch);
  check('при ручной архивации только 03 исходники и обе выдачи остаются на месте',
    DIRS.has(rt + '/ГОТОВО/' + paired) && FILES.has(source + '/' + paired + '/640001/a.jpg')
    && FILES.has(source + '/' + paired + '/640002/b.jpg') && FILES.has(date + '/Y/3/' + paired + '/640001/a.jpg')
    && FILES.has(date + '/Y/3/' + paired + '/640002/b.jpg'));
  check('в ретуши без исходников считаются только совпавшие артикулы, без дублей, пустых папок и текстовых файлов',
    /На сайте 18 из 20/.test(await row(name).textContent()) && !await button.count()
    && await row(name).locator('.cp-artbar-line .cp-k3').count() === 1, await row(name).textContent());
  check('съёмка без даты находится в 05, без папки в 05 виден ноль, пустая не закрывается',
    /На сайте 1 из 1/.test(await row(manual).textContent()) && /На сайте 0 из 1/.test(await row('Без сайта').textContent())
    && !await page.locator('[data-cp-rt-clean="Пустая"]').count());
  file(loose);
  await refresh();
  check('файл с буквой рядом с папками засчитывается, чужой код не закрывает остаток',
    /На сайте 19 из 20/.test(await row(name).textContent()) && !await button.count(), await row(name).textContent());
  file(last);
  await refresh();
  check('в двух датах все 20 из 20, целиком зелёная шкала и отдельная кнопка, автоматического переноса нет',
    /На сайте 20 из 20/.test(await row(name).textContent()) && await row(name).locator('.cp-artbar-line i').count() === 1
    && await row(name).locator('.cp-artbar-line .cp-k5').count() === 1 && await button.count() === 1
    && MOVED.length === before + 1 && DIRS.has(orig) && !DIRS.has(target), await row(name).textContent());
  FILES.delete(last);
  await click();
  check('исчезнувший файл обнаружен при повторном чтении без кеша, переноса нет',
    DIRS.has(orig) && !await button.count() && /На сайте 19 из 20/.test(await row(name).textContent()) && MOVED.length === before + 1);
  file(last);
  await refresh();
  LIST_FAIL = /Q_51020_модель\/JPEG$/;
  try {
    await click();
    check('при ошибке чтения во время проверки папка остаётся в 03', DIRS.has(orig) && MOVED.length === before + 1);
    await refresh();
    check('при ошибке сканирования нет прежней зелёной отметки и кнопки', /Не удалось сверить/.test(await row(name).textContent())
      && !await button.count() && !await row(name).locator('.cp-artbar-line .cp-k5').count());
  } finally { LIST_FAIL = null; }
  await refresh();
  dir(target);
  await click();
  check('одноимённая папка в Готово защищена от замены и дублирования', DIRS.has(orig) && DIRS.has(target) && MOVED.length === before + 1);
  DIRS.delete(target);
  await button.evaluate(b => { b.click(); b.click(); });
  await page.waitForFunction(() => !_cpArchivingRetouch);
  check('даже по двойному нажатию только один перенос в существующую ГОТОВО с исходным именем, 01 и 05 не затронуты',
    MOVED.length === before + 2 && MOVED.at(-1) === orig + ' -> ' + target && !DIRS.has(orig) && !TRASHED.includes(orig)
    && FILES.has(target + '/Бренд/P_51001_модель/retouch.jpg') && FILES.has(last) && FILES.has(loose)
    && DIRS.has(source) && !DIRS.has(source + '/' + name) && !await row(name).count(), JSON.stringify(MOVED.slice(before)));
  await page.locator('[data-cp-stage="site"]').click();
  await page.waitForFunction(() => CP.siteDates?.length === 15 && !_cpSiteBusy && Object.keys(CP.siteScan).length >= 4);
  await page.waitForFunction(() => document.querySelectorAll('#cpShelfList .cp-date').length === 15);
  const dates = await page.evaluate(date => [Object.keys(CP.siteScan).length, cpSiteSummary(date).shoots], date);
  check('на вкладке сайта сразу видны 15 дат, загружены только 4 свежие, видны имена съёмок вместо букв',
    await page.locator('#cpShelfList .cp-date').count() === 15 && dates[0] === 4 && dates[1].includes(name) && dates[1].includes(manual), JSON.stringify(dates));
  await page.fill('#cpShelfSearch', 'Старая');
  await page.waitForFunction(() => !_cpSiteBusy && Object.keys(CP.siteScan).length === 15);
  await page.locator('[data-cp-date$="01.01.26"]').waitFor({ timeout: 5000 });
  check('поиск дочитывает старые даты', await page.locator('#cpShelfList .cp-date').count() === 1);
  check('сверка и перенос без ошибок браузера', !errors.length, errors.join(' | '));
  await page.evaluate(() => window.prevShelf.forEach(([key, value]) => value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value)));
  await page.close();
}

async function stageWorkflowChecks(ctx, base) {
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const cat = 'disk:/Панели этапов', name = '2026-11-25_СК_ПАНЕЛИ', a = '660101', b = '660102';
  const source = cat + '/01_ИСХОДНИКИ/' + name, rt = cat + '/03_РЕТУШЬ', rv = cat + '/04_ОТРЕТУШИРОВАНО', site = cat + '/05_САЙТ';
  const retouch = rt + '/' + name + '/Бренд/', batch = '25.11.26/Y/2/' + name + '/Бренд/';
  const review = rv + '/' + batch + 'Y_' + a, other = rv + '/' + batch + 'Y_' + b;
  const files = [source + '/Бренд/' + a + '/исходник-а.jpg', source + '/Бренд/' + b + '/исходник-б.jpg',
    retouch + 'Y_' + a + '/на-ретушь-а.jpg', retouch + 'Y_' + b + '/на-ретушь-б.jpg',
    review + '/1.tif', review + '/2.tif', other + '/1.tif'];
  for (const file of files) {
    const parts = file.split('/');
    for (let i = 2; i < parts.length; i++) DIRS.add(parts.slice(0, i).join('/'));
    FILES.set(file, Buffer.from('old ' + file));
  }
  DIRS.add(site);
  await page.goto(base + '#access_token=TESTTOKEN&token_type=bearer');
  await page.waitForFunction(() => window.CP && CP.booted);
  await page.evaluate(async ({ cat, source, name, rt, rv, site }) => {
    await cpEnsureSettings();
    await cpDictReady();
    CP.dict = cpParseDict('[Ретушёры: один]\nY\nK');
    CP.archive = cat;
    cpSet('cp_catalog', cat);
    CP.catalogList = [rt, rv, site].map(path => ({ path, name: cpFolderBase(path) }));
    Object.assign(CP.settings, { retouch: rt, retouched: rv, site });
    await cpOpenShootNow(source, name);
  }, { cat, source, name, rt, rv, site });
  await page.click('[data-cp-shoot-stage="retouch"]');
  await page.waitForFunction(() => CP_SHOOT_VIEW.cards?.length === 2);
  check('открытая ретушь возвращает правый список карточек с галочками, буквами и скачиванием',
    await page.locator('#cbOutline').isVisible() && await page.locator('[data-cp-stage-check]').count() === 2);
  await page.click('[data-cp-stage-all]');
  check('в ретуши можно отметить все видимые карточки', await page.locator('[data-cp-stage-check]:checked').count() === 2);
  await page.locator('[data-cp-stage-check="1"]').uncheck();
  await page.click('[data-cp-stage-letter="K"]');
  await page.waitForSelector('[data-cp-stage-letter="K"][aria-pressed="true"]');
  check('буква меняется на выбранной карточке и в её физической папке 03', DIRS.has(retouch + 'K_' + a) && DIRS.has(retouch + 'Y_' + b));
  await page.click('[data-cp-stage-download]');
  await page.waitForFunction(() => Object.values(cpMeta().rtdl || {}).some(x => x.l === 'K') && !CP_SHOOT_VIEW.working);
  const zipped = zipVersions(name).flatMap(([, names]) => names);
  check('ZIP берёт только отмеченные файлы из 03 и записывает, кто скачал', zipped.join() === name + '/Бренд/K_' + a + '/на-ретушь-а.jpg', zipped.join());
  await page.waitForSelector('[data-cp-stage-letter="K"][aria-pressed="true"]');
  await page.click('[data-cp-stage-letter="K"]');
  await page.waitForSelector('[data-cp-stage-letter="K"][aria-pressed="false"]');
  check('повторное нажатие буквы снимает назначение в 03', DIRS.has(retouch + a) && !DIRS.has(retouch + 'K_' + a));
  await page.click('[data-cp-shoot-stage="review"]');
  const card = page.locator('[data-cp-stage-code="' + a + '"]');
  await card.locator('[data-cp-stage-review="inspect"]').waitFor();
  check('в боковой панели 04 видны статусы карточек, решения остаются на карточке',
    /На проверке/.test(await page.locator('#cbOutline').innerText()) && await page.locator('#cbOutline input,#cbOutline [data-cp-stage-download],#cbOutline [data-cp-stage-review]').count() === 0);
  await page.click('[data-cp-stage-submit]');
  check('сдать комплект можно из открытой вкладки 04', await page.locator('#cpAccept').isVisible());
  await page.click('[data-cp-acc="close"]');
  await page.evaluate(code => {
    const c = App.cards.find(x => x.cpArticle === code);
    cpLastRv(cpRv()[c.id]).ready = { via: 'viewer_ask' };
  }, b);
  await card.locator('[data-cp-stage-review="inspect"]').click();
  check('просмотр в 04 ограничен кадрами одной карточки', await page.evaluate(() => CP.rvv.list.length === 2 && new Set(CP.rvv.list.map(x => x.id)).size === 1));
  await page.click('#cpRvv [data-rvv="close"]');
  page.once('dialog', dialog => dialog.accept('Исправить блик'));
  await card.locator('[data-cp-stage-review="rework"]').click();
  await card.getByText('Исправить блик', { exact: true }).waitFor();
  check('решение по карточке показывает замечание и статус доработки', FILES.has(review + '_доработка/1.tif') && /На доработке/.test(await page.locator('#cbOutline').innerText()));
  check('ручное снятие суффикса доработки возвращает даже одноимённые файлы на проверку', await page.evaluate(({ a, review }) => {
    const m = cpClone(cpMeta()), c = App.cards.find(x => x.cpArticle === a), last = cpLastRv(m.rv[c.id]);
    const files = last.files.map(f => ({ ...f, path: review + '/' + f.name }));
    const known = Object.fromEntries(files.map(f => [f.path, true]));
    return cpMirrorRvFromDisk(m, c, { byDir: { [review]: { files } } }, CP.shoot.name, 'Y', new Date().toISOString(), [], {}, known)
      && cpLastRv(m.rv[c.id]).status === 'review' && last.status === 'replaced';
  }, { a, review }));
  await card.locator('[data-cp-stage-replace]').setInputFiles({ name: '1.tif', mimeType: 'image/tiff', buffer: Buffer.from('fixed') });
  await card.locator('[data-cp-stage-review="approve"]').waitFor();
  check('пересдача кадра возвращает карточку на проверку и сохраняет второй кадр', FILES.get(review + '/1.tif')?.toString() === 'fixed' && FILES.has(review + '/2.tif'));
  await card.locator('[data-cp-stage-review="approve"]').click();
  await card.getByText('На сайте', { exact: true }).waitFor();
  check('на сайт копируется одна выбранная карточка, обе версии остаются в 04', FILES.has(site + '/' + batch + 'Y_' + a + '/1.tif')
    && !FILES.has(site + '/' + batch + 'Y_' + b + '/1.tif') && FILES.has(review + '/1.tif') && FILES.has(other + '/1.tif'));
  check('панели этапов работают без ошибок страницы', !errors.length, errors.join(' | '));
  await page.close();
}

async function articleFolderChecks(ctx, base) {
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const cat = 'disk:/Синхронизация', name = '2026-11-23_СК_ТЕСТ', code = '074478';
  const sourceRoot = cat + '/01_ИСХОДНИКИ', approvalRoot = cat + '/02_ОТБОР', retouchRoot = cat + '/03_РЕТУШЬ';
  const reviewRoot = cat + '/04_ОТРЕТУШИРОВАНО', siteRoot = cat + '/05_САЙТ', archive = cat + '/00_АРХИВ';
  const source = sourceRoot + '/' + name, rel = 'Бренд/' + code + '_оптика', article = source + '/' + rel;
  const approval = approvalRoot + '/' + name + '/' + rel;
  const retouch = retouchRoot + '/' + name + '/Бренд/Y_' + code + '_оптика';
  const review = reviewRoot + '/' + name + '/' + rel, site = siteRoot + '/' + name + '/' + rel;
  for (const target of [article, source + '/012345_пустая', approval, retouch, review, site, archive, retouch + '/ГОТОВО']) {
    const parts = target.split('/');
    for (let i = 2; i <= parts.length; i++) DIRS.add(parts.slice(0, i).join('/'));
  }
  for (const target of [article, approval, retouch]) FILES.set(target + '/основной.jpg', Buffer.from('first article frame'));
  FILES.set(source + '/запасной.jpg', Buffer.from('unselected frame'));
  FILES.set(review + '/сдано.jpg', Buffer.from('approved immutable'));
  FILES.set(site + '/на-сайте.jpg', Buffer.from('website immutable'));
  FILES.set(retouch + '/ГОТОВО/готово.jpg', Buffer.from('skip this folder'));
  await page.goto(base + '#access_token=TESTTOKEN&token_type=bearer');
  await page.waitForFunction(() => window.CP && CP.booted, null, { timeout: 10000 });
  const stageBarBefore = await page.evaluate(async ({ cat, source, name, archive, approvalRoot, retouchRoot, reviewRoot, siteRoot }) => {
    await cpEnsureSettings();
    await cpDictReady();
    CP.dict = cpParseDict('[Ретушёры: один]\nY\nK');
    CP.archive = cat;
    cpSet('cp_catalog', cat);
    CP.catalogList = [archive, approvalRoot, retouchRoot, reviewRoot, siteRoot].map(path => ({ path, name: cpFolderBase(path) }));
    Object.assign(CP.settings, { archive, approve: approvalRoot, retouch: retouchRoot, retouched: reviewRoot, site: siteRoot });
    CP.stageFilter = '';
    cpRenderStageBar();
    const b = document.querySelector('#cpStages button'), r = b.getBoundingClientRect(), s = getComputedStyle(b);
    const metrics = [r.left, r.top, s.fontSize, s.borderColor, s.color, s.backgroundColor, s.padding];
    await cpOpenShootNow(source, name);
    return metrics;
  }, { cat, source, name, archive, approvalRoot, retouchRoot, reviewRoot, siteRoot });
  await page.waitForFunction(() => App.cards.some(c => c.cpArticle === '074478' && cpCardPids(c).length === 1));
  const summary = await page.evaluate(() => App.cards.map(c => [c.cpArticle, cpCardPids(c).length]));
  check('шесть цифр с ведущим нулём распознаются без правил типа съёмки, пустая папка тоже создаёт карточку', JSON.stringify(summary) === '[["012345",0],["074478",1]]', JSON.stringify(summary));
  const stageBarInside = await page.evaluate(() => {
    const b = document.querySelector('#cpShootStageTabs button'), r = b.getBoundingClientRect(), s = getComputedStyle(b);
    return [r.left, r.top, s.fontSize, s.borderColor, s.color, s.backgroundColor, s.padding];
  });
  check('переключатель в съёмке расположен и оформлен как на витрине', stageBarBefore.every((v, i) => i < 2 ? Math.abs(v - stageBarInside[i]) <= 1 : v === stageBarInside[i]), JSON.stringify([stageBarBefore, stageBarInside]));
  const cardId = await page.evaluate(() => App.cards.find(c => c.cpArticle === '074478').id);
  const old = source + '/раньше-был-в-отборе.jpg';
  FILES.set(old, Buffer.from('a previously selected frame'));
  await page.evaluate(async id => {
    await cpSyncPhotos(false);
    const card = cbCardById(id);
    card.cpFolderLinked = false;
    card.pids = [App.photos.find(p => p.name === 'раньше-был-в-отборе.jpg').id];
    CP.cardSnap = cpSnapNow();
    cpCollectCards();
  }, cardId);
  await page.waitForFunction(() => !cpqCount());
  await page.evaluate(() => cpSyncPhotos(false));
  check('первый перенос объединяет прежний отбор с папкой и сохраняет исходники и версии этапов',
    FILES.has(old) && FILES.has(article + '/раньше-был-в-отборе.jpg') && FILES.has(article + '/основной.jpg')
    && !FILES.has(approval + '/раньше-был-в-отборе.jpg') && !FILES.has(retouch + '/раньше-был-в-отборе.jpg')
    && await page.evaluate(id => cpCardPids(cbCardById(id)).length === 2, cardId));
  await page.evaluate(id => {
    cpSetActiveCard(id);
    cbCardById(id).pids.push(App.photos.find(p => p.name === 'запасной.jpg').id);
    cbRenderCards();
  }, cardId);
  check('правка состава ждёт смены карточки, закрытие страницы вызывает предупреждение', !FILES.has(article + '/запасной.jpg') && await page.evaluate(() => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented && !cpqCount() && Object.keys(cpDrafts()).length === 1;
  }));
  const privateDraft = await page.evaluate(async ({ source, cardId }) => {
    await cpFlushSave();
    const { data } = await CPDisk.readState(source);
    return (data.cards || []).find(c => c.id === cardId).pids.length === 2 && !Object.keys(data.meta.cp.q || {}).length;
  }, { source, cardId });
  check('черновик виден автору, в общих данных коллеги видят только последний сохранённый отбор', privateDraft);
  await page.evaluate(id => {
    const card = cbCardById(id), backup = JSON.parse(localStorage.getItem(cpDraftKey(CP.shoot.path)));
    if (!backup[id]) throw new Error('не записан черновик');
    CP_ARTICLE_DRAFTS = { path: '', cards: {} };
    cpApplyRemote(cpClone(CP.base));
  }, cardId);
  check('черновик восстанавливается из браузера поверх общего отбора', await page.evaluate(id =>
    cpCardPids(cbCardById(id)).some(pid => cbPhotoById(pid).name === 'запасной.jpg') && !cpqCount(), cardId));
  await page.evaluate(() => cpSetActiveCard(App.cards.find(c => c.cpArticle === '012345').id));
  await page.waitForFunction(() => !cpqCount());
  await page.evaluate(() => cpSyncPhotos(false));
  check('добавленный кадр скопирован в папку артикула и существующие 02 и 03, оригинал сохранился',
    [source, article, approval, retouch].every(target => FILES.has(target + '/запасной.jpg')) &&
    !FILES.has(review + '/запасной.jpg') && !FILES.has(site + '/запасной.jpg'));
  await page.evaluate(id => {
    cpSetActiveCard(id);
    const card = cbCardById(id);
    card.pids = cpCardPids(card).filter(pid => cbPhotoById(pid).name !== 'основной.jpg');
    cbRenderCards();
    cpSetActiveCard(App.cards.find(c => c.cpArticle === '012345').id);
  }, cardId);
  await page.waitForFunction(() => !cpqCount());
  await page.evaluate(() => cpSyncPhotos(false));
  check('убранный кадр остаётся в «Лишние кадры» исходников и исчезает из карточек 02 и 03',
    FILES.has(source + '/Лишние кадры/' + rel + '/основной.jpg') && [article, approval, retouch].every(target => !FILES.has(target + '/основной.jpg'))
    && await page.evaluate(id => cpCardPids(cbCardById(id)).every(pid => cbPhotoById(pid).name !== 'основной.jpg'), cardId));
  FILES.set(article + '/руками.jpg', Buffer.from('added by hand'));
  await page.evaluate(() => cpSyncPhotos(false));
  await page.waitForFunction(() => !cpqCount());
  check('ручное добавление на Диске меняет карточку и копии до ретуши', [approval, retouch].every(target => FILES.has(target + '/руками.jpg'))
    && await page.evaluate(id => cpCardPids(cbCardById(id)).some(pid => cbPhotoById(pid).name === 'руками.jpg'), cardId));
  await page.evaluate(() => cpFlushSave());
  await page.evaluate(id => cpSetActiveCard(id), cardId);
  await page.click('[data-cp-shoot-stage="retouch"]');
  await page.waitForFunction(() => CP_SHOOT_VIEW.key === 'retouch' && !CP_SHOOT_VIEW.loading);
  check('вкладка «Ретушь» открывает тот же артикул, берёт только файлы этапа и пропускает «ГОТОВО»',
    await page.evaluate(() => CP_SHOOT_VIEW.chosen === '074478' && CP_SHOOT_VIEW.files.map(x => x.file.name).sort().join() === 'запасной.jpg,руками.jpg'));
  if (!process.env.BLOCK_PREVIEW) await page.waitForFunction(() => [...document.querySelectorAll('#cpShootStageView .cb-page img')].filter(img => img.naturalWidth).length === 2);
  check('ретушь показывает кадры на листе артикула с буквой и статусом', await page.evaluate(() => {
    const card = document.querySelector('#cpShootStageView [data-cp-stage-code="074478"]');
    return card.querySelectorAll('.cb-page .cb-box').length === 2 && card.querySelector('.cb-card-head b[title]').textContent === 'Y'
      && !!card.querySelector('.cb-card-head strong').textContent && document.querySelector('[data-cp-shoot-stage="retouch"]').getAttribute('aria-pressed') === 'true';
  }));
  if (process.env.CP_STAGE_SHOT) await page.screenshot({ path: process.env.CP_STAGE_SHOT });
  await page.click('#cpShootStageView [data-cp-stage-preview="0"]');
  await page.keyboard.press('ArrowRight');
  check('кадры этапа листаются в крупном виде внутри артикула', await page.evaluate(() => CP.lb.stage && CP.lb.list.length === 2 && CP.lb.i === 1));
  await page.keyboard.press('Escape');
  await page.evaluate(() => cpShowShootStage('review'));
  await page.waitForFunction(() => CP_SHOOT_VIEW.key === 'review' && !CP_SHOOT_VIEW.loading);
  check('вкладка «Отретушировано» показывает только сданное', await page.evaluate(() => CP_SHOOT_VIEW.files.map(x => x.file.name).join() === 'сдано.jpg'));
  FILES.delete(review + '/сдано.jpg');
  await page.evaluate(() => cpShowShootStage('review', true));
  await page.waitForFunction(() => !CP_SHOOT_VIEW.loading);
  check('ручное удаление в 04 видит только 04, исходники и копия сайта остаются', await page.evaluate(() => !CP_SHOOT_VIEW.files.length)
    && FILES.has(article + '/руками.jpg') && FILES.has(site + '/на-сайте.jpg'));
  FILES.set(review + '/убрать.jpg', Buffer.from('one copy to remove'));
  FILES.set(site + '/убрать.jpg', Buffer.from('one copy to remove'));
  await page.evaluate(() => cpShowShootStage('review', true));
  await page.waitForFunction(() => !CP_SHOOT_VIEW.loading && CP_SHOOT_VIEW.files.length === 1);
  await page.click('[data-cp-stage-preview="0"]');
  page.once('dialog', dialog => dialog.accept());
  await page.click('[data-lb="stage-trash"]');
  await page.waitForFunction(() => !cpqCount() && !CP_SHOOT_VIEW.loading && !CP_SHOOT_VIEW.files.length);
  check('удаление в программе кладёт в Корзину только выбранную копию этапа', TRASHED.includes(review + '/убрать.jpg')
    && !FILES.has(review + '/убрать.jpg') && FILES.has(site + '/убрать.jpg'));
  const batches = [reviewRoot + '/23.11.26/Y/1/' + name + '/Бренд/Y_' + code + '_оптика',
    reviewRoot + '/24.11.26/K/2/' + name + '/Бренд/K_' + code + '_оптика', reviewRoot + '/' + name + '/Бренд/099999_оптика'];
  batches.forEach((dir, i) => {
    const parts = dir.split('/');
    for (let n = 2; n <= parts.length; n++) DIRS.add(parts.slice(0, n).join('/'));
    FILES.set(dir + '/' + (i + 1) + '.jpg', Buffer.from('batch ' + i));
  });
  await page.evaluate(async ({ source, name }) => { await cpOpenShoot(source, name, 'review'); }, { source, name });
  await page.waitForFunction(() => CP_SHOOT_VIEW.key === 'review' && !CP_SHOOT_VIEW.loading);
  check('открытие съёмки на 04 объединяет кадры из разных дней и дропов по артикулу и показывает другие карточки', await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#cpShootStageView .cp-stage-card')];
    return cards.find(c => c.dataset.cpStageCode === '074478').querySelectorAll('.cb-page button').length === 2
      && cards.find(c => c.dataset.cpStageCode === '074478').querySelector('b[title]').textContent === 'K · Y'
      && cards.some(c => c.dataset.cpStageCode === '099999') && !CP_SHOOT_VIEW.filter;
  }));
  await page.click('[data-cp-shoot-stage="site"]');
  await page.waitForFunction(() => CP_SHOOT_VIEW.key === 'site' && !CP_SHOOT_VIEW.loading);
  check('Сайт открывается листом с файлами 05 и статусом «На сайте»', await page.evaluate(() => {
    const c = document.querySelector('#cpShootStageView [data-cp-stage-code="074478"]');
    return c.querySelectorAll('.cb-page button').length === 2 && c.querySelector('strong').textContent === 'На сайте';
  }));
  await page.evaluate(() => { window.stageCardBeforeRefresh = document.querySelector('#cpShootStageView .cp-stage-card'); });
  await page.evaluate(() => cpShowShootStage('site', true, false, true));
  check('фоновая сверка сохраняет листы на месте, если на Диске всё по-прежнему', await page.evaluate(() =>
    window.stageCardBeforeRefresh === document.querySelector('#cpShootStageView .cp-stage-card')));
  batches.forEach((dir, i) => { FILES.delete(dir + '/' + (i + 1) + '.jpg'); DIRS.delete(dir); });
  await page.evaluate(id => {
    cpShowShootStage('source');
    CP.brakAuto = { kind: 'photo', note: 'Тестовая причина' };
    cpDoAction('reshoot', cpCardPids(cbCardById(id)), id);
  }, cardId);
  await page.waitForFunction(id => !!((cpMeta().articleBrak || {})[id] || {}).path && !cpqCount(), cardId);
  const snapshot = await page.evaluate(id => cpMeta().articleBrak[id].path, cardId);
  await page.evaluate(() => cpSyncPhotos(false));
  check('брак переименовывает артикул на месте и сохраняет полную копию в отдельном архиве',
    snapshot.startsWith(archive + '/_БРАК/' + name + '/_Версии/') && snapshot.endsWith('/' + rel + '_брак')
    && !DIRS.has(article) && DIRS.has(article + '_брак') && FILES.has(snapshot + '/руками.jpg')
    && FILES.has(retouch + '/руками.jpg') && await page.evaluate(id => cbCardById(id).cpArticleDir.endsWith('_брак')
      && cpMeta().cardStatus[id].note === 'Тестовая причина', cardId));
  await page.evaluate(id => { cpDoAction('', cpCardPids(cbCardById(id)), id); }, cardId);
  await page.waitForFunction(id => !cpqCount() && !cpMeta().cardStatus[id], cardId);
  await page.evaluate(() => cpSyncPhotos(false));
  check('снять брак возвращает имя артикула и сохраняет архивную копию',
    DIRS.has(article) && !DIRS.has(article + '_брак') && FILES.has(snapshot + '/руками.jpg')
    && await page.evaluate(id => !cbCardById(id).cpArticleDir.endsWith('_брак'), cardId));
  const routed = await page.evaluate(() => {
    const cards = [{ id: 'first', title: '074478', cpArticle: '074478', cpArticleDir: 'Первый/074478_оптика' },
      { id: 'second', title: '074478', cpArticle: '074478', cpArticleDir: 'Второй/074478_оптика' }];
    const file = new File(['frame'], 'новое-имя.jpg', { type: 'image/jpeg' });
    const grouped = cpPlanUpload([{ file, rel: 'вся съёмка/Второй/Y_074478_оптика/новое-имя.jpg' }], { cards });
    const ambiguous = cpPlanUpload([{ file, rel: '074478_оптика/новое-имя.jpg' }], { cards });
    return [Object.keys(grouped.groups).join(), ambiguous.unmatched.length, Object.keys(ambiguous.groups).length];
  });
  check('сдача с повторяющимся артикулом определяется путём бренда; без него приложение просит уточнения', JSON.stringify(routed) === '["second",1,0]', JSON.stringify(routed));
  await page.evaluate(async ({ article }) => {
    await CPDisk.proxyMove([{ from: article, path: article + '_брак' }]);
    await cpSyncPhotos(false);
  }, { article });
  await page.waitForFunction(id => (cpMeta().articleBrak || {})[id] && !cpqCount(), cardId);
  const second = await page.evaluate(id => cpMeta().articleBrak[id].path, cardId);
  await page.evaluate(async ({ article }) => {
    await CPDisk.proxyMove([{ from: article + '_брак', path: article }]);
    await cpSyncPhotos(false);
  }, { article });
  await page.waitForFunction(id => !cpqCount() && !cpMeta().cardStatus[id], cardId);
  check('суффикс, добавленный и снятый прямо на Диске, меняет ту же карточку; обе копии остаются в архиве',
    snapshot !== second && [snapshot, second].every(path => FILES.has(path + '/руками.jpg')) && DIRS.has(article)
    && await page.evaluate(id => cbCardById(id).cpArticleDir === 'Бренд/074478_оптика', cardId));
  const cancelled = source + '/отменила.jpg', ready = source + '/добавила-перед-отправкой.jpg';
  FILES.set(cancelled, Buffer.from('gesture cancelled'));
  FILES.set(ready, Buffer.from('save before dispatch'));
  await page.evaluate(async id => {
    await cpSyncPhotos(false);
    const card = cbCardById(id), undo = App.photos.find(p => p.name === 'отменила.jpg');
    cpSetActiveCard(id);
    card.pids.push(undo.id);
    cbRenderCards();
    card.pids = card.pids.filter(pid => pid !== undo.id);
    cbRenderCards();
  }, cardId);
  check('добавление и отмена до ухода не создают задания и не трогают файлы', !FILES.has(article + '/отменила.jpg')
    && await page.evaluate(() => !Object.keys(cpDrafts()).length && !cpqCount()));
  FAIL_COPY = /074478_оптика\/добавила-перед-отправкой\.jpg$/;
  await page.evaluate(id => {
    const card = cbCardById(id);
    card.pids.push(App.photos.find(p => p.name === 'добавила-перед-отправкой.jpg').id);
    cbRenderCards();
    cpDoAction('retouch', cpCardPids(card), id);
  }, cardId);
  await page.waitForFunction(() => Object.values(CPQ.ops).some(({ op }) => op.kind === 'article-save' && op.tries));
  check('кнопка «На ретушь» ставит отправку после сохранения; при сбое отправка ждёт',
    !FILES.has(retouch + '/добавила-перед-отправкой.jpg') && await page.evaluate(() =>
      Object.values(CPQ.ops).some(({ op }) => op.kind === 'article-send' && op.waitsFor.some(id => CPQ.ops[id]))));
  FAIL_COPY = null;
  await page.click('#cpQueue [data-cpq="now"]');
  await page.waitForFunction(() => !cpqCount());
  check('после сохранения отправка проходит из папки артикула и сохраняет букву на этапе', FILES.has(article + '/добавила-перед-отправкой.jpg')
    && FILES.has(retouch + '/добавила-перед-отправкой.jpg') && DIRS.has(retouch));

  const working = article + '/руками.jpg';
  await page.evaluate(async id => {
    await cpSyncPhotos(false);
    const card = cbCardById(id);
    card.pids = card.pids.filter(pid => cbPhotoById(pid).name !== 'руками.jpg');
    cbRenderCards();
  }, cardId);
  const colleague = Buffer.from('colleague saved a different file at the same path');
  FILES.set(working, colleague);
  await page.click('[data-cp-save-article="' + cardId + '"]');
  await page.waitForFunction(() => Object.values(CPQ.ops).some(({ op }) => op.kind === 'article-save' && op.stuck));
  check('если коллега заменил убираемый файл, сохранение показывает конфликт и оставляет его копию на месте',
    FILES.get(working).equals(colleague) && !FILES.has(source + '/Лишние кадры/' + rel + '/руками.jpg')
    && await page.evaluate(() => Object.values(CPQ.ops).some(({ op }) => op.err.includes('изменился на Диске'))));
  await page.evaluate(() => {
    const id = Object.keys(CPQ.ops).find(key => CPQ.ops[key].op.stuck);
    cpqDrop(id);
  });

  const zipFile = retouch + '/архив/особый.jpg';
  DIRS.add(retouch + '/архив');
  FILES.set(zipFile, Buffer.from('export frame with nested folders'));
  const bundles = await page.evaluate(async ({ name, zipFile, retouchRoot, size }) => {
    const stageFile = { path: zipFile, size: size, name: 'особый.jpg' };
    const group = [{ root: retouchRoot + '/' + name }];
    const entry = { f: stageFile, name: zipFile.slice(group[0].root.length + 1) };
    const relative = cpStageZipName(group, entry, 'U', ['Y', 'U'], null);
    const files = [{ from: stageFile.path, size: stageFile.size, name: relative }];
    const first = await cpExportBundle(name, files, 'Первая выгрузка');
    const original = CPDisk.proxyMpu;
    CPDisk.proxyMpu = function (r) {
      return r.op === 'start' ? Promise.reject({ status: 501 }) : original(r);
    };
    try {
      const second = await cpExportBundle(name, files, 'Запасная выгрузка');
      return [first.parts[0].path, second.parts[0].path, first.parts[0].href, second.parts[0].href];
    } finally { CPDisk.proxyMpu = original; }
  }, { name, zipFile, retouchRoot, size: FILES.get(zipFile).length });
  check('обычный и запасной ZIP имеют чистое имя съёмки, разные ссылки, папку бренда, букву и вложенный путь',
    bundles[0] !== bundles[1] && bundles.slice(0, 2).every(key => key.endsWith('/' + name + '.zip'))
    && bundles.slice(2, 4).every(href => new URL(href).searchParams.get('name') === name + '.zip')
    && bundles.slice(0, 2).every(key => (ZIPS.get(key) || []).join() === name + '/Бренд/U_074478_оптика/архив/особый.jpg'), JSON.stringify(bundles));
  const named = await page.evaluate(() => {
    CP.dict = cpParseDict('[Ретушёры: один]\nY\nU');
    const input = rel => ({ file: new File(['retouch'], 'IMG.jpg'), rel });
    const data = { name: '2026-11-23_СК_СЪЁМКА_Y_1', cards: [{ id: 'card', title: '074478', cpArticle: '074478' }] };
    const plain = cpPlanUpload([input(data.name + '/Бренд/074478_оптика/IMG.jpg')], data);
    const tagged = cpPlanUpload([input(data.name + '/Бренд/U_074478_оптика_SO/IMG.jpg')], data);
    return [plain.letter, plain.n, tagged.letter, tagged.n, Object.keys(tagged.groups).join()];
  });
  check('часть настоящего имени съёмки не становится буквой и номером; буква читается из папки артикула',
    JSON.stringify(named) === '["","","U","","card"]', JSON.stringify(named));

  const modelName = '2026-11-23_СК_МОДЕЛЬ', model = sourceRoot + '/' + modelName;
  const modelRel = '40/002222_модель';
  const look = model + '/40', articleModel = model + '/' + modelRel;
  const modelApproval = approvalRoot + '/' + modelName + '/' + modelRel;
  const modelRetouch = retouchRoot + '/' + modelName + '/' + modelRel;
  for (const target of [articleModel, modelApproval, modelRetouch]) {
    const parts = target.split('/');
    for (let i = 2; i <= parts.length; i++) DIRS.add(parts.slice(0, i).join('/'));
    FILES.set(target + '/заменить.jpg', Buffer.from('old frame in model card'));
  }
  FILES.set(look + '/новый.jpg', Buffer.from('new frame from look'));
  FILES.set(look + '/общий.jpg', Buffer.from('stay in look'));
  await page.evaluate(async ({ model, modelName }) => {
    await cpFlushSave();
    cpOpenShootNow(model, modelName);
  }, { model, modelName });
  await page.waitForFunction(() => App.cards.some(c => c.cpArticle === '002222' && cpCardPids(c).length === 1));
  await page.evaluate(() => {
    const card = App.cards.find(c => c.cpArticle === '002222');
    cpSetActiveCard(card.id);
    card.pids = [App.photos.find(p => p.name === 'новый.jpg').id];
    cbRenderCards();
    cpDoAction('retouch', cpCardPids(card), card.id);
  });
  await page.waitForFunction(() => !cpqCount());
  await page.evaluate(() => cpSyncPhotos(false));
  check('замена в модельной карточке: снятый кадр возвращён непосредственно в лук 40, на ретушь идёт только новый',
    FILES.has(look + '/заменить.jpg') && FILES.has(look + '/новый.jpg')
    && FILES.has(articleModel + '/новый.jpg') && !FILES.has(articleModel + '/заменить.jpg')
    && FILES.has(modelApproval + '/новый.jpg') && !FILES.has(modelApproval + '/заменить.jpg')
    && FILES.has(modelRetouch + '/новый.jpg') && !FILES.has(modelRetouch + '/заменить.jpg') && !FILES.has(modelRetouch + '/общий.jpg')
    && !DIRS.has(model + '/Лишние кадры'));
  check('номер или имя лука не ограничивают возврат; для оптики он не применяется', await page.evaluate(() =>
    cpModelArticleLook('2026-11-23_СК_МОДЕЛЬ', '30/002222_модель') === '30'
    && cpModelArticleLook('2026-11-23_СК_МОДЕЛЬ', '40/002222_модель') === '40'
    && cpModelArticleLook('2026-11-23_СК_ОПТИКА', '40/002222_оптика') === ''));

  const rvFixture = await page.evaluate(async ({ reviewRoot, modelName }) => {
    await cpFlushSave();
    CP.dict = cpParseDict('[Ретушёры: один]\nY');
    const id = App.cards.find(c => c.cpArticle === '002222').id;
    return { id, day: cpToday(), base: cpReviewDropDir(reviewRoot, modelName, 'Y', { date: cpToday(), n: '4' }) };
  }, { reviewRoot, modelName });
  const submit = (items) => page.evaluate(async ({ model, modelName, items }) => {
    cpAcceptOpen(model, modelName);
    const st = CP.accept;
    st.data = cbProjectData();
    st.letter = 'Y';
    st.n = '4';
    st.nAuto = false;
    const files = items.map(([rel, bytes]) => ({ rel: modelName + '/40/Y_002222_модель/' + rel, file: new File([bytes], rel.split('/').pop()) }));
    cpAcceptAdd(files);
    await cpAcceptUpload();
    return document.getElementById('cbToast').textContent;
  }, { model, modelName, items });
  const resultDir = rvFixture.base + '/40/Y_002222_модель';
  const first = await submit([['frame.tif', 'first'], ['frame.tif', 'first'], ['FRAME.tif', 'other'], ['вид/frame.tif', 'third']]);
  const currentFiles = () => [...FILES.keys()].filter(path => path.startsWith(resultDir + '/')).map(path => path.slice(resultDir.length + 1)).sort();
  check('04: программа создаёт дату/ретушёра/дроп/съёмку/лук/артикул; повтор одного файла пропускается, разные сохраняются',
    /Загружено в/.test(first) && JSON.stringify(currentFiles()) === JSON.stringify(['FRAME_2.tif', 'frame.tif', 'вид/frame.tif'].sort()),
    JSON.stringify([resultDir, currentFiles(), first]));
  FILES.set(resultDir + '/лишний-старый.tif', Buffer.from('not in last version'));
  const rootOnDisk = reviewRoot + '/' + modelName;
  DIRS.add(rootOnDisk);
  const scanned = await page.evaluate(async ({ modelName, rvFixture, rootOnDisk }) => {
    const plain = await cpFindShootIn(CP.settings.retouched, modelName, 4, true);
    const listing = await cpReadStage('review', CP.archive, CP.settings);
    return [plain.some(d => d.path === rootOnDisk), plain.some(d => d.path === rvFixture.base),
      (listing[2][modelName.toLowerCase()] || []).includes(rvFixture.base)];
  }, { modelName, rvFixture, rootOnDisk });
  check('сверка 04 читает плоскую старую папку и новый дроп одной съёмки', scanned.every(Boolean), JSON.stringify(scanned));
  UPLOAD_FAIL = { re: /bad\.tif$/, n: 100 };
  await page.evaluate(() => { CP.upRetryMs = 5; });
  const failed = await submit([['bad.tif', 'never upload'], ['good.tif', 'upload OK']]);
  UPLOAD_FAIL = null;
  check('при сбое одного файла карточки прежний 04 остаётся целым, новая часть не появляется',
    /Комплект не заменился/.test(failed) && currentFiles().includes('лишний-старый.tif') && !currentFiles().includes('good.tif'), failed);
  await submit([['replace.tif', 'complete new version']]);
  check('повторная сдача в том же дропе заменяет папку целиком, включая старые файлы вне сохранённого списка',
    currentFiles().join() === 'replace.tif' && await page.evaluate(({ id, resultDir, reviewRoot }) => {
      const list = cpRv()[id], last = list.at(-1);
      return list.length === 2 && last.dir === resultDir && last.n === '4' && cpReviewRel(reviewRoot, last.dir) === '40/Y_002222_модель';
    }, { id: rvFixture.id, resultDir, reviewRoot }), JSON.stringify(currentFiles()));
  const manual = await page.evaluate(({ id, resultDir }) => {
    const m = cpClone(cpMeta()), card = cbCardById(id), latest = m.rv[id].at(-1), frame = latest.files[0];
    const folder = { byDir: { [resultDir]: { files: [{ ...frame, md5: 'different-md5' }] } } };
    const known = { [frame.path]: true }, now = new Date().toISOString();
    const changed = cpMirrorRvFromDisk(m, card, folder, CP.shoot.name, 'Y', now, [], {}, known);
    const same = cpMirrorRvFromDisk(m, card, folder, CP.shoot.name, 'Y', now, [], {}, known);
    return !!frame.md5 && changed && !same && latest.status === 'replaced' && m.rv[id].at(-1).status === 'review';
  }, { id: rvFixture.id, resultDir });
  check('ручная замена файла с прежним именем и размером создаёт одну новую версию на проверку', manual);
  check('папки и вкладки без ошибок страницы', !errors.length, errors.join(' | '));
  await page.close();
}

(async () => {
  const srv = http.createServer((req, res) => {
    const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/content-pulse\/?/, '/') || '/');
    const file = fs.existsSync(f) && fs.statSync(f).isFile() ? f : path.join(ROOT, 'index.html');
    res.writeHead(200, { 'content-type': file.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(file));
  }).listen(0);
  const base = 'http://127.0.0.1:' + srv.address().port + '/content-pulse/';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.route(/yandex\.(ru|net)|yandexcloud\.net/, route);
  /* фоновое зеркало всех съёмок (2.0.119) пишет в отборы и выработку само — в тестах включаем только там, где проверяем его */
  await ctx.addInitScript(() => { window.cpNoMirrorAll = true; });
  if (process.env.CP_ARTICLE_ONLY) {
    await retouchBrakChecks(ctx, base);
    await diagnosticsChecks(ctx, base);
    await downloadReliabilityChecks(ctx, base);
    await retouchTransferChecks(ctx, base);
    await retouchLookChecks(ctx, base);
    await stageWorkflowChecks(ctx, base);
    await retouchWithoutSourcesChecks(ctx, base);
    await retouchSiteChecks(ctx, base);
    await articleFolderChecks(ctx, base);
    await browser.close(); srv.close();
    process.exit(results.some(r => !r[1]) ? 1 : 0);
  }
  const page = await ctx.newPage();
  await page.addInitScript(() => { localStorage.setItem('cp_follow_card', '0'); });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  /* вход: токен приходит в #access_token */
  await page.goto(base + '#access_token=TESTTOKEN&token_type=bearer');
  await page.waitForSelector('.cp-shoot', { timeout: 8000 });
  check('после входа токен убран из адреса', !(await page.url()).includes('access_token'));
  check('витрина: все съёмки из архива', (await page.$$('.cp-shoot')).length === 4);
  check('витрина: имя пользователя', (await page.textContent('#cpUser')) === 'Маша');
  check('на витрине виден номер версии', /^2\.0\.\d+$/.test(await page.textContent('#cpVersion')));

  await page.fill('#cpShelfSearch', '1043');
  check('поиск по коду', (await page.$$('.cp-shoot')).length === 1);

  await page.dblclick('.cp-shoot');
  await page.waitForFunction(() => !document.getElementById('cpShelf').classList.contains('cp-open'));
  await page.waitForFunction(() => App.photos.filter(p => p.dataUrl).length === 3, null, { timeout: 8000 });
  check('съёмка: 3 JPEG включая часть в подпапке, превью загружены', true);
  check('галерея отрисована', (await page.$$('#cbTrayGrid .cb-thumb')).length === 3);
  await page.selectOption('#cpFolderFilter', 'part2');
  check('фильтр по папке: только содержимое part2', (await page.$$('#cbTrayGrid .cb-thumb')).length === 1);
  await page.selectOption('#cpFolderFilter', '/');
  check('фильтр: только корень съёмки', (await page.$$('#cbTrayGrid .cb-thumb')).length === 2);
  await page.selectOption('#cpFolderFilter', '');
  check('фильтр сброшен: все папки', (await page.$$('#cbTrayGrid .cb-thumb')).length === 3);
  await page.waitForFunction(() => !App.dirty, null, { timeout: 8000 });
  check('общий файл отбора создан на Диске', FILES.has('disk:/Архив/LM-1043/_contentpulse.json'));

  /* разбор кода 09.11, пункт 5: «Файл → Сохранить» был привязан к старой функции Cardboard (скачать .cardboard) */
  {
    const key = 'disk:/Архив/LM-1043/_contentpulse.json';
    let dl = 0; const onDl = () => dl++; page.on('download', onDl);
    const before = String(FILES.get(key));
    await page.evaluate(() => { cpEvent('open', [], { note: 'тест кнопки Сохранить' }, true); document.getElementById('cbBtnSave').click(); });
    await page.waitForFunction(() => !App.dirty && !CP.saving, null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(300);
    page.off('download', onDl);
    check('«Файл → Сохранить» пишет отбор на Диск, а не скачивает файл .cardboard', dl === 0 && String(FILES.get(key)) !== before && /тест кнопки Сохранить/.test(String(FILES.get(key))), 'скачиваний ' + dl);
  }
  /* фото с компьютера, брошенное в галерею, больше не встраивается в файл отбора (кадры — только с Диска) */
  {
    const r = await page.evaluate(async () => {
      var before = App.photos.length;
      App.trayTab = 'photo';
      var dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'local.png', { type: 'image/png' }));
      document.getElementById('cbTrayGrid').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      await new Promise(res => setTimeout(res, 400));
      return [App.photos.length - before, document.getElementById('cbToast').textContent];
    });
    check('фото, брошенное в галерею, не встраивается в отбор — подсказка про «Догрузить»', r[0] === 0 && /Догрузить/.test(r[1]), JSON.stringify(r));
  }

  /* карточка из шаблона + кадр в слот (через модель — drag&drop эмулировать дорого) */
  await page.evaluate(() => {
    var tpl = App.templates[0];
    cbAddCardFromTpl(tpl.id);
    var c = App.cards[0];
    c.title = 'Лук 1';
    if (c.mode === 'auto') c.pids = [App.photos[0].id, App.photos[1].id];
    else { c.slots[0].pid = App.photos[0].id; if (c.slots[1]) c.slots[1].pid = App.photos[1].id; }
    cbMarkDirty(); cbRenderCards(); cbRenderTray();
  });
  check('карточка собрана, на кадрах кнопки «на ретушь» и «ещё»', (await page.$$('#cbCards .cp-acts .cp-act-rt')).length >= 1 && (await page.$$('#cbCards .cp-acts .cp-act-more')).length >= 1);
  check('в шапке карточки сразу «На ретушь»', (await page.$$('#cbCards [data-cp-card-retouch]')).length === 1);

  /* действие с карточкой: на ретушь -> копии в <съёмка>/Ретушь/ (папка ретуши не задана) */
  await page.click('#cbCards [data-cp-card-retouch]');
  await page.waitForFunction(() => App.projectMeta.cp.events.some(e => e.action === 'to_retouch'), null, { timeout: 8000 });
  check('ретушь без настройки: копии в <съёмка>/Ретушь/', FILES.has('disk:/Архив/LM-1043/Ретушь/a.jpg'));
  check('ретушь: оригиналы на месте', FILES.has('disk:/Архив/LM-1043/a.jpg'));
  check('бейдж статуса на кадре', (await page.$$('#cbCards .cp-badge.cp-retouch')).length >= 1);
  check('строка статусов', (await page.textContent('#cpStatusLine')).includes('ретушь'));
  check('после отправки в шапке карточки «В ретуши»', (await page.textContent('#cbCards [data-cp-card-retouch]')).trim() === 'В ретуши');

  /* просмотр крупно: двойной клик в галерее, листание, лайк */
  await page.dblclick('#cbTrayGrid .cb-thumb');
  await page.waitForSelector('#cpLb.cp-open', { timeout: 5000 });
  await page.waitForFunction(() => /крупно/.test(document.getElementById('cpLbNote').textContent) && Object.keys(CP.big).length >= 1, null, { timeout: 8000 });
  check('двойной клик в галерее открывает кадр крупно (превью 2400 px)', PREVIEW_CALLS.big >= 1);
  const first = await page.textContent('#cpLbName');
  await page.keyboard.press('ArrowRight');
  check('стрелка листает к следующему кадру', (await page.textContent('#cpLbName')) !== first && (await page.textContent('#cpLbCount')).startsWith('2 /'));
  await page.keyboard.press('l');
  check('L ставит лайк', await page.evaluate(() => Object.keys(cpMeta().likes).length === 1) && (await page.textContent('#cpLb [data-lb="like"]')) === 'Убрать лайк');
  await page.keyboard.press('Escape');
  check('Esc закрывает просмотр', !(await page.$('#cpLb.cp-open')));
  await page.waitForTimeout(500);
  check('лайк виден на кадре в галерее', (await page.$$('#cbTrayGrid .cp-badge.cp-like')).length === 1);
  await page.check('#cpLikedOnly');
  check('фильтр «только лайки»', (await page.$$('#cbTrayGrid .cb-thumb')).length === 1);
  await page.uncheck('#cpLikedOnly');
  await page.waitForFunction(() => !App.dirty, null, { timeout: 8000 });
  check('лайк сохранён в отборе на Диске', Object.keys(JSON.parse(FILES.get('disk:/Архив/LM-1043/_contentpulse.json').toString()).meta.cp.likes || {}).length === 1);
  await page.waitForFunction(() => !App.dirty, null, { timeout: 8000 });
  const saved = JSON.parse(FILES.get('disk:/Архив/LM-1043/_contentpulse.json').toString());
  check('отбор сохранён на Диск: карточка, статусы, журнал с автором',
    saved.cards.length === 1 && Object.keys(saved.meta.cp.status).length >= 1
    && saved.meta.cp.events.some(e => e.action === 'to_retouch' && e.actor === 'Маша'));
  check('превью в файл отбора не попадают', saved.photos.every(p => !p.dataUrl));
  check('копии из Ретушь не попали в галерею', await page.evaluate(() => App.photos.every(p => !/Ретушь/.test(p.disk || ''))));

  /* новая часть съёмки */
  FILES.set('disk:/Архив/LM-1043/part2/d.jpg', process.env.BLOCK_PREVIEW ? png(60, 40) : Buffer.from('D'.repeat(50)));
  await page.evaluate(() => { document.getElementById('cpMenuRefresh').click(); });
  await page.waitForFunction(() => App.photos.length === 4, null, { timeout: 8000 });
  check('обновить съёмку: подтянута новая часть', true);

  /* конфликт: кто-то другой изменил файл отбора */
  const other = JSON.parse(FILES.get('disk:/Архив/LM-1043/_contentpulse.json').toString());
  other.cards[0].title = 'Лук 1 (правка коллеги)';
  FILES.set('disk:/Архив/LM-1043/_contentpulse.json', Buffer.from(JSON.stringify(other)));
  await page.evaluate(() => { App.cards[0].category = 'моя правка'; cbMarkDirty(); cbAutosaveNow(); });
  await page.waitForFunction(() => App.cards[0] && App.cards[0].title === 'Лук 1 (правка коллеги)', null, { timeout: 8000 });
  await page.waitForFunction(() => !App.dirty, null, { timeout: 8000 });
  {
    const st = JSON.parse(FILES.get('disk:/Архив/LM-1043/_contentpulse.json').toString());
    check('конфликт: правки склеены по полям — заголовок коллеги и моя категория', st.cards[0].title === 'Лук 1 (правка коллеги)' && st.cards[0].category === 'моя правка', JSON.stringify([st.cards[0].title, st.cards[0].category]));
  }
  await page.waitForTimeout(300);
  check('конфликт: новая часть съёмки не потерялась', await page.evaluate(() => App.photos.some(p => /d\.jpg$/.test(p.disk || ''))));
  const cleanedMerge = await page.evaluate(() => {
    const old = { id: 'old', disk: 'disk:/old.jpg' }, live = { id: 'live', disk: 'disk:/live.jpg' }, added = { id: 'added', disk: 'disk:/added.jpg' };
    const base = { photos: [old, live], cards: [{ id: 'card', title: 'исходная', pids: ['old', 'live'], cpAutoSeen: ['old', 'live'], slots: [{ pid: 'old' }] }],
      containers: [{ id: 'extra', photoIds: ['old'] }], meta: { cp: { likes: { old: { by: 'Кто-то' } } } } };
    const local = cpClone(base), remote = cpClone(base);
    local.photos.push(added);
    local.cards[0].title = 'новое название';
    local.cards[0].pids.push('added');
    local.containers[0].photoIds.push('added');
    local.meta.cp.likes.old = { by: 'Другой пользователь' };
    local.meta.cp.likes.live = { by: 'Коллега' };
    local.meta.cp.brak = { old: 'disk:/archive/old.jpg' };
    remote.photos = [live];
    remote.cards[0].pids = ['live'];
    remote.cards[0].cpAutoSeen = ['live'];
    remote.cards[0].slots[0].pid = null;
    remote.containers[0].photoIds = [];
    remote.meta.cp.likes = {};
    const merged = cpMerge3(base, local, remote);
    const card = merged.cards[0], meta = merged.meta.cp;
    return { photos: merged.photos.map(p => p.id), pids: card.pids, seen: card.cpAutoSeen, slot: card.slots[0].pid,
      title: card.title, extra: merged.containers[0].photoIds, likes: Object.keys(meta.likes), brak: Object.keys(meta.brak) };
  });
  check('замена JSON на Диске: открытая вкладка сохраняет новые правки и не возвращает удалённые ссылки',
    JSON.stringify(cleanedMerge) === JSON.stringify({ photos: ['live', 'added'], pids: ['live', 'added'], seen: ['live'], slot: null,
      title: 'новое название', extra: ['added'], likes: ['live'], brak: [] }), JSON.stringify(cleanedMerge));

  /* журнал */
  await page.evaluate(() => document.getElementById('cpMenuLog').click());
  check('журнал показывает действие', (await page.textContent('#cpLogList')).includes('на ретушь'));

  /* скачивание отбора: подменяем выбор папки на OPFS (настоящая FS API в Chromium) */
  /* у кадра в отборе нет размера (старая съёмка) — размер спросим у Диска, кадр не потеряется */
  await page.evaluate(() => { App.photos.find(p => /\/a\.jpg$/.test(p.disk || '')).size = undefined; document.getElementById('cpMenuDlSel').click(); });
  await page.waitForFunction(() => App.projectMeta.cp.events.some(e => e.action === 'download_selection'), null, { timeout: 10000 });
  await page.waitForTimeout(500);
  const zSel = latestZip('LM-1043');
  check('архив отбора собран прослойкой: папки карточек и порядок', zSel.some(n => /^LM-1043\/01 Лук 1[^/]*\/01_a\.jpg$/.test(n)) && zSel.some(n => /\/02_b\.jpg$/.test(n)), zSel.join(' | '));
  check('архив отбора скачивается обычной загрузкой браузера', DOWNLOADS.some(p => /выгрузки\/[^/]+\/LM-1043\.zip$/.test(p)), DOWNLOADS.join(' | '));
  check('ссылку на папку у Яндекса не просим (папки он не отдаёт)', !log.some(l => /resources\/download disk:\/_ContentPulse\/выгрузки\/[^.]*$/.test(l)));

  /* вся съёмка большая: собирается за несколько вызовов, но архив — ОДИН (Маша, 06.11: «разбил на два куска»);
     один кусок обрывается на середине (Яндекс: «terminated») — страница повторяет его сама */
  ZIPPART_FAIL_ONCE = {};
  const callsBefore = ZIPPART_CALLS.length;
  await page.evaluate(() => { CP.zipTarget = 250; CP.zipPartMin = 100; CP.directMin = 150; document.getElementById('cpMenuDlAll').click(); });
  await page.waitForFunction(() => App.projectMeta.cp.events.some(e => e.action === 'download_shoot'), null, { timeout: 10000 });
  const zParts = [...ZIPS.keys()].filter(k => /LM-1043_ч\d+\.zip$/.test(k));
  const allNames = latestZip('LM-1043');
  check('вся съёмка — один архив, собран за несколько вызовов; кадры крупнее порога видео — тоже в архиве', !zParts.length && ZIPPART_CALLS.length - callsBefore >= 2
    && allNames.length === 4 && allNames.some(n => n === 'LM-1043/part2/c.jpg'), JSON.stringify([ZIPPART_CALLS.slice(callsBefore), allNames, zParts]));
  check('карточка: одна кнопка «Скачать ZIP»', await page.evaluate(() => document.querySelectorAll('#cpDlCard a.cp-dlcard-btn').length === 1 && /Скачать ZIP/.test(document.getElementById('cpDlCard').textContent)));
  check('один архив скачивается', DOWNLOADS.some(p => /выгрузки\/[^/]+\/LM-1043\.zip$/.test(p)), DOWNLOADS.join(' | '));
  check('кусок архива оборвался — повторён, архив всё равно собран целиком', ZIPPART_FAIL_ONCE.done && allNames.length === 4);
  ZIPPART_FAIL_ONCE = null;
  /* Яндекс не отдаёт один файл (HTTP 500) — архив собирается без него, в карточке сказано, какой */
  ZIPPART_BAD = 'disk:/Архив/LM-1043/part2/c.jpg';
  const beforeBad = zipVersions('LM-1043').length;
  await page.evaluate(() => { CP.zipTarget = 250; CP.zipPartMin = 100; document.getElementById('cpMenuDlAll').click(); });
  for (let i = 0; i < 80 && zipVersions('LM-1043').length === beforeBad; i++) await page.waitForTimeout(100);
  const zBad = latestZip('LM-1043');
  await page.waitForFunction(() => /Не попали/.test((document.getElementById('cpDlCard') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
  check('файл, который Яндекс не отдаёт, — архив без него, в карточке «Не попали: c.jpg»', zBad.length === 3 && !zBad.some(n => /c\.jpg$/.test(n))
    && /Не попали[^.]*c\.jpg/.test(await page.textContent('#cpDlCard')), JSON.stringify(zBad) + ' ' + await page.textContent('#cpDlCard'));
  ZIPPART_BAD = null;
  /* выборка больше порога — несколько архивов по папкам целиком (Маша, 08.11: 8,4 ГБ одним архивом
     не скачивается; «по папкам целиком»), внутри у всех частей одна корневая папка */
  const dlBefore = DOWNLOADS.length;
  await page.evaluate(() => { CP.zipTarget = 250; CP.zipPartMin = 100; CP.zipSplitAt = 400; CP.zipPartSize = 360; document.getElementById('cpMenuDlAll').click(); });
  await page.waitForFunction(() => /Часть 2 из/.test((document.getElementById('cpDlCard') || {}).textContent || '') && !/Собираю/.test(document.getElementById('cpDlCard').textContent), null, { timeout: 15000 }).catch(() => {});
  const spl = [...ZIPS.entries()].filter(([k]) => /LM-1043_ч\d+\.zip$/.test(k));
  const splAll = spl.flatMap(([, v]) => v);
  const withA = (spl.find(([, v]) => v.some(n => /\/a\.jpg$/.test(n))) || [, []])[1];
  check('большая выборка: несколько архивов _ч1, _ч2…, папки целиком, одна корневая папка внутри',
    spl.length >= 2 && splAll.length === 4 && splAll.every(n => n.indexOf('LM-1043/') === 0)
    && !withA.some(n => /part2\//.test(n)), JSON.stringify(spl));
  check('карточка: кнопки «Часть 1 из N», каждая часть скачивается', await page.evaluate(() => document.querySelectorAll('#cpDlCard a.cp-dlcard-btn').length >= 2
    && /Часть 1 из/.test(document.getElementById('cpDlCard').textContent)) && DOWNLOADS.length - dlBefore === spl.length, DOWNLOADS.slice(dlBefore).join(' | '));
  await page.evaluate(() => { CP.zipSplitAt = 3.2 * 1024 * 1024 * 1024; CP.zipPartSize = 3 * 1024 * 1024 * 1024; });
  await page.evaluate(() => { CP.zipTarget = 400 * 1024 * 1024; CP.zipPartMin = 6 * 1024 * 1024; });
  await page.evaluate(() => { CP.zipTarget = 400 * 1024 * 1024; CP.zipPartMin = 6 * 1024 * 1024; CP.directMin = 48 * 1024 * 1024; });

  /* повторное открытие той же съёмки: отбор читается с Диска */
  await page.evaluate(() => { cpShowShelf(); });
  await page.waitForSelector('.cp-shoot');
  await page.fill('#cpShelfSearch', '1043');
  await page.dblclick('.cp-shoot');
  await page.waitForFunction(() => !document.getElementById('cpShelf').classList.contains('cp-open') && App.cards.length === 1, null, { timeout: 8000 });
  check('повторное открытие: карточки и статусы на месте', await page.evaluate(() => !CP.readOnly && Object.keys(App.projectMeta.cp.status).length >= 1));

  /* отбор не скачивается (как в Safari) — съёмка всё равно открывается, без сохранения */
  process.env.FAIL_STATE_DL = '1';
  await page.evaluate(() => { cpShowShelf(); });
  await page.waitForSelector('.cp-shoot');
  await page.fill('#cpShelfSearch', '1043');
  await page.dblclick('.cp-shoot');
  await page.waitForFunction(() => !document.getElementById('cpShelf').classList.contains('cp-open'), null, { timeout: 20000 });
  const before = FILES.get('disk:/Архив/LM-1043/_contentpulse.json').toString();
  await page.evaluate(() => { cbMarkDirty(); cbAutosaveNow(); });
  await page.waitForTimeout(500);
  check('отбор не прочитан: кадры открыты, режим без сохранения, файл на Диске не тронут',
    await page.evaluate(() => CP.readOnly && App.photos.length >= 4) && FILES.get('disk:/Архив/LM-1043/_contentpulse.json').toString() === before);
  delete process.env.FAIL_STATE_DL;

  /* ---------- панель витрины ---------- */
  await page.evaluate(() => { cpShowShelf(); });
  await page.waitForSelector('.cp-shoot');
  await page.fill('#cpShelfSearch', '1043');
  await page.click('.cp-shoot');
  await page.waitForSelector('#cpPanel.cp-open [data-cp-fold]', { timeout: 10000 });
  check('клик выбирает съёмку, а не открывает: панель справа с папками',
    await page.evaluate(() => document.getElementById('cpShelf').classList.contains('cp-open') && CP.sel && CP.sel.dirs.length === 1));
  check('у папок и всей съёмки — «+» для тега', (await page.$$('#cpPanel [data-cp-addtag]')).length === 2);
  check('что внутри съёмки видно сразу: «на ретуши»', /на ретуши 2/.test(await page.textContent('#cpPanel .cp-fold-all')));
  await page.click('[data-cp-p="mkdict"]');
  await page.waitForFunction(() => CP.dict && CP.dict.length, null, { timeout: 8000 });
  check('словарь тегов создан в служебной папке', FILES.has('disk:/_ContentPulse/теги.txt'));
  await page.click('[data-cp-addtag="part2"]');
  await page.waitForSelector('#cpTagPop.cp-open [data-cp-poptag="Яна"]', { timeout: 5000 });
  check('«+» у папки открывает словарь тегов', true);
  await page.click('#cpTagPop [data-cp-poptag="Яна"]');
  await page.waitForFunction(() => CP.sel && CP.sel.data && CP.sel.data.meta.cp.folderTags.part2, null, { timeout: 8000 });
  await page.check('[data-cp-fold="part2"]');
  check('галочки работают и на скачивании: «Скачать отмеченные», счёт по отмеченным', /Скачать отмеченные/.test(await page.textContent('[data-cp-p="download"]'))
    && /из отмеченных папок: 1/.test(await page.textContent('#cpPanel .cp-sum')) && await page.evaluate(() => cpFiltered(CP.sel).every(x => x.dir === 'part2')));
  check('тег сразу нескольким: выбор появляется, когда отмечены папки', !!(await page.$('#cpAssignTag')) && /Отмеченным \(1\)/.test(await page.textContent('[data-cp-p="assign"]')));
  const st1 = JSON.parse(FILES.get('disk:/Архив/LM-1043/_contentpulse.json').toString());
  check('тег папки записан в отбор на Диске', (st1.meta.cp.folderTags.part2 || []).includes('Яна'));
  /* фильтров в панели нет: что скачивается, решает папка (Маша, 08.11) — из исходников всё; отбор по тегу/статусу остался внутри */
  check('в панели исходников нет фильтров-чипов и списков; кнопка «Скачать всё из Архив» (с галочками — «отмеченные папки»)', !(await page.$('#cpPanel .cp-fchips')) && !(await page.$('#cpFTag')) && !(await page.$('#cpFStatus'))
    && /Скачать отмеченные папки/.test(await page.textContent('[data-cp-p="download"]')));
  await page.evaluate(() => { CP.sel.tags = { 'Яна': true }; cpRenderPanel(); });
  check('фильтр по тегу папки: только её кадры (наследование)', await page.evaluate(() => cpFiltered(CP.sel).length === 2 && cpFiltered(CP.sel).every(x => x.dir === 'part2')));
  await page.uncheck('[data-cp-fold="part2"]');
  check('без галочек — «Скачать всё из Архив» и число', /Скачать всё из Архив · \d+/.test(await page.textContent('[data-cp-p="download"]')), await page.textContent('[data-cp-p="download"]'));
  await page.evaluate(() => { CP.sel.tags = {}; CP.sel.statuses = { retouch: true }; cpRenderPanel(); });
  check('отбор по статусу «на ретуши» (внутренний)', await page.evaluate(() => cpFiltered(CP.sel).length === 2));
  const beforeFilteredZips = zipVersions('LM-1043').length;
  await page.click('[data-cp-p="download"]');
  await page.waitForFunction(() => CP.sel && CP.sel.data && Object.keys(CP.sel.data.meta.cp.downloads).length === 2, null, { timeout: 10000 });
  const ex1 = latestZip('LM-1043');
  check('выгрузка: LM-1043.zip, папка карточки, исходные имена файлов', ex1.some(n => /^LM-1043\/01 Лук 1[^/]*\/a\.jpg$/.test(n)), [...ZIPS.keys()].join(' | '));
  check('архив выгрузки скачивается обычной загрузкой', DOWNLOADS.some(p => /выгрузки\/[^/]+\/LM-1043\.zip$/.test(p)));
  check('карточка «Архив готов» с кнопкой «Скачать ZIP»', await page.evaluate(() => {
    const b = document.querySelector('#cpDlCard a.cp-dlcard-btn');
    return !!b && getComputedStyle(document.getElementById('cpDlCard')).display !== 'none' && new URL(b.href).searchParams.get('name') === 'LM-1043.zip' && b.target === '_blank';
  }));
  check('после скачивания — отметка «скачано», статус не поменялся', await page.evaluate(() => {
    const m = CP.sel.data.meta.cp; return Object.values(m.downloads).every(d => d.n === 1) && Object.values(m.status).every(s => s.s === 'retouch'); }));
  check('«скачано» временно нигде не показывается: нет фильтра, чипа и значка', !(await page.$('#cpFDl')) && !(await page.$('.cp-state-dl')) && !(await page.$('.cp-badge.cp-dl')));
  await page.click('[data-cp-p="download"]');
  await page.waitForFunction(() => Object.values(CP.sel.data.meta.cp.downloads).every(d => d.n === 2), null, { timeout: 10000 });
  check('повторное скачивание имеет то же имя, отдельную ссылку и счётчик ×2', zipVersions('LM-1043').length === beforeFilteredZips + 2 && new Set(DOWNLOADS.filter(p => p.endsWith('/LM-1043.zip'))).size >= beforeFilteredZips + 2);
  await page.evaluate(() => { CP.sel.statuses = {}; cpRenderPanel(); });
  await page.check('[data-cp-fold="part2"]');
  await page.screenshot({ path: path.join(ROOT, 'tests', 'shot-panel.png') });
  await page.uncheck('[data-cp-fold="part2"]');
  await page.click('[data-cp-p="bench"]');
  await page.waitForSelector('#cpDlCard textarea.cp-report', { timeout: 8000 });
  check('замер скорости Диска: отчёт с чтением, параллелью и загрузкой', await page.evaluate(() => {
    const t = document.querySelector('#cpDlCard textarea.cp-report').value;
    return /По одному/.test(t) && /Параллельно 3/.test(t) && /Загрузка на Диск: 8 МБ/.test(t);
  }));
  await page.evaluate(() => { document.getElementById('cpDlCard').style.display = 'none'; });
  check('превью грузятся пачками через прослойку', PREVIEW_CALLS.batch > 0 && PREVIEW_CALLS.single === 0, JSON.stringify(PREVIEW_CALLS));

  /* ---------- папка ретуши из настроек на Диске ---------- */
  await page.click('#cpGear');
  check('настройки спрятаны за шестерёнкой: архив, ретушь, файлы', await page.evaluate(() =>
    !!document.querySelector('#cpSettings.cp-open #cpArchiveInput') && !!document.querySelector('#cpSettings #cpRetouchInput')
    && document.querySelectorAll('#cpSettings [data-cp-setfile]').length === 3 && !document.querySelector('#cpShelfBar #cpArchiveInput')));
  await page.screenshot({ path: path.join(ROOT, 'tests', 'shot-settings.png') });
  await page.fill('#cpRetouchInput', 'Архив/РЕТУШЬ');
  await page.click('#cpRetouchApply');
  await page.waitForFunction(() => CP.settings && CP.settings.retouch === 'disk:/Архив/РЕТУШЬ', null, { timeout: 8000 });
  const setTxt = (FILES.get('disk:/_ContentPulse/настройки.txt') || '').toString();
  check('настройка ретуши записана в _ContentPulse/настройки.txt', /^ретушь = disk:\/Архив\/РЕТУШЬ$/m.test(setTxt) && /# ретушь —/.test(setTxt), setTxt.slice(-80));
  await page.dblclick('.cp-shoot');
  await page.waitForFunction(() => CP.shoot && !document.getElementById('cpShelf').classList.contains('cp-open') && App.photos.length >= 4, null, { timeout: 10000 });
  await page.evaluate(() => { const p = App.photos.find(x => /part2\/c\.jpg$/.test(x.disk || '')); cpDoAction('retouch', [p.id]); });
  await page.waitForFunction(() => App.projectMeta.cp.events.some(e => e.action === 'to_retouch' && /РЕТУШЬ/.test(e.folder || '')), null, { timeout: 8000 });
  check('ретушь с настройкой: <папка ретуши>/<съёмка>/<исходная папка>/<имя>', FILES.has('disk:/Архив/РЕТУШЬ/LM-1043/part2/c.jpg'));
  await page.evaluate(() => cpShowShelf());
  await page.fill('#cpShelfSearch', '');
  await page.waitForFunction(() => document.querySelectorAll('.cp-shoot').length >= 2 && CP.settings && CP.settings.retouch);
  await page.evaluate(() => cpRenderShoots());
  check('папка ретуши в архиве не показывается как съёмка', await page.evaluate(() =>
    CP.shoots.some(s => s.name === 'РЕТУШЬ') && [...document.querySelectorAll('.cp-shoot')].every(b => b.dataset.name !== 'РЕТУШЬ')));
  await page.fill('#cpShelfSearch', '1043');

  /* ---------- структура съёмок из файла на Диске ---------- */
  await page.click('#cpGear');
  await page.click('#cpSettings [data-cp-setfile="1"]');
  await page.waitForFunction(() => /\[Модельная\]/.test(document.getElementById('cpFilesText').value), null, { timeout: 8000 });
  await page.click('[data-cp-f="save"]');
  await page.waitForFunction(() => CP.rules && CP.rules.length === 3, null, { timeout: 8000 });
  check('структура.txt создана из редактора и прочитана', FILES.has('disk:/_ContentPulse/структура.txt'));
  await page.click('[data-cp-f="close"]');
  await page.fill('#cpShelfSearch', 'МОДЕЛЬ');
  await page.click('.cp-shoot');
  await page.waitForSelector('#cpPanel.cp-open [data-cp-fold]', { timeout: 10000 });
  check('тип съёмки по названию виден на панели', (await page.textContent('#cpPanel .cp-panel-head small')).includes('Модельная'));
  await page.dblclick('.cp-shoot');
  await page.waitForFunction(() => CP.shoot && /МОДЕЛЬ/.test(CP.shoot.name) && App.photos.length === 4 && !document.getElementById('cpShelf').classList.contains('cp-open'), null, { timeout: 10000 });
  /* карточки товара по папкам артикулов собираются сами (2.0.93), пустая папка — пустая карточка */
  await page.waitForFunction(() => App.cards.filter(c => c.cpAuto).length === 3, null, { timeout: 8000 }).catch(() => {});
  check('карточки товара собираются сами при открытии съёмки, кнопки «Собрать карточки» больше нет', await page.evaluate(() =>
    App.cards.filter(c => c.cpAuto).length === 3 && !document.querySelector('#cbCards .cp-collect')
    && !/Собрать карточки/.test(document.getElementById('cbCards').textContent)),
    JSON.stringify(await page.evaluate(() => App.cards.map(c => [c.title, !!c.cpAuto]))));
  await page.evaluate(() => { document.querySelector('#cbCards .cb-card[data-cid="' + App.cards.find(c => c.title === '74595').id + '"]').click(); });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(ROOT, 'tests', 'shot-collect.png') });
  check('на каждую папку артикула — своя карточка товара с её кадрами', await page.evaluate(() => {
    var by = {}; App.cards.filter(c => c.cpAuto).forEach(c => { by[c.title] = cpCardPids(c).map(pid => cbPhotoById(pid).name); });
    return by['74595'] && by['74595'].join() === 'manekin.jpg' && by['74596'] && by['74596'].join() === 'manekin2.jpg' && by['74598'] && by['74598'].length === 0;
  }), JSON.stringify(await page.evaluate(() => App.cards.map(c => [c.title, cpCardPids(c).length]))));
  check('пустая карточка по папке без кадров помечена «нет кадров» (с подсказкой, какая папка)', await page.evaluate(() => {
    var el = document.querySelector('#cbCards .cb-card[data-cid="' + App.cards.find(c => c.title === '74598').id + '"]');
    var chip = el.querySelector('.cp-empty-art');
    var full = document.querySelector('#cbCards .cb-card[data-cid="' + App.cards.find(c => c.title === '74595').id + '"] .cp-empty-art');
    return chip && chip.textContent === 'нет кадров' && /74598/.test(chip.title) && !full;
  }));
  check('у карточки товара нет кнопки «Удалить» (удалять карточки товара: нет)', await page.evaluate(() => {
    var el = document.querySelector('#cbCards .cb-card[data-cid="' + App.cards.find(c => c.title === '74598').id + '"]');
    var del = el.querySelector('[data-act="del"]');
    var n = App.cards.length;
    del.click();
    return del.style.display === 'none' && App.cards.length === n;
  }));
  await page.evaluate(() => {
    var c = App.cards.find(x => x.title === '74596');
    c.pids = [];
    cbMarkDirty(); cbRenderCards();
  });
  await page.evaluate(() => cpSyncPhotos(false));
  check('«Обновить съёмку» — повторная сборка: дублей нет, убранный руками кадр не возвращается', await page.evaluate(() =>
    App.cards.filter(c => c.cpAuto).length === 3 && App.cards.find(x => x.title === '74596').pids.length === 0));
  check('после обновления «по карточке» включено, даже если его отключили в старой версии', await page.isChecked('#cpFollowCard')
    && await page.evaluate(() => localStorage.getItem('cp_follow_card') === '0'));
  const galleryNames = () => page.locator('#cbTrayGrid .cb-thumb').evaluateAll(thumbs =>
    thumbs.map(el => cbPhotoById(el.dataset.pid).name).sort());
  await page.selectOption('#cpFolderFilter', '');
  check('до выбора карточки в галерее видны оба лука', (await galleryNames()).includes('other-look.jpg'));
  const emptyCard = await page.evaluate(() => App.cards.find(c => c.title === '74598').id);
  await page.locator('#cbCards .cb-card[data-cid="' + emptyCard + '"] .cb-num').click();
  await page.waitForFunction(id => CP.activeCard === id && CP.folder === '1' && CP.folderByCard, emptyCard, { timeout: 3000 });
  check('клик по карточке оставляет в галерее только кадры её лука', await page.inputValue('#cpFolderFilter') === '1'
    && (await galleryNames()).join() === 'IMG_0101.jpg,manekin.jpg,manekin2.jpg');
  await page.uncheck('#cpFollowCard');
  check('галочка «по карточке» снята — видны оба лука', await page.inputValue('#cpFolderFilter') === ''
    && (await galleryNames()).includes('other-look.jpg'));
  const otherCard = await page.evaluate(() => App.cards.find(c => c.title === '74595').id);
  await page.locator('#cbCards .cb-card[data-cid="' + otherCard + '"] .cb-num').click();
  await page.waitForFunction(id => CP.activeCard === id, otherCard);
  check('без галочки нажатие на карточку галерею не переключает', await page.inputValue('#cpFolderFilter') === ''
    && (await galleryNames()).includes('other-look.jpg'));
  const reopened = await ctx.newPage();
  await reopened.goto(base, { waitUntil: 'domcontentloaded' });
  check('ручное отключение «по карточке» сохраняется при повторном открытии', !(await reopened.isChecked('#cpFollowCard')));
  await reopened.close();
  await page.check('#cpFollowCard');
  await page.evaluate(() => { CP.folder = ''; CP.folderByCard = false; cbRenderTray(); });
  await page.click('#cbCards .cb-card[data-cid="' + (await page.evaluate(() => App.cards.find(c => c.title === '74595').id)) + '"] [data-cp-card-brak]');
  /* брак (Маша, 09.11): окно — вид брака и комментарий; копия в «брак/<съёмка>» со структурой; строка в брак.csv */
  await page.waitForSelector('#cpBrak.cp-open', { timeout: 5000 }).catch(() => {});
  await page.click('#cpBrak [data-cp-brak-go]');
  check('«В брак»: окно не пускает без вида брака', /Выберите вид брака/.test(await page.textContent('#cpBrakErr')) && await page.evaluate(() => !cpMeta().cardStatus[App.cards.find(x => x.title === '74595').id]));
  await page.check('#cpBrak input[value="style"]');
  await page.fill('#cpBrakNote', 'фон серый');
  await page.click('#cpBrak [data-cp-brak-go]');
  /* Маша, 10.11: сначала копия в брак, потом статус */
  await page.waitForFunction(() => { var c = App.cards.find(x => x.title === '74595'), m = cpMeta(); return m.cardStatus[c.id] && m.cardStatus[c.id].s === 'reshoot'; }, null, { timeout: 8000 }).catch(() => {});
  check('«В брак» на карточке — пересъём для карточки и её кадров', await page.evaluate(() => {
    var c = App.cards.find(x => x.title === '74595'), m = cpMeta();
    return m.cardStatus[c.id].s === 'reshoot' && cpCardPids(c).every(pid => m.status[pid].s === 'reshoot') && !!document.querySelector('#cbCards .cp-badge.cp-reshoot');
  }));
  {
    const BR = 'disk:/_ContentPulse/брак/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/';
    for (let i = 0; i < 60 && !FILES.has(BR + '1/74595_модель/manekin.jpg'); i++) await page.waitForTimeout(100);
    for (let i = 0; i < 40 && !/фон серый/.test((FILES.get('disk:/_ContentPulse/брак.csv') || '').toString()); i++) await page.waitForTimeout(100);
    check('брак: вид и комментарий в отборе, копия кадров в «брак/<съёмка>/<лук>/<артикул>», строка в брак.csv',
      FILES.has(BR + '1/74595_модель/manekin.jpg') && /по стилю;фон серый;.*;в брак/.test((FILES.get('disk:/_ContentPulse/брак.csv') || '').toString())
      && await page.evaluate(() => { var c = App.cards.find(x => x.title === '74595'), m = cpMeta(); return m.cardStatus[c.id].kind === 'style' && m.cardStatus[c.id].note === 'фон серый' && cpCardPids(c).every(pid => !!(m.brak || {})[pid]); }),
      [...FILES.keys()].filter(k => /брак/.test(k)).join(' | '));
  }
  /* Для следующей карточки снимаем брак с общих кадров. Первая карточка остаётся в браке. */
  await page.evaluate(() => {
    const card = App.cards.find(c => c.title === '74595');
    cpDoAction(null, cpCardPids(card), null);
  });
  await page.waitForFunction(() => !cpqCount());
  await page.evaluate(() => {
    var tpl = App.templates[0];
    cbAddCardFromTpl(tpl.id);
    var c = App.cards[App.cards.length - 1];
    var man = App.photos.find(p => /74595_модель/.test(p.disk)), model = App.photos.find(p => /IMG_0101/.test(p.disk));
    if (c.mode === 'auto') c.pids = [model.id, man.id];
    else { c.slots[0].pid = model.id; if (c.slots[1]) c.slots[1].pid = man.id; else c.slots[0].pid = man.id; }
    cbMarkDirty(); cbRenderCards();
  });
  check('обтравка из папки артикула ставит карточке артикул', await page.evaluate(() => {
    var c = App.cards[App.cards.length - 1];
    return c.title === '74595' && c.cpArticle === '74595' && !!document.querySelector('#cbCards .cp-art');
  }));
  await page.evaluate(() => {
    var c = App.cards[App.cards.length - 1];
    var m2 = App.photos.find(p => /74596_модель/.test(p.disk));
    if (c.mode === 'auto') c.pids.push(m2.id); else { var s = c.slots.find(x => !x.pid) || c.slots[c.slots.length - 1]; s.pid = m2.id; }
    cbMarkDirty(); cbRenderCards();
  });
  check('кадры двух артикулов в карточке — предупреждение, а не выбор молча', await page.evaluate(() => {
    var c = App.cards[App.cards.length - 1];
    return /74595/.test(c.cpArticle) && /74596/.test(c.cpArticle) && !!document.querySelector('#cbCards .cp-art-warn');
  }));
  await page.evaluate(() => {
    var c = App.cards[App.cards.length - 1];
    c.title = 'Мой заголовок';
    cbMarkDirty(); cbRenderCards();
  });
  check('пока состав карточки тот же, ручной заголовок остаётся', await page.evaluate(() => App.cards[App.cards.length - 1].title === 'Мой заголовок'));
  await page.evaluate(() => {
    var c = App.cards[App.cards.length - 1];
    var m2 = App.photos.find(p => /74596_модель/.test(p.disk));
    if (c.mode === 'auto') c.pids = c.pids.filter(x => x !== m2.id); else c.slots.forEach(x => { if (x.pid === m2.id) x.pid = null; });
    cbMarkDirty(); cbRenderCards();
  });
  check('состав артикулов поменялся — карточка снова называется по артикулу', await page.evaluate(() => App.cards[App.cards.length - 1].title === '74595'));
  check('в строке съёмки виден тип', (await page.textContent('#cpStatusLine')).includes('Модельная'));
  check('лишний уровень папок не мешает найти артикул по коду', await page.evaluate(() => {
    var t = cpShootType(CP.shoot.name);
    return cpFacets(t, 'часть 1/2/74597_модель/x.jpg').code === '74597' && !cpFacets(t, '2/IMG_1.jpg').code;
  }));
  await page.waitForFunction(() => !App.dirty, null, { timeout: 8000 });
  const stM = JSON.parse(FILES.get('disk:/Архив/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/_contentpulse.json').toString());
  check('у карточки записана папка артикула', stM.cards.some(c => c.cpArticleDir === '1/74595_модель'));
  check('артикул карточки сохранён в отборе', stM.cards.some(c => c.cpArticle === '74595'), JSON.stringify(stM.cards.map(c => [c.title, c.cpArticle])));

  /* ретушь модельки: <папка ретуши>/<съёмка>/<лук>/<артикул>/; кадр из корня лука — в папку артикула своей карточки */
  const RT = 'disk:/Архив/РЕТУШЬ/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/';
  await page.evaluate(() => { var c = App.cards[App.cards.length - 1]; cpDoAction('retouch', cpCardPids(c), c.id); });
  await page.waitForFunction(() => App.projectMeta.cp.events.some(e => e.action === 'to_retouch' && e.card === '74595'), null, { timeout: 8000 });
  check('на ретушь: папка съёмки, лук и артикул созданы сами; кадр лука — в папке артикула карточки',
    FILES.has(RT + '1/74595_модель/IMG_0101.jpg') && FILES.has(RT + '1/74595_модель/manekin.jpg') && !FILES.has(RT + '1/IMG_0101.jpg'),
    [...FILES.keys()].filter(k => k.indexOf(RT) === 0).join(' | '));
  /* не скопировалось — очередь переносов: повторяет сама, после 3 неудач — тревога, закрыть страницу молча нельзя */
  await page.evaluate(() => { CPQ.delays = [150, 150, 150, 150]; CP.waitThereMs = 50; });
  FAIL_COPY = /manekin2/;
  await page.evaluate(() => { var c = App.cards.find(x => x.title === '74596'); c.pids.push(App.photos.find(p => /manekin2/.test(p.disk)).id); cpDoAction('retouch', cpCardPids(c), c.id); });
  await page.waitForFunction(() => /На ретушь: 1/.test((document.getElementById('cpQueue') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
  check('не скопировалось на ретушь — очередь: плашка «Переношу на Диске», статуса у кадра ещё нет (сначала файл, потом статус), «докопировать» не нужно', await page.evaluate(() => {
    var p = App.photos.find(x => /manekin2/.test(x.disk));
    return document.getElementById('cpQueue').classList.contains('cp-on') && !cpMeta().status[p.id] && !document.getElementById('cpRetouchMissing')
      && Object.keys(cpMeta().q || {}).length === 1;
  }), await page.textContent('#cpQueue').catch(() => ''));
  check('пока кадр едет — повторное «На ретушь» второй раз его не ставит в очередь', await page.evaluate(async () => {
    var c = App.cards.find(x => x.title === '74596'); cpDoAction('retouch', cpCardPids(c), c.id);
    await new Promise(r => setTimeout(r, 200));
    return Object.keys(CPQ.ops).length === 1 && /Уже копируется|Уже на ретуши/.test(document.getElementById('cbToast').textContent);
  }), await page.textContent('#cbToast').catch(() => ''));
  await page.waitForFunction(() => document.getElementById('cpQueue').classList.contains('cp-alarm'), null, { timeout: 8000 }).catch(() => {});
  check('3 неудачи подряд — красная плашка «Перенос не проходит», повторы идут', await page.evaluate(() => document.getElementById('cpQueue').classList.contains('cp-alarm')
    && /Перенос не проходит/.test(document.getElementById('cpQueue').textContent) && Object.values(CPQ.ops)[0].op.tries >= 3));
  check('пока переносится — закрыть страницу молча нельзя (beforeunload)', await page.evaluate(() => { var e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; }));
  FAIL_COPY = null;
  await page.waitForFunction(() => !cpqCount() && !document.getElementById('cpQueue').classList.contains('cp-on'), null, { timeout: 8000 }).catch(() => {});
  await page.waitForFunction(() => !App.dirty, null, { timeout: 8000 }).catch(() => {});
  check('Диск ожил — очередь докопировала сама, плашка ушла, в журнале «с N-й попытки»', FILES.has(RT + '1/74596_модель/manekin2.jpg') && await page.evaluate(() => !cpqCount()
    && !Object.keys(cpMeta().q || {}).length && cpMeta().events.some(e => e.action === 'queue_done' && /попытки/.test(e.note || ''))));
  check('файл доехал — кадр и карточка получили статус «на ретуши» (статус после переноса)', await page.evaluate(() => {
    var p = App.photos.find(x => /manekin2/.test(x.disk)), c = App.cards.find(x => x.title === '74596'), m = cpMeta();
    return !!m.status[p.id] && m.status[p.id].s === 'retouch' && m.status[p.id].card === c.id && !!m.cardStatus[c.id] && m.cardStatus[c.id].s === 'retouch'
      && m.events.some(e => e.action === 'to_retouch' && /файлы на месте/.test(e.note || ''));
  }));
  check('всё перенесено и сохранено — страницу можно закрыть', await page.evaluate(() => { var e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented; }));
  /* сверка: копию в папке ретуши удалили — «Сверить папку ретуши» кладёт заново, остальное не трогает */
  FILES.delete(RT + '1/74595_модель/manekin.jpg');
  await page.evaluate(() => document.getElementById('cpMenuRetouchSync').click());
  await page.waitForFunction(() => App.projectMeta.cp.events.some(e => e.action === 'retouch_sync' && /скопировано 1, уже было 2/.test(e.note || '')), null, { timeout: 8000 }).catch(() => {});
  check('«Сверить папку ретуши»: недостающее докопировано, остальное — «уже было»', FILES.has(RT + '1/74595_модель/manekin.jpg'),
    JSON.stringify(await page.evaluate(() => App.projectMeta.cp.events.filter(e => e.action === 'retouch_sync').map(e => e.note))));

  /* галочки в списке карточек: буква ретушёра отмеченным, «Скачать отмеченные» — архив по имени съёмки */
  await page.evaluate(() => { CP.dict = cpParseDict('[Ретушёры: один]\nY\nU'); cbRenderOutline(); });
  const ck = await page.evaluate(() => [App.cards.find(c => c.title === '74595').id, App.cards.find(c => c.title === '74596').id]);
  await page.check('[data-cp-ck="' + ck[0] + '"]');
  await page.check('[data-cp-ck="' + ck[1] + '"]');
  check('список карточек: галочки, «Отмечено: 2», буквы ретушёров', /Отмечено: 2/.test(await page.textContent('#cpObar')) && !!(await page.$('[data-cp-letter="Y"]')));
  await page.click('[data-cp-letter="Y"]');
  await page.screenshot({ path: path.join(ROOT, 'tests', 'shot-outline.png') });
  check('буква Y поставлена обеим отмеченным', await page.evaluate(ids => ids.every(id => (cbCardById(id).tags || []).indexOf('Y') !== -1), ck));
  await page.click('[data-cp-o="download"]');
  for (let i = 0; i < 40 && ![...ZIPS.keys()].some(k => /МОДЕЛЬ_МУЖ_TEST\.zip$/.test(k)); i++) await page.waitForTimeout(100);
  {
    const z = [...ZIPS.entries()].filter(([k]) => /МОДЕЛЬ_МУЖ_TEST\.zip$/.test(k)).flatMap(([, v]) => v);
    check('«Скачать отмеченные»: имя съёмки в корне, буква и исходное имя — у папок артикулов', z.length === 2
      && z.includes('2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/1/Y_74595_модель/manekin.jpg')
      && z.includes('2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/1/Y_74596_модель/manekin2.jpg'), z.join(' | '));
  }
  await page.waitForFunction(() => cpMeta().events.some(e => e.action === 'download_cards'), null, { timeout: 5000 }).catch(() => {});
  check('скачанное отмечено (кто, архив), в журнале', await page.evaluate(() => {
    var p = App.photos.find(x => /manekin2/.test(x.disk));
    return cpMeta().downloads[p.id] && cpMeta().downloads[p.id].last.export === '2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST' && cpMeta().events.some(e => e.action === 'download_cards');
  }));
  /* сдача: Сайт / дата / буква_номер / съёмка / артикулы */
  ['disk:/Сайт', 'disk:/Сайт/06.11.2026', 'disk:/Сайт/06.11.2026/Y_1', 'disk:/Сайт/06.11.2026/Y_1/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST',
    'disk:/Сайт/06.11.2026/Y_1/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/74595', 'disk:/Сайт/06.11.2026/Y_1/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/99999_чужой'].forEach(d => DIRS.add(d));
  FILES.set('disk:/Сайт/06.11.2026/Y_1/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/74595/74595_1.jpg', Buffer.from('F'.repeat(90)));
  FILES.set('disk:/Сайт/06.11.2026/Y_1/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/74595/74595_2.tif', Buffer.from('G'.repeat(90)));
  FILES.set('disk:/Сайт/06.11.2026/Y_1/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/99999_чужой/x.jpg', Buffer.from('H'.repeat(90)));
  await page.evaluate(() => { CP.settings = Object.assign(CP.settings || {}, { site: 'disk:/Сайт' }); });
  await page.click('[data-cp-o="site"]');
  await page.waitForSelector('#cpSiteRep.cp-open', { timeout: 10000 }).catch(() => {});
  {
    const rep = await page.textContent('#cpSiteRep').catch(() => '');
    check('«Проверить сдачу»: 74595 сдана (Y, 2 файла), 74596 — нет, лишняя папка показана',
      await page.evaluate(ids => { var d = cpMeta().delivered; return d[ids[0]] && d[ids[0]].letter === 'Y' && d[ids[0]].files === 2 && !d[ids[1]]; }, ck)
      && /Не сдано \(1\)/.test(rep) && /74596/.test(rep) && /без карточки/.test(rep) && /99999_чужой/.test(rep), rep.slice(0, 400));
    check('на шапке сданной карточки — «Сдано · Y», в списке — «сдано»', await page.evaluate(id =>
      /Сдано · Y/.test(document.querySelector('#cbCards .cb-card[data-cid="' + id + '"] .cb-card-head').textContent)
      && /сдано/.test(document.querySelector('[data-cp-ck="' + id + '"]').parentNode.textContent), ck[0]));
  }
  await page.waitForFunction(() => !CP.mirrorBusy);
  check('сверка после сдачи оставляет обе папки в ретуши',
    (FILES.has(RT + '1/Y_74595_модель/manekin.jpg') || FILES.has(RT + '1/74595_модель/manekin.jpg'))
    && (FILES.has(RT + '1/Y_74596_модель/manekin2.jpg') || FILES.has(RT + '1/74596_модель/manekin2.jpg')) && !TRASHED.some(p => p.indexOf(RT) === 0), JSON.stringify([...FILES.keys()].filter(p => p.indexOf(RT) === 0)));
  check('сданное в ретушь не докопируется', await page.evaluate(() => { var done = cpDonePids(); var c = App.cards.find(x => x.title === '74595'); return cpCardPids(c).every(pid => done[pid]); }));
  await page.screenshot({ path: path.join(ROOT, 'tests', 'shot-site.png') });
  await page.click('[data-cp-sr="close"]');
  /* приём ретуши: «Сдать» — папка архива и отдельная картинка, на приёмку; «Ретушь готова»; согласовать — в «Сайт»; на доработку */
  {
    const acc = await page.evaluate(() => {
      cpAcceptOpen(CP.shoot.path, CP.shoot.name);
      var f = (n) => new File(['RETOUCHED-' + n], n, { type: 'image/tiff' });
      cpAcceptAdd([
        { file: f('01_manekin2.tif'), rel: '2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST_Y_1/74596/01_manekin2.tif' },
        { file: f('.DS_Store'), rel: '2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST_Y_1/.DS_Store/x' },
        { file: f('IMG_0101.tif'), rel: '2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST_Y_1/лишнее/IMG_0101.tif' },
        { file: f('чужой.jpg'), rel: '2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST_Y_1/лишнее/чужой.jpg' }
      ]);
      return new Promise(r => setTimeout(() => r({ plan: CP.accept.plan && { letter: CP.accept.letter, n: CP.accept.n, cards: Object.keys(CP.accept.plan.groups).length, un: CP.accept.plan.unmatched }, today: cpToday(),
        text: document.getElementById('cpAccPlan').textContent }), 300));
    });
    check('«Сдать»: буква и номер из имени архива, карточки по папке и по имени кадра, чужое — списком', acc.plan && acc.plan.letter === 'Y' && acc.plan.n === '1' && acc.plan.cards === 2 && acc.plan.un.length === 1 && /Не нашлась карточка \(1\)/.test(acc.text), JSON.stringify(acc));
    await page.click('[data-cp-acc="go"]');
    await page.waitForFunction(() => Object.keys(cpMeta().rv || {}).length === 2, null, { timeout: 10000 }).catch(() => {});
    const SH = 'disk:/Архив/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST';
    const acceptPath = SH + '/_приёмка/' + acc.today + '_Y_1/74596/01_manekin2.tif';
    check('загружено на приёмку: <съёмка>/_приёмка/<дата>_Y_1/<карточка>/, версии «на проверке»', FILES.has(acceptPath)
      && await page.evaluate(() => Object.values(cpMeta().rv).every(l => l.length === 1 && l[0].status === 'review' && l[0].letter === 'Y')), [...FILES.keys()].filter(k => /_приёмка/.test(k)).join(' | '));
    await page.click('[data-cp-acc="close"]');
    const ids = await page.evaluate(() => Object.keys(cpMeta().rv));
    check('на карточке с ретушью — версия, картинки и «Согласовать ретушь»; без ретуши — кнопки нет', await page.evaluate(x =>
      x.every(id => document.querySelector('[data-cp-rv="' + id + '"] [data-cp-rva="approve"]')) && document.querySelectorAll('[data-cp-rva="approve"]').length === x.length, ids));
    await page.click('#cpViewBar summary');
    await page.check('#cpRvOnly');
    check('«Ретушь готова»: видны только карточки с загруженной ретушью', await page.evaluate(x =>
      [...document.querySelectorAll('#cbCards .cb-card')].every(el => (getComputedStyle(el).display !== 'none') === x.includes(el.getAttribute('data-cid'))), ids));
    const c96 = await page.evaluate(() => App.cards.find(c => c.title === '74596').id);
    await page.click('[data-cp-rv="' + c96 + '"] [data-cp-rva="approve"]');
    await page.waitForFunction(id => cpMeta().rv[id][0].status === 'approved', c96, { timeout: 8000 }).catch(() => {});
    check('согласовано: файлы в «Сайт / дата / Y_1 / съёмка / карточка», карточка загружена', FILES.has('disk:/Сайт/' + acc.today + '/Y_1/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/74596/01_manekin2.tif')
      && await page.evaluate(id => !!cpMeta().delivered[id] && cpMeta().rv[id][0].status === 'approved', c96), [...FILES.keys()].filter(k => /Сайт\/2026/.test(k)).join(' | '));
    await page.waitForFunction(() => !CP.mirrorBusy);
    check('после сдачи папка съёмки остаётся в ретуши', DIRS.has(RT.slice(0, -1)) && [...FILES.keys()].some(k => k.indexOf(RT) === 0)
      && !TRASHED.some(p => p === RT.slice(0, -1) || p.indexOf(RT) === 0));
    const other = ids.find(i => i !== c96);
    page.once('dialog', d => d.accept('свет пересвечен'));
    await page.click('[data-cp-rv="' + other + '"] [data-cp-rva="rework"]');
    await page.waitForTimeout(200);
    check('на доработку: заметка, кнопок согласования нет, ждёт новой версии', await page.evaluate(id => cpMeta().rv[id][0].status === 'rework' && cpMeta().rv[id][0].note === 'свет пересвечен'
      && !document.querySelector('[data-cp-rv="' + id + '"] [data-cp-rva]') && /доработке/.test(document.querySelector('[data-cp-rv="' + id + '"]').textContent), other));
    await page.screenshot({ path: path.join(ROOT, 'tests', 'shot-accept.png') });
    await page.uncheck('#cpRvOnly');
  }

  /* на согласование — копия в 02 (Маша, 08.11: «отправила на согласование — в папке „Отбор“ ничего не появилось»);
     сняли статус — копия в Корзину; на ретушь — из 02 в Корзину, в 03 — копия из исходников */
  {
    const AP = 'disk:/Этапы/02_ОТБОР', SN = '2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST';
    ['disk:/Этапы', AP].forEach(d => DIRS.add(d));
    const NEWF = 'disk:/Архив/' + SN + '/1/IMG_0105.jpg';
    FILES.set(NEWF, Buffer.from('W'.repeat(110)));
    await page.evaluate(() => cpSyncPhotos(false));
    await page.waitForFunction(() => App.photos.some(p => p.name === 'IMG_0105.jpg'), null, { timeout: 8000 }).catch(() => {});
    const ph = await page.evaluate(ap => {
      CP.settings.approve = ap;
      const inCard = {}; App.cards.forEach(c => cpCardPids(c).forEach(pid => { inCard[pid] = true; }));
      const p = App.photos.find(x => x.disk && !x.missing && /\.jpg$/i.test(x.name) && !cpMeta().status[x.id] && !inCard[x.id]);
      return p ? { id: p.id, rel: p.disk.slice(CP.shoot.path.length + 1) } : null;
    }, AP);
    check('есть кадр без статуса и карточки для проверки согласования', !!ph, '');
    const ap2 = AP + '/' + SN + '/' + ph.rel;
    await page.evaluate(id => cpDoAction('approval', [id], null), ph.id);
    for (let i = 0; i < 60 && !FILES.has(ap2); i++) await page.waitForTimeout(100);
    await page.waitForFunction(id => (cpMeta().ap2 || {})[id], ph.id, { timeout: 5000 }).catch(() => {});
    check('«на согласование» — копия в 02_ОТБОР/<съёмка>/<как в исходниках>, путь запомнен', FILES.has(ap2) && await page.evaluate(id => !!cpMeta().ap2[id], ph.id), ap2);
    await page.evaluate(id => cpDoAction('', [id], null), ph.id);
    for (let i = 0; i < 60 && FILES.has(ap2); i++) await page.waitForTimeout(100);
    check('сняли статус — копия из 02 в Корзине', !FILES.has(ap2) && TRASHED.includes(ap2), JSON.stringify(TRASHED.slice(-3)));
    /* Маша, 10.11: статус — только после того, как файл оказался на месте. Копия в 02 не проходит —
       статуса «на согласовании» нет; Диск ожил — очередь докопировала, статус появился. */
    await page.evaluate(() => { CPQ.delays = [150, 150, 150, 150]; });
    FAIL_COPY = /02_ОТБОР|ОТБОР\//;
    await page.evaluate(id => cpDoAction('approval', [id], null), ph.id);
    await page.waitForFunction(() => cpqCount() === 1, null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(250);
    check('копия на согласование не прошла — статуса нет, перенос в очереди', !FILES.has(ap2) && await page.evaluate(id => !cpMeta().status[id] && !(cpMeta().ap2 || {})[id] && cpqCount() === 1, ph.id),
      JSON.stringify(await page.evaluate(id => [cpMeta().status[id] || null, cpqCount()], ph.id)));
    FAIL_COPY = null;
    for (let i = 0; i < 60 && !FILES.has(ap2); i++) await page.waitForTimeout(100);
    await page.waitForFunction(id => (cpMeta().ap2 || {})[id] && cpMeta().status[id] && cpMeta().status[id].s === 'approval' && !cpqCount(), ph.id, { timeout: 8000 }).catch(() => {});
    check('копия доехала в 02 — статус «на согласовании» появился, путь копии запомнен', FILES.has(ap2) && await page.evaluate(id => cpMeta().status[id] && cpMeta().status[id].s === 'approval' && !!cpMeta().ap2[id] && !cpqCount(), ph.id));
    await page.evaluate(id => cpDoAction('retouch', [id], null), ph.id);
    const rt3 = 'disk:/Архив/РЕТУШЬ/' + SN + '/' + ph.rel;
    for (let i = 0; i < 60 && !FILES.has(rt3); i++) await page.waitForTimeout(100);
    check('переход на ретушь создаёт копию в 03 и оставляет файл в 02', FILES.has(ap2) && FILES.has(rt3), JSON.stringify([FILES.has(ap2), FILES.has(rt3)]));
    /* брак: копия в «брак» не проходит — кадр остаётся со своим статусом; доехала — «брак», копия из 03 в Корзину */
    {
      await page.waitForFunction(id => cpMeta().status[id] && cpMeta().status[id].s === 'retouch', ph.id, { timeout: 5000 }).catch(() => {});
      FAIL_COPY = /\/брак\//;
      await page.evaluate(id => { CP.brakAuto = { kind: 'photo', note: 'тест очереди брака' }; cpDoAction('reshoot', [id], null); CP.brakAuto = null; }, ph.id);
      await page.waitForFunction(() => cpqCount() === 1, null, { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(250);
      const mid = await page.evaluate(id => [cpMeta().status[id] ? cpMeta().status[id].s : '', cpqCount(), !!(cpMeta().brak || {})[id]], ph.id);
      check('копия в брак не прошла — статус прежний, брака нет, перенос в очереди', mid[0] === 'retouch' && mid[1] === 1 && !mid[2], JSON.stringify(mid));
      FAIL_COPY = null;
      await page.waitForFunction(id => cpMeta().status[id] && cpMeta().status[id].s === 'reshoot' && !cpqCount(), ph.id, { timeout: 8000 }).catch(() => {});
      const fin = await page.evaluate(id => { var st = cpMeta().status[id] || {}; return [st.s, st.kind, st.note, (cpMeta().brak || {})[id] || '']; }, ph.id);
      check('копия в браке — кадр получил «брак» с видом и комментарием, путь копии запомнен', fin[0] === 'reshoot' && fin[1] === 'photo' && fin[2] === 'тест очереди брака' && FILES.has(fin[3]) && FILES.has(rt3), JSON.stringify(fin));
      await page.evaluate(id => { if (cpMeta().brak) delete cpMeta().brak[id]; }, ph.id);
      FILES.delete(fin[3]);
    }
    await page.evaluate(id => { delete CP.settings.approve; cpSetStatus([id], null, null); cbMarkDirty(); }, ph.id);
    FILES.delete(rt3); FILES.delete(NEWF);
    await page.evaluate(() => cpSyncPhotos(false));
  }

  /* 04_ОТРЕТУШИРОВАНО (Маша, 06.11): сдача в папку этапа как в исходниках, «На сайт» — перенос в 05/<дата>/<съёмка>/<артикул>,
     «На доработку» — «_доработка» в 04, новая версия — рядом, старая папка в Корзину; выработка — таблица в служебной папке */
  {
    const RV = 'disk:/Этапы/04_ОТРЕТУШИРОВАНО', ST = 'disk:/Этапы/05_САЙТ', SN = '2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST';
    ['disk:/Этапы', RV, ST].forEach(d => DIRS.add(d));
    const prev = await page.evaluate(([rv, st]) => { const p = { site: CP.settings.site, retouched: CP.settings.retouched };
      Object.assign(CP.settings, { retouched: rv, site: st }); localStorage.setItem('cp_rt_letter', 'U'); return p; }, [RV, ST]);
    const [today, sday] = await page.evaluate(() => [cpToday(), cpIsoDots(cpToday())]);
    const needLog = [];
    const up = async (list) => {
      await page.evaluate(l => {
        cpAcceptOpen(CP.shoot.path, CP.shoot.name);
        cpAcceptAdd(l.map(x => ({ file: new File(['RT-' + x[1]], x[1], { type: 'image/tiff' }), rel: x[0] + '/' + x[1] })));
      }, list);
      await page.waitForFunction(() => document.querySelector('[data-cp-acc="go"]'), null, { timeout: 5000 });
      /* 2.0.97: буква с прошлого раза не подставляется — без неё «Загрузить» просит выбрать имя */
      if (await page.evaluate(() => !CP.accept.letter)) {
        await page.click('[data-cp-acc="go"]');
        needLog.push(await page.evaluate(() => [!!CP.accept.needLetter, /Выберите своё имя/.test(document.getElementById('cbToast').textContent),
          /cp-acc-warn/.test((document.getElementById('cpAccWho') || {}).className || ''), !document.getElementById('cpAccProg'), !document.querySelector('[data-cp-acc-l].cp-on')]));
        if (await page.$('[data-cp-acc-l="U"]')) await page.click('[data-cp-acc-l="U"]'); else await page.fill('#cpAccLetter', 'U');
      }
      const txt = await page.textContent('#cpAccPlan');
      /* что видно по ходу загрузки — прогресс в окне сдачи */
      await page.evaluate(() => { window.__prog = []; new MutationObserver(() => { const e = document.getElementById('cpAccProg'); if (e && e.textContent) window.__prog.push(e.textContent); })
        .observe(document.getElementById('cpAccPlan'), { childList: true, subtree: true, characterData: true }); });
      await page.click('[data-cp-acc="go"]');
      await page.waitForFunction(() => /Загружено в/.test((document.getElementById('cpAccPlan') || {}).textContent || ''), null, { timeout: 10000 }).catch(() => {});
      await page.click('[data-cp-acc="close"]');
      return txt;
    };
    const isInReview = k => k.startsWith(RV + '/') && k.split('/').includes(SN) && !k.split('/').some(part => part.startsWith('_cp_'));
    UPLOAD_FAIL = { re: /manekin\.tif$/, n: 2 };
    await page.evaluate(() => { CP.upRetryMs = 20; });
    const t1 = await up([['готово/74595', 'manekin.tif'], ['готово/74596', 'manekin2.tif']]);
    const upToast = await page.evaluate(() => { CP.upRetryMs = 1500; return document.getElementById('cbToast').textContent; });
    check('сдача ретуши: Диск дважды не принял файл — программа догрузила его сама, без «не загрузилось»',
      UPLOAD_FAIL.n === 0 && /Загружено в/.test(upToast) && !/не загрузилось/.test(upToast) && [...FILES.keys()].filter(k => isInReview(k) && k.endsWith('/manekin.tif')).length === 1, upToast);
    UPLOAD_FAIL = null;
    const inRv = n => [...FILES.keys()].filter(k => isInReview(k) && k.endsWith('/' + n));
    check('сдача: буква ретушёра с прошлого раза не подставляется; «Загрузить» без неё не грузит и просит выбрать имя',
      needLog.length >= 1 && needLog[0].every(Boolean), JSON.stringify(needLog));
    check('сдача в 04: кнопка «Загрузить в 04_ОТРЕТУШИРОВАНО», буква выбрана нажатием (U), файлы — 04/<дата>/<буква>/<номер>/<съёмка>/<лук>/<папка артикула>/',
      /Загрузить в 04_ОТРЕТУШИРОВАНО/.test(t1) && inRv('manekin.tif').length === 1 && inRv('manekin2.tif').length === 1 && /\/1\/U_74595_модель\/manekin\.tif$/.test(inRv('manekin.tif')[0]),
      JSON.stringify([t1, inRv('manekin.tif'), inRv('manekin2.tif')]));
    /* карточки, которым досталась эта сдача (у артикула бывает две карточки — смотрим по версиям) */
    const reviewShootRoot = inRv('manekin.tif')[0].split('/').slice(0, inRv('manekin.tif')[0].split('/').indexOf(SN) + 1).join('/');
    check('сдача формирует папки даты, ретушёра и номера дропа автоматически', reviewShootRoot === RV + '/' + sday + '/U/1/' + SN, reviewShootRoot);
    const prog = await page.evaluate(() => window.__prog);
    check('по ходу загрузки видно прогресс в окне сдачи (файлы, МБ, %), заставка «Загружаю» — поверх окна', prog.some(t => /Загружаю в 04_ОТРЕТУШИРОВАНО: файлов \d+ из 2 .* МБ \(\d+%\)/.test(t)) && prog.some(t => /\(100%\)/.test(t))
      && await page.evaluate(() => +getComputedStyle(document.getElementById('cbBusy')).zIndex > +getComputedStyle(document.getElementById('cpAccept')).zIndex), JSON.stringify(prog.slice(-3)));
    check('после сдачи съёмка сразу в фильтре 04 (не ждём, пока Диск покажет новую папку)', await page.evaluate(n => !!(CP.stagePresence.review || {})[n.toLowerCase()], SN));
    const ids = await page.evaluate(() => { const rv = cpMeta().rv, f = n => Object.keys(rv).find(id => { const l = rv[id].slice(-1)[0]; return l && l.letter === 'U' && l.files.some(x => x.name === n); });
      return { a: f('manekin.tif'), b: f('manekin2.tif') }; });
    check('на карточке — «На сайт» и «На доработку»', await page.evaluate(i => /На сайт/.test(document.querySelector('[data-cp-rv="' + i + '"] [data-cp-rva="approve"]').textContent), ids.b));
    /* панель съёмки в 04 (Маша, 09.11): «сдано — с ретушью» (что в 04), «не сдано — без ретуши» (кадры из 03 у карточек
       без версии), всё; «без брака / только брак» */
    {
      const RT0 = 'disk:/Этапы/03_ТЕСТ/' + SN, STF = 'disk:/Архив/' + SN + '/_contentpulse.json';
      ['disk:/Этапы/03_ТЕСТ', RT0, RT0 + '/1', RT0 + '/1/74595_модель', RT0 + '/1/99999'].forEach(d => DIRS.add(d));
      FILES.set(RT0 + '/1/74595_модель/manekin.jpg', Buffer.from('M'.repeat(33)));
      FILES.set(RT0 + '/1/99999/zzz.jpg', Buffer.from('Z'.repeat(34)));
      for (let i = 0; i < 60; i++) { try { const st = JSON.parse(FILES.get(STF).toString()); if (st.meta.cp.rv && st.meta.cp.rv[ids.a]) break; } catch (e) { } await page.waitForTimeout(100); }
      for (const k of [...FRESH.keys()]) if (k.indexOf(RV) === 0) FRESH.delete(k);   /* свежие файлы Диск показывает не сразу — здесь не ждём */
      await page.evaluate(([rv, rt, sn]) => { const low = sn.toLowerCase(); CP.stagePaths = CP.stagePaths || {};
        (CP.stagePaths.review = CP.stagePaths.review || {})[low] = [rv]; (CP.stagePaths.retouch = CP.stagePaths.retouch || {})[low] = [rt];
        CP.stageFilter = 'review'; cpSelectShoot(CP.shoot.path, CP.shoot.name, ''); }, [reviewShootRoot, RT0, SN]);
      await page.waitForFunction(() => CP.sel && !CP.sel.loading && !!document.querySelector('#cpPanel [data-cp-stdl]'));
      const pt = await page.textContent('#cpPanel');
      check('панель «Отретушировано» показывает только папки 04', /Здесь файлов: 2/.test(pt) && !/99999|Не сдано — без ретуши/.test(pt), pt);
      const zb = new Set(ZIPS.keys());
      await page.evaluate(() => document.querySelector('#cpPanel [data-cp-stdl]').click());
      for (let i = 0; i < 80 && ![...ZIPS.keys()].some(k => !zb.has(k)); i++) await page.waitForTimeout(100);
      const zt = [...ZIPS.entries()].filter(([k]) => !zb.has(k)).flatMap(([, v]) => v);
      check('скачивание из «Отретушировано» берёт файлы только из 04', zt.length === 2 && zt.every(p => /\.tif$/.test(p)) && !zt.some(p => /99999/.test(p)), JSON.stringify(zt));
      [RT0 + '/1/74595_модель/manekin.jpg', RT0 + '/1/99999/zzz.jpg'].forEach(f => FILES.delete(f));
      [RT0 + '/1/74595_модель', RT0 + '/1/99999', RT0 + '/1', RT0, 'disk:/Этапы/03_ТЕСТ'].forEach(d => DIRS.delete(d));
      await page.evaluate(sn => { delete CP.stagePaths.retouch[sn.toLowerCase()]; CP.stageFilter = ''; CP.sel = null; cpRenderPanel(); }, SN);
    }
    const vis = () => page.evaluate(() => [...document.querySelectorAll('#cbCards .cb-card')].filter(el => el.style.display !== 'none').map(el => el.getAttribute('data-cid')));
    await page.evaluate(() => { CP.stageFilter = 'review'; CP.openedHooks.forEach(f => { try { f(CP.shoot.path); } catch (e) { } }); });
    const v1 = await vis();
    check('открытие из 04 не включает фильтр карточек', v1.length > 2 && v1.includes(ids.a) && v1.includes(ids.b), JSON.stringify(v1));
    await page.click('#cpViewBar summary');
    await page.check('[data-cp-src]');
    check('ручной режим «Только загруженная ретушь» скрывает исходные кадры', await page.evaluate(i => {
      const el = document.querySelector('.cb-card[data-cid="' + i + '"]');
      return el.classList.contains('cp-src-hidden') && !!el.querySelector('.cp-rv-t');
    }, ids.a));
    await page.uncheck('[data-cp-src]');
    check('после выключения ручного фильтра исходные кадры снова видны', await page.evaluate(i => {
      const pg = document.querySelector('.cb-card[data-cid="' + i + '"] > .cb-page'); return !!pg && getComputedStyle(pg).display !== 'none';
    }, ids.a));
    /* копия в ретуши остаётся в папке после отправки на сайт */
    const RT3 = 'disk:/Архив/РЕТУШЬ/' + SN;
    [RT3, RT3 + '/1', RT3 + '/1/74596_модель'].forEach(d => DIRS.add(d));
    FILES.set(RT3 + '/1/74596_модель/manekin2.jpg', Buffer.from('Q'.repeat(140)));
    await page.click('[data-cp-rv="' + ids.b + '"] [data-cp-rva="approve"]');
    /* 2.0.116: сайт / ДД.ММ.ГГ / буква того, кто сдал / съёмка / лук / артикул — структура исходников */
    const lB = await page.evaluate(i => cpMeta().rv[i].slice(-1)[0].letter, ids.b);
    const nB = await page.evaluate(i => cpMeta().rv[i].slice(-1)[0].n, ids.b);
    /* 2.0.118: сайт / день дропа / буква / номер дропа / съёмка / лук / буква_артикул */
    const siteB = ST + '/' + sday + '/' + lB + '/' + nB + '/' + SN + '/1/' + lB + '_74596_модель/manekin2.tif';
    for (let i = 0; i < 60 && !FILES.has(siteB); i++) await page.waitForTimeout(100);
    await page.waitForFunction(i => cpMeta().rv[i].slice(-1)[0].status === 'approved', ids.b, { timeout: 5000 }).catch(() => {});
    check('«На сайт»: копия появляется в 05, файлы в 04 остаются', !!lB && /^\d+$/.test(nB || '') && FILES.has(siteB) && inRv('manekin2.tif').length === 1
      && await page.evaluate(i => cpMeta().rv[i].slice(-1)[0].status === 'approved' && !!cpMeta().delivered[i], ids.b), JSON.stringify([...FILES.keys()].filter(k => /Этапы/.test(k))));
    check('«На сайт» оставляет копию артикула в «Ретуши»', FILES.has(RT3 + '/1/74596_модель/manekin2.jpg') && !TRASHED.some(p => p.indexOf(RT3) === 0));
    const v2 = await vis();
    check('отправленная на сайт карточка остаётся видна при выключенных фильтрах', v2.includes(ids.b) && v2.length === v1.length, JSON.stringify(v2));
    await page.check('#cpRvOnly');
    check('ручной фильтр «Ретушь на проверке» исключает карточку, ушедшую на сайт', !(await vis()).includes(ids.b));
    /* 2.0.120 (ретушёр, 18.11): «если кликать по карточкам „сдано“, то ничего не происходит», «тут не расширяется поле» */
    {
      const row = () => page.evaluate(i => {
        const b = document.querySelector('#cbOutline .cb-outline-item[data-target="' + i + '"]'), r = b && b.closest('.cp-oi');
        return r ? { off: r.classList.contains('cp-oi-off'), title: b.title, hint: (document.querySelector('#cbOutline .cp-oi-hint') || {}).textContent || '' } : null; }, ids.b);
      const r0 = await row();
      check('2.0.120: в навигации ушедшая на сайт карточка приглушена, в подсказке — «клик — показать»', r0 && r0.off && /сдано/.test(r0.title) && /клик — показать/.test(r0.hint), JSON.stringify(r0));
      await page.evaluate(i => { const b = '#cbOutline .cb-outline-item[data-target="' + i + '"]'; (document.querySelector(b + ' .cp-oi-ok') || document.querySelector(b)).click(); }, ids.b);
      const shown = await page.evaluate(i => {
        const el = document.querySelector('.cb-card[data-cid="' + i + '"]'), n = el && el.querySelector('.cp-reveal-note');
        return { vis: !!el && el.style.display !== 'none' && el.offsetParent !== null, note: n ? n.textContent : '' }; }, ids.b);
      const r1 = await row();
      if (process.env.CP_SHOTS) await page.screenshot({ path: process.env.CP_SHOTS + '/reveal.png' });
      check('2.0.120: клик по «сдано» в навигации — карточка показана на своём месте с пометкой, почему её обычно здесь нет, и кнопкой «Скрыть»; в навигации больше не приглушена',
        shown.vis && /Обычно здесь не видна/.test(shown.note) && /сдано/.test(shown.note) && /Скрыть/.test(shown.note) && r1 && !r1.off, JSON.stringify([shown, r1]));
      await page.evaluate(i => document.querySelector('.cb-card[data-cid="' + i + '"] [data-cp-unreveal]').click(), ids.b);
      const v3 = await vis(), r2 = await row();
      check('2.0.120: «Скрыть» — карточка снова не видна, в навигации снова приглушена', v3.length === 1 && v3[0] === ids.a && r2 && r2.off, JSON.stringify([v3, r2]));
      const w0 = await page.evaluate(() => document.getElementById('cbOutline').getBoundingClientRect().width);
      const rz = await page.evaluate(() => { const r = document.getElementById('cbOutlineResizer').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(200, r.height / 2) }; });
      await page.mouse.move(rz.x, rz.y); await page.mouse.down(); await page.mouse.move(rz.x - 150, rz.y, { steps: 6 }); await page.mouse.up();
      const w1 = await page.evaluate(() => ({ w: document.getElementById('cbOutline').getBoundingClientRect().width, saved: localStorage.getItem('cardboard_outline_width') }));
      check('2.0.120: навигацию справа можно растянуть — потянули ручку влево на 150 px, панель стала шире, ширина запомнилась',
        Math.abs(w1.w - (w0 + 150)) <= 3 && Math.abs(+w1.saved - w1.w) <= 1, JSON.stringify([w0, w1]));
      await page.dblclick('#cbOutlineResizer');
      const w2 = await page.evaluate(() => ({ w: document.getElementById('cbOutline').getBoundingClientRect().width, saved: localStorage.getItem('cardboard_outline_width') }));
      check('2.0.120: двойной клик по ручке — обычная ширина', Math.abs(w2.w - w0) <= 1 && w2.saved === null, JSON.stringify([w0, w2]));
    }
    page.once('dialog', d => d.accept('тени'));
    await page.click('[data-cp-rv="' + ids.a + '"] [data-cp-rva="rework"]');
    for (let i = 0; i < 60 && !inRv('manekin.tif').some(k => /_доработка\//.test(k)); i++) await page.waitForTimeout(100);
    await page.waitForFunction(i => cpMeta().rv[i].slice(-1)[0].status === 'rework', ids.a, { timeout: 5000 }).catch(() => {});
    check('«На доработку»: папка в 04 с припиской «_доработка», заметка на карточке', inRv('manekin.tif').some(k => /_доработка\/manekin\.tif$/.test(k))
      && await page.evaluate(i => { const l = cpMeta().rv[i].slice(-1)[0]; return l.status === 'rework' && l.note === 'тени' && /_доработка$/.test(l.dir); }, ids.a), JSON.stringify(inRv('manekin.tif')));
    /* новая версия прямо в карточку (Маша, 09.11): на доработке — кнопка «Загрузить новую версию»,
       тот же файл заменяется, папка «_доработка» снова называется как артикул */
    check('на доработке в карточке — кнопка «Загрузить новую версию»', /Загрузить новую версию/.test(await page.textContent('[data-cp-rvup="' + ids.a + '"]')));
    const dirA = await page.evaluate(i => cpMeta().rv[i].slice(-1)[0].dir.replace(/_доработка$/, ''), ids.a);
    await page.setInputFiles('[data-cp-rvfile="' + ids.a + '"]', { name: 'manekin.tif', mimeType: 'image/tiff', buffer: Buffer.from('RT2-manekin.tif') });
    await page.waitForFunction(i => { const l = cpMeta().rv[i].slice(-1)[0]; return l.status === 'review' && !/_доработка$/.test(l.dir); }, ids.a, { timeout: 8000 }).catch(() => {});
    check('новая версия в карточку: файл заменён, папка снова без «_доработка», версия на проверке', String(FILES.get(dirA + '/manekin.tif') || '') === 'RT2-manekin.tif'
      && !inRv('manekin.tif').some(k => /_доработка\//.test(k)) && await page.evaluate(i => { const l = cpMeta().rv[i]; const v = l[l.length - 1];
        return v.status === 'review' && v.kind === 'новая версия после доработки' && v.files.length === 1 && l[l.length - 2].status === 'rework'; }, ids.a),
      JSON.stringify([inRv('manekin.tif'), await page.evaluate(i => cpMeta().rv[i], ids.a)]));
    /* не хватает кадра: в карточке есть кадр, которого нет среди загруженных — тревога; догрузили перетаскиванием — тревоги нет */
    const pid2 = await page.evaluate(i => { const p = App.photos.find(x => x.name === 'manekin2.jpg'); const c = cbCardById(i);
      if (c.mode === 'auto') c.pids.push(p.id); else c.slots.push({ pid: p.id });
      if (!cpMeta().status[p.id]) cpMeta().status[p.id] = { s: 'retouch' };
      cbRenderCards(); cbRenderOutline(); return p.id; }, ids.a);
    const missA = await page.evaluate(i => cpRvMissingOf(i, cpMeta().rv[i].slice(-1)[0]), ids.a);
    check('в карточке не хватает кадра — красная строка «Не хватает кадр…: …manekin2.jpg» и метка в списке', /Не хватает кадр[^:]*:[^—]*manekin2\.jpg/.test(await page.textContent('[data-cp-rv="' + ids.a + '"]'))
      && new RegExp('не хватает ' + missA.count).test(await page.textContent('#cbOutline')), await page.textContent('[data-cp-rv="' + ids.a + '"]'));
    await page.evaluate(([i, names]) => {
      const dt = new DataTransfer(); names.forEach(n => dt.items.add(new File(['RT-' + n], n.replace(/\.jpg$/i, '.tif'), { type: 'image/tiff' })));
      const el = document.querySelector('.cb-card[data-cid="' + i + '"] .cp-rv-thumbs');
      el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
      window.__ov = document.querySelector('.cb-card[data-cid="' + i + '"]').classList.contains('cp-rv-over');
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, [ids.a, missA.names]);
    const nA = 1 + missA.names.length;
    await page.waitForFunction(([i, n]) => cpMeta().rv[i].slice(-1)[0].files.length === n, [ids.a, nA], { timeout: 8000 }).catch(() => {});
    check('перетащили недостающие кадры на карточку — добавлены в версию (не в галерею), тревоги нет', await page.evaluate(([i, n]) => window.__ov && cpMeta().rv[i].slice(-1)[0].files.length === n
      && cpMeta().rv[i].slice(-2)[0].status === 'replaced' && !document.querySelector('[data-cp-rv="' + i + '"] .cp-rv-miss') && !App.photos.some(p => p.name === 'manekin2.tif'), [ids.a, nA])
      && FILES.has(dirA + '/manekin2.tif'), JSON.stringify([missA, await page.evaluate(i => cpMeta().rv[i].slice(-1)[0], ids.a)]));
    await page.evaluate(([i, pid]) => { const c = cbCardById(i); if (c.mode === 'auto') c.pids = c.pids.filter(x => x !== pid); else c.slots = c.slots.filter(s => s.pid !== pid); cbRenderCards(); }, [ids.a, pid2]);
    /* сдача той же карточки папкой — это новая версия целиком: файл прошлой версии, которого нет в новой, уходит в Корзину */
    await up([['готово/74595', 'manekin.tif']]);
    for (let i = 0; i < 60 && FILES.has(dirA + '/manekin2.tif'); i++) await page.waitForTimeout(100);
    check('сдали папкой без файла — в 04 его больше нет (только последняя версия)', !FILES.has(dirA + '/manekin2.tif') && FILES.has(dirA + '/manekin.tif'),
      JSON.stringify([TRASHED.slice(-3), await page.evaluate(i => cpMeta().rv[i].slice(-2), ids.a)]));
    page.once('dialog', d => d.accept('тени ещё'));
    await page.click('[data-cp-rv="' + ids.a + '"] [data-cp-rva="rework"]');
    for (let i = 0; i < 60 && !inRv('manekin.tif').some(k => /_доработка\//.test(k)); i++) await page.waitForTimeout(100);
    await up([['готово/74595', 'manekin.tif']]);
    for (let i = 0; i < 60 && !TRASHED.some(p => /_доработка$/.test(p)); i++) await page.waitForTimeout(100);
    check('новая версия после доработки — рядом, папка с доработкой ушла в Корзину', inRv('manekin.tif').length === 1 && !/_доработка/.test(inRv('manekin.tif')[0]) && TRASHED.some(p => /_доработка$/.test(p))
      && await page.evaluate(i => cpMeta().rv[i].slice(-1)[0].status === 'review', ids.a), JSON.stringify([inRv('manekin.tif'), TRASHED.slice(-3)]));
    /* «На сайт», а Диск не перенёс — раньше статус терялся; теперь — очередь, статус ставится, когда папка на месте */
    FAIL_COPY = /_cp_new_[^/]+\/manekin\.tif$/;
    await page.click('[data-cp-rv="' + ids.a + '"] [data-cp-rva="approve"]');
    await page.waitForFunction(() => /На сайт:/.test((document.getElementById('cpQueue') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
    check('«На сайт» не перенеслось — в очереди, статус «на сайте» пока не поставлен', await page.evaluate(i => /На сайт:/.test(document.getElementById('cpQueue').textContent)
      && cpMeta().rv[i].slice(-1)[0].status === 'review', ids.a), await page.evaluate(i => JSON.stringify(cpMeta().rv[i].slice(-1)[0].status), ids.a));
    FAIL_COPY = null;
    await page.waitForFunction(i => cpMeta().rv[i].slice(-1)[0].status === 'approved' && !cpqCount(), ids.a, { timeout: 12000 });
    check('очередь докопировала — теперь «на сайте» и сдано', await page.evaluate(i => !!cpMeta().delivered[i], ids.a));
    const lA = await page.evaluate(i => cpMeta().rv[i].slice(-1)[0].letter, ids.a), nDropA = await page.evaluate(i => cpMeta().rv[i].slice(-1)[0].n, ids.a);
    check('после копирования всех артикулов папка 04 остаётся', FILES.has(ST + '/' + sday + '/' + lA + '/' + nDropA + '/' + SN + '/1/' + lA + '_74595_модель/manekin.tif') && DIRS.has(reviewShootRoot) && inRv('manekin.tif').length === 1, JSON.stringify(TRASHED.slice(-4)));
    for (let i = 0; i < 40 && !/принято[\s\S]*принято/.test((FILES.get('disk:/_ContentPulse/выработка.csv') || '').toString()); i++) await page.waitForTimeout(100);
    const out = (FILES.get('disk:/_ContentPulse/выработка.csv') || '').toString();
    check('выработка: таблица в служебной папке — сдано ×4, доработка, в карточку, принято ×2, с буквой и датой', /^\uFEFFдата;время;ретушёр/.test(out) && (out.match(/;сдано;/g) || []).length === 4
      && /;новая версия после доработки: заменено 1, добавлено 0;/.test(out) && /;догрузка в карточку: заменено 0, добавлено \d;/.test(out)
      && (out.match(/;принято;/g) || []).length === 2 && /;доработка: тени;/.test(out) && out.split('\n').some(l => l.indexOf(today + ';') === 0 && /;U;/.test(l)), out);
    check('выработка: столбец «способ» — как карточку отправили на сайт (здесь — кнопкой на карточке); в журнале то же',
      /^\uFEFFдата;время;ретушёр;съёмка;карточка;кадров;событие;кто;версия;способ;ключ\n/.test(out) && out.split('\n').filter(l => /;принято;/.test(l)).every(l => /;кнопка на карточке;$/.test(l))
      && await page.evaluate(() => cpMeta().events.filter(e => e.action === 'rt_approve').some(e => e.via === 'card' && /способ: кнопка на карточке/.test(e.note))), out.split('\n').filter(l => /;принято;/.test(l)).join(' | '));
    /* 2.0.118: номер дропа, перенос в уже существующую папку, папки с номером очереди, сдачи руками (Маша, 18.11.2026) */
    {
      const u = await page.evaluate(([rv, st, sn]) => {
        const keep = { dict: CP.dict, groups: CP.dictGroups, drops: CP.drops };
        CP.dict = cpParseDict('[Ретушёры: один]\nY\nU');
        const t = cpToday();
        const info = [st + '/18.11.26/U/2/' + sn + '/1/U_74595_модель/a.tif', st + '/2026-10-29/U/U_75327_оптика/a.tif', st + '/18.11.26/U_3/' + sn + '/x/a.tif', st + '/18.11.26/' + sn + '/1/a.tif']
          .map(p => JSON.stringify(cpSitePathInfo(p)));
        CP.drops = { root: rv, at: Date.now(), props: {} };
        CP.drops.props[cpDropKey('U')] = t + ':3';
        const sx = { letter: 'U', n: '', siteDrops: { U: 1 }, data: { meta: { cp: { rv: { c1: [{ letter: 'U', n: '2', dropDate: '2026-11-17', date: t }], c2: [{ letter: 'Y', n: '1', date: t }] } } } } };
        const sug = cpDropSuggest(sx); sx.n = sug;
        const d1 = cpDropOf(sx, 'c1'), d2 = cpDropOf(sx, 'c2');
        const rel = cpReviewRel(rv, rv + '/1_' + sn + '/maxmara_оптика/U_75327_оптика');
        CP.dict = keep.dict; CP.dictGroups = keep.groups; CP.drops = keep.drops;
        return { info, sug, d1: [d1.date, d1.n, d1.again].join(), d2: [d2.date === t, d2.n, d2.again].join(), rel };
      }, [RV, ST, SN]);
      check('2.0.118: путь на сайте читается: дата / буква / номер дропа (и «U_3»), без номера и без буквы — что есть',
        JSON.stringify(u.info) === JSON.stringify(['{"date":"2026-11-18","letter":"U","n":"2"}', '{"date":"2026-10-29","letter":"U","n":""}', '{"date":"2026-11-18","letter":"U","n":"3"}', '{"date":"2026-11-18","letter":"","n":""}']), JSON.stringify(u.info));
      check('2.0.118: номер дропа — следующий за последним дропом ретушёра сегодня (запись в 04 — 3, на сайте — 1 → 4); догрузка (у карточки уже есть версия этого ретушёра) — в её дроп: 17.11, дроп 2',
        u.sug === '4' && u.d1 === '2026-11-17,2,true' && u.d2 === 'true,4,false' && u.rel === 'maxmara_оптика/U_75327_оптика', JSON.stringify(u));
      /* папка съёмки в 04 с номером очереди — сдача ложится в неё */
      const PRE = RV + '/1_2026-09-21_SV_ОПТИКА';
      DIRS.add(PRE);
      const pre = await page.evaluate(rv => Promise.all([cpReviewShootDir(rv, '2026-09-21_SV_ОПТИКА'), cpReviewShootDir(rv, '2026-09-22_SV_НЕТ')]), RV);
      DIRS.delete(PRE);
      check('2.0.118: в 04 уже есть папка съёмки с номером очереди «1_…» — сдача ложится в неё, а не в новую рядом; папки нет — новая по имени',
        pre[0] === PRE && pre[1] === RV + '/2026-09-22_SV_НЕТ', JSON.stringify(pre));
      /* то же в 03 */
      const rt = await page.evaluate(() => {
        const keep = { d: CP.rtDirs, f: CP.rtDirsFor, r: CP.rtRoots };
        const plain = cpRetouchBase(CP.shoot.path, CP.shoot.name), marked = plain.replace(/\/([^/]+)$/, '/1_$1');
        CP.rtDirs = {}; CP.rtDirsFor = CP.shoot.path; CP.rtRoots = [plain, marked];
        const out = [cpRtRootOf(CP.shoot.path) === marked, cpRtCopyPath(plain + '/1/74595_модель/x.jpg', CP.shoot.path, true) === marked + '/1/74595_модель/x.jpg'];
        CP.rtDirs = keep.d; CP.rtDirsFor = keep.f; CP.rtRoots = keep.r;
        return out;
      });
      check('2.0.118: в 03 есть папка съёмки с номером очереди — копии на ретушь кладутся в неё', rt.join() === 'true,true', rt.join());
      const MF = RV + '/MERGE_SN/1/U_75001', MT = ST + '/01.01.26/U/1/MERGE_SN/1/U_75001';
      [RV + '/MERGE_SN', RV + '/MERGE_SN/1', MF, ST + '/01.01.26', ST + '/01.01.26/U', ST + '/01.01.26/U/1', ST + '/01.01.26/U/1/MERGE_SN', ST + '/01.01.26/U/1/MERGE_SN/1', MT].forEach(d => DIRS.add(d));
      FILES.set(MF + '/a.tif', Buffer.from('NEW-A')); FILES.set(MF + '/b.tif', Buffer.from('NEW-B'));
      FILES.set(MT + '/a.tif', Buffer.from('OLD-A')); FILES.set(MT + '/c.tif', Buffer.from('OLD-C'));
      FAIL_COPY = /_cp_new_[^/]+\/b\.tif$/;
      const failed = await page.evaluate(([f, t]) => cpCopyToSite(f, t).then(() => false, () => true), [MF, MT]);
      check('незаконченная копия оставляет старую папку сайта целой', failed && FILES.get(MT + '/a.tif').toString() === 'OLD-A' && FILES.has(MT + '/c.tif') && !FILES.has(MT + '/b.tif'));
      FAIL_COPY = null;
      FAIL_MOVE = /_cp_new_/;
      const swapFailed = await page.evaluate(([f, t]) => cpCopyToSite(f, t).then(() => false, () => true), [MF, MT]);
      check('при сбое установки новой папки старая возвращается на сайт', swapFailed && FILES.get(MT + '/a.tif').toString() === 'OLD-A' && FILES.has(MT + '/c.tif'));
      FAIL_MOVE = null;
      await page.evaluate(([f, t]) => cpCopyToSite(f, t).then(() => cpCopyToSite(f, t)), [MF, MT]);
      check('повторная отправка полностью заменяет артикул; 04 остаётся целой и дублей на сайте нет',
        FILES.get(MT + '/a.tif').toString() === 'NEW-A' && FILES.has(MT + '/b.tif') && !FILES.has(MT + '/c.tif') && !DIRS.has(MT + '_2')
        && FILES.has(MF + '/a.tif') && FILES.has(MF + '/b.tif'));
      for (const d of [...DIRS]) if (d.indexOf(RV + '/MERGE_SN') === 0 || d.indexOf(ST + '/01.01.26') === 0) DIRS.delete(d);
      for (const k of [...FILES.keys()]) if (k.indexOf(RV + '/MERGE_SN') === 0 || k.indexOf(ST + '/01.01.26') === 0) FILES.delete(k);
      /* сдали в 04 руками: файлы переименованы — версия «с Диска» по папке артикула, буква из имени папки */
      const HD = RV + '/' + SN + '/1/U_74598_модель';
      [RV + '/' + SN, RV + '/' + SN + '/1', HD].forEach(d => DIRS.add(d));
      FILES.set(HD + '/ret_1.tif', Buffer.from('R'.repeat(77)));
      const hd = await page.evaluate(async () => {
        const c = App.cards.find(x => x.cpArticle === '74598');
        const keepSt = JSON.stringify(cpMeta().cardStatus[c.id] || null), n0 = (cpRv()[c.id] || []).length;
        CP.dict = cpParseDict('[Ретушёры: один]\nY\nU');
        await cpMirrorSync(true);
        const l = cpRv()[c.id] || [], v = l[l.length - 1];
        const out = { added: l.length - n0, batch: v && v.batch, letter: v && v.letter, status: v && v.status, file: v && v.files && v.files.map(f => f.name).join(), drop: v && v.dropDate };
        if (l.length > n0) l.splice(n0);
        if (!l.length) delete cpRv()[c.id];
        const was = JSON.parse(keepSt); if (was) cpMeta().cardStatus[c.id] = was; else delete cpMeta().cardStatus[c.id];
        cbMarkDirty();
        return out;
      });
      for (const d of [...DIRS]) if (isInReview(d)) DIRS.delete(d);
      for (const k of [...FILES.keys()]) if (isInReview(k)) FILES.delete(k);
      check('2.0.118: сдали в 04 руками (файлы переименованы, папка U_74598_модель) — у карточки версия «с Диска» на проверке, буква U, день — по файлу',
        hd.added === 1 && hd.batch === 'Диск' && hd.letter === 'U' && hd.status === 'review' && hd.file === 'ret_1.tif' && /^\d{4}-\d{2}-\d{2}$/.test(hd.drop || ''), JSON.stringify(hd));
    }
    /* 2.0.119: зеркало всех съёмок — сданное руками в 04 и на сайт записывается в отбор съёмки и в выработку, один раз */
    {
      const ZN = '2026-11-15_SV_ОПТИКА_ЗЕРКАЛО', ZS = 'disk:/Архив/' + ZN, ZR = RV + '/' + ZN, ZT = ST + '/17.11.26/U/2/' + ZN;
      const ZN2 = '2026-11-16_SV_ОПТИКА_БЕЗОТБОРА', ZS2 = 'disk:/Архив/' + ZN2, ZR2 = RV + '/' + ZN2;
      const mk = p => { const parts = p.split('/'); for (let i = 2; i <= parts.length; i++) DIRS.add(parts.slice(0, i).join('/')); };
      [ZS + '/maxmara_оптика/75327_оптика', ZS + '/MM6_оптика/75324_оптика', ZR + '/maxmara_оптика/U_75327_оптика', ZR + '/MM6_оптика/U_75324_оптика', ZT + '/MM6_оптика/U_75324_оптика',
        ZS2 + '/zz_оптика/75400_оптика', ZR2 + '/zz_оптика/Y_75400_оптика'].forEach(mk);
      FILES.set(ZS + '/maxmara_оптика/75327_оптика/a.jpg', Buffer.from('A'.repeat(41)));
      FILES.set(ZS + '/MM6_оптика/75324_оптика/b.jpg', Buffer.from('B'.repeat(42)));
      FILES.set(ZR + '/maxmara_оптика/U_75327_оптика/ret.tif', Buffer.from('R'.repeat(43)));
      FILES.set(ZR + '/MM6_оптика/U_75324_оптика/up.tif', Buffer.from('P'.repeat(44)));
      FILES.set(ZT + '/MM6_оптика/U_75324_оптика/s.tif', Buffer.from('S'.repeat(45)));
      FILES.set(ZS2 + '/zz_оптика/75400_оптика/c.jpg', Buffer.from('C'.repeat(46)));
      FILES.set(ZR2 + '/zz_оптика/Y_75400_оптика/r2.tif', Buffer.from('Q'.repeat(47)));
      FILES.set(ZS + '/_contentpulse.json', Buffer.from(JSON.stringify({ app: 'cardboard', version: 3, name: ZN, nextId: 5, photos: [], containers: [], templates: [],
        cards: [{ id: 'z1', title: '75327', cpArticle: '75327', cpAuto: true, mode: 'auto', pids: [], slots: [], tags: [] }, { id: 'z2', title: '75324', cpArticle: '75324', cpAuto: true, mode: 'auto', pids: [], slots: [], tags: [] }],
        meta: { cp: { status: {}, cardStatus: {}, events: [] } } })));
      PROPS.set(ZR + '/MM6_оптика/U_75324_оптика', { cp_up: String(Date.now()) });   /* в эту папку программа сейчас грузит сама */
      const run = (sig) => page.evaluate(async ([zs, zn, zr, zt, zs2, zn2, zr2, sig]) => {
        const keep = { p: CP.stagePresence, w: CP.stagePaths, a: CP.stageArts, dict: CP.dict, groups: CP.dictGroups };
        CP.dict = cpParseDict('[Ретушёры: один]\nY\nU');
        const low = zn.toLowerCase(), low2 = zn2.toLowerCase();
        CP.stagePresence = { review: { [low]: true, [low2]: true }, site: { [low]: true } };
        CP.stagePaths = { review: { [low]: [zr], [low2]: [zr2] }, site: { [low]: [zt] } };
        CP.stageArts = { review: { [low]: { '75327': 'U', '75324': 'U' }, [low2]: { '75400': 'Y' } }, site: { [low]: { '75324': 'U' } } };
        try {
          await cpMirrorBgShoot({ path: zs, name: zn, custom_properties: {} }, sig, cpRetoucherTags());
          await cpMirrorBgShoot({ path: zs2, name: zn2, custom_properties: {} }, sig, cpRetoucherTags());
          await _cpOutChain;
        } finally { CP.stagePresence = keep.p; CP.stagePaths = keep.w; CP.stageArts = keep.a; CP.dict = keep.dict; CP.dictGroups = keep.groups; }
      }, [ZS, ZN, ZR, ZT, ZS2, ZN2, ZR2, sig]);
      await run('sig1');
      const st1 = JSON.parse(FILES.get(ZS + '/_contentpulse.json').toString()).meta.cp;
      const rowsOf = () => ((FILES.get('disk:/_ContentPulse/выработка.csv') || '').toString().split('\n')).filter(l => l.indexOf(ZN) !== -1 || l.indexOf(ZN2) !== -1);
      const r1 = rowsOf();
      const v1 = (st1.rv && st1.rv.z1 || []).slice(-1)[0] || {};
      check('2.0.119: сдали в 04 руками у съёмки, которую сейчас не открывали, — в её отборе версия «с Диска» на проверке (буква U), статус карточки — ретушь',
        v1.batch === 'Диск' && v1.letter === 'U' && v1.status === 'review' && v1.dir === ZR + '/maxmara_оптика/U_75327_оптика' && st1.cardStatus.z1 && st1.cardStatus.z1.s === 'retouch', JSON.stringify([v1, st1.cardStatus]));
      check('2.0.119: сдали на сайт руками — «загружено»: буква, день и дроп из пути (17.11.26 / U / 2); папку, в которую программа сейчас грузит сама, сданной руками не считаем',
        st1.delivered && st1.delivered.z2 && st1.delivered.z2.letter === 'U' && st1.delivered.z2.date === '2026-11-17' && st1.delivered.z2.drop === '2' && !(st1.rv && st1.rv.z2), JSON.stringify([st1.delivered, st1.rv && st1.rv.z2]));
      check('2.0.119: в выработке — строки о сданном руками: в 04 (и у съёмки без отбора) и на сайт, с ключом; отметка сверки на папке съёмки',
        r1.length === 3 && r1.some(l => /;сдано;/.test(l) && /;04\|/.test(l) && l.indexOf(ZN + ';75327') !== -1) && r1.some(l => /;сдано;/.test(l) && /;сайт\|/.test(l) && /;руками сразу в 05_САЙТ;/.test(l))
        && r1.some(l => l.indexOf(ZN2 + ';75400') !== -1 && /;Y;/.test(l)) && (PROPS.get(ZS) || {}).cp_mir === 'sig1', JSON.stringify([r1, PROPS.get(ZS)]));
      /* на доработку руками: к папке версии в 04 дописали «_доработка» */
      const RW = ZR + '/maxmara_оптика/U_75327_оптика';
      for (const d of [...DIRS]) if (d === RW || d.indexOf(RW + '/') === 0) { DIRS.delete(d); DIRS.add(RW + '_доработка' + d.slice(RW.length)); }
      for (const k of [...FILES.keys()]) if (k.indexOf(RW + '/') === 0) { FILES.set(RW + '_доработка' + k.slice(RW.length), FILES.get(k)); FILES.delete(k); }
      await page.evaluate(async ([zs, zn, zr]) => {
        const keep = { p: CP.stagePresence, w: CP.stagePaths, a: CP.stageArts, dict: CP.dict, groups: CP.dictGroups };
        CP.dict = cpParseDict('[Ретушёры: один]\nY\nU');
        const low = zn.toLowerCase();
        CP.stagePresence = { review: { [low]: true } }; CP.stagePaths = { review: { [low]: [zr] } }; CP.stageArts = { review: { [low]: { '75327': 'U' } } };
        try { await cpMirrorBgShoot({ path: zs, name: zn, custom_properties: {} }, 'sig2', cpRetoucherTags()); await _cpOutChain; }
        finally { CP.stagePresence = keep.p; CP.stagePaths = keep.w; CP.stageArts = keep.a; CP.dict = keep.dict; CP.dictGroups = keep.groups; }
      }, [ZS, ZN, ZR]);
      const stR = JSON.parse(FILES.get(ZS + '/_contentpulse.json').toString()).meta.cp, vR = (stR.rv.z1 || []).slice(-1)[0] || {};
      check('2.0.119: на доработку руками («_доработка» дописали к папке в 04) — версия «на доработке», строка в выработке',
        vR.status === 'rework' && /_доработка$/.test(vR.dir || '') && (vR.files || [])[0] && /_доработка\/ret\.tif$/.test(vR.files[0].path) && rowsOf().some(l => /;доработка;/.test(l) && l.indexOf(ZN + ';75327') !== -1),
        JSON.stringify([vR, rowsOf()]));
      /* второй компьютер сверяет то же — ни новых версий, ни повторных строк */
      await run('sig1');
      const st2 = JSON.parse(FILES.get(ZS + '/_contentpulse.json').toString()).meta.cp;
      check('2.0.119: то же самое заметил второй компьютер — версия не задвоилась, строки в выработке не повторились',
        rowsOf().length === 4 && (st2.rv.z1 || []).length === (st1.rv.z1 || []).length, JSON.stringify([rowsOf(), (st2.rv.z1 || []).length]));
      /* убрать за собой */
      for (const d of [...DIRS]) if ([ZS, ZR, ZS2, ZR2, ST + '/17.11.26'].some(z => d === z || d.indexOf(z + '/') === 0)) DIRS.delete(d);
      for (const k of [...FILES.keys()]) if ([ZS, ZR, ZS2, ZR2, ST + '/17.11.26'].some(z => k.indexOf(z + '/') === 0)) FILES.delete(k);
      for (const k of [...PROPS.keys()]) if ([ZS, ZR, ZS2, ZR2].some(z => k === z || k.indexOf(z + '/') === 0)) PROPS.delete(k);
      const csv = (FILES.get('disk:/_ContentPulse/выработка.csv') || '').toString();
      FILES.set('disk:/_ContentPulse/выработка.csv', Buffer.from(csv.split('\n').filter(l => l.indexOf(ZN) === -1 && l.indexOf(ZN2) === -1).join('\n')));
    }
    await page.click('[data-cp-view-all]');
    check('«Сбросить» снова показывает все карточки', await page.locator('#cpCardStage').inputValue() === '' && (await vis()).length > 2);
    await page.evaluate(p => { CP.stageFilter = ''; CP.viewStage = ''; CP.settings.site = p.site; if (p.retouched) CP.settings.retouched = p.retouched; else delete CP.settings.retouched; cbRenderCards(); }, prev);
  }

  /* статус = где лежит файл (шаг 1): сверка съёмки с папками этапов */
  {
    const RTS = 'disk:/Архив/РЕТУШЬ/2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST/';
    /* Отдельная фикстура сверки: один файл реально пропал, один неизвестен. */
    await page.evaluate(() => { window.__del = cpMeta().delivered; cpMeta().delivered = {}; });
    for (const file of [...FILES.keys()]) if (file.indexOf(RTS) === 0) FILES.delete(file);
    for (const dir of [...DIRS]) if (dir.indexOf(RTS) === 0) DIRS.delete(dir);
    [RTS.slice(0, -1), RTS + '1', RTS + '1/U_74596_модель', RTS + '1/74595_модель'].forEach(d => DIRS.add(d));
    FILES.set(RTS + '1/U_74596_модель/manekin2.jpg', Buffer.from('Q'.repeat(140)));
    FILES.set(RTS + '1/74595_модель/manekin.jpg', Buffer.from('N'.repeat(130)));
    FILES.set(RTS + '1/чужой.jpg', Buffer.from('Z'.repeat(40)));   /* IMG_0101 на ретуши нет */
    /* папка согласования: съёмка с очерёдностью «!_» */
    const AP = 'disk:/Этапы/02_СОГЛАСОВАНИЕ', APS = AP + '/!_2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST';
    ['disk:/Этапы', AP, APS, APS + '/1', APS + '/1/74595_модель'].forEach(d => DIRS.add(d));
    FILES.set(APS + '/1/74595_модель/manekin.jpg', Buffer.from('M'.repeat(40)));
    const img = await page.evaluate(() => {
      CP.dict = cpParseDict('[Ретушёры: один]\nY\nU');
      CP.settings = Object.assign(CP.settings || {}, { approve: 'disk:/Этапы/02_СОГЛАСОВАНИЕ' });
      var p = App.photos.find(x => /IMG_0101/.test(x.disk));
      window.__prevImgStatus = cpMeta().status[p.id];
      cpMeta().status[p.id] = { s: 'approval', by: 'тест', ts: new Date().toISOString() };
      return p.id;
    });
    const res = await page.evaluate(() => cpMirrorSync(false).then(r => r && { changed: r.changed, missing: r.missing.map(x => x.name + ':' + x.s), unmatched: r.unmatched.map(x => x.path), roots: r.roots }));
    const c96 = await page.evaluate(() => App.cards.find(c => c.title === '74596'));
    check('сверка: буква из имени папки на Диске (U_74596_модель) стала тегом карточки', (c96.tags || []).includes('U') && !(c96.tags || []).includes('Y'), JSON.stringify([c96.tags, res]));
    check('сверка: папка съёмки найдена и с очерёдностью «!_», чужой файл на Диске — в расхождениях', res && res.roots.some(r => r.label === 'Согласование' && r.found.some(f => /!_2026-10-27/.test(f))) && res.unmatched.some(x => /чужой\.jpg$/.test(x)), JSON.stringify(res));
    check('сверка: статус есть, файла нет — в расхождениях, сама не снимает', res && res.missing.includes('IMG_0101.jpg:approval') && await page.evaluate(id => cpMeta().status[id].s === 'approval', img), JSON.stringify(res));
    check('в строке съёмки — «Диск: расхождений N»', /Диск: расхождений \d/.test(await page.textContent('#cpStatusLine')), await page.textContent('#cpStatusLine'));
    await page.click('#cpMirrorLink');
    await page.waitForSelector('#cpMirrorBox.cp-open', { timeout: 3000 });
    await page.click('[data-cp-mr="clear"]');
    check('«Снять статусы без файлов»', await page.evaluate(id => !cpMeta().status[id], img));
    await page.click('[data-cp-mr="close"]');
    /* 2.0.111: буква ретушёра ⇄ имя папки артикула в 03 (Маша, 17.11.2026) */
    {
      const mvDir = (from, to) => {
        for (const d of [...DIRS]) if (d === from || d.indexOf(from + '/') === 0) { DIRS.delete(d); DIRS.add(to + d.slice(from.length)); }
        for (const k of [...FILES.keys()]) if (k.indexOf(from + '/') === 0) { FILES.set(to + k.slice(from.length), FILES.get(k)); FILES.delete(k); }
      };
      const dirsNow = () => [...DIRS].filter(d => d.indexOf(RTS + '1/') === 0 && !/\/.+\//.test(d.slice((RTS + '1/').length))).map(d => d.slice((RTS + '1/').length)).sort().join();
      const tags95 = () => page.evaluate(() => (App.cards.find(c => c.title === '74595').tags || []).filter(t => t === 'Y' || t === 'U').join());
      const keep95 = await page.evaluate(() => { CP.rtPushMs = 30; return (App.cards.find(c => c.title === '74595').tags || []).slice(); });
      await page.waitForTimeout(300);   /* сверка выше могла уже переименовать по старой букве карточки */
      const at95 = () => [...DIRS].find(d => /\/(?:[YU]_)?74595_модель$/.test(d) && d.indexOf(RTS + '1/') === 0);
      /* в программе: карточке 74595 — буква U */
      await page.evaluate(() => { const c = App.cards.find(c => c.title === '74595'); c.tags = cpTagsWith((c.tags || []).filter(t => t !== 'Y' && t !== 'U'), 'U'); cbMarkDirty(); });
      for (let i = 0; i < 60 && !DIRS.has(RTS + '1/U_74595_модель'); i++) await page.waitForTimeout(50);
      check('2.0.111: букву U поставили на карточку в программе — папка в 03 переименована: U_74595_модель (файлы внутри на месте)',
        DIRS.has(RTS + '1/U_74595_модель') && FILES.has(RTS + '1/U_74595_модель/manekin.jpg') && !DIRS.has(RTS + '1/74595_модель') && !DIRS.has(RTS + '1/Y_74595_модель'), dirsNow());
      /* журнал дописывается, когда программа получила ответ Диска, — чуть позже, чем папка переименована */
      await page.waitForFunction(() => cpMeta().events.some(e => e.action === 'retouch_letter' && /U_74595_модель/.test(e.note || '')), null, { timeout: 3000 }).catch(() => {});
      check('2.0.111: переименование — в журнале съёмки', await page.evaluate(() => cpMeta().events.some(e => e.action === 'retouch_letter' && /U_74595_модель/.test(e.note || ''))));
      /* в программе букву сняли — у папки буква убирается */
      await page.evaluate(() => { App.cards.filter(c => c.cpArticle === '74595').forEach(c => { c.tags = (c.tags || []).filter(t => t !== 'Y' && t !== 'U'); }); cbMarkDirty(); });
      for (let i = 0; i < 60 && !DIRS.has(RTS + '1/74595_модель'); i++) await page.waitForTimeout(50);
      check('2.0.111: букву сняли в программе — папка снова «74595_модель»', DIRS.has(RTS + '1/74595_модель') && !DIRS.has(RTS + '1/U_74595_модель'), dirsNow() + ' ' + await page.evaluate(() => JSON.stringify([cpMeta().events.filter(e => e.action === 'retouch_letter').map(e => e.note), cpMeta().rtLetter, (App.cards.find(c => c.title === '74595').tags || [])])));
      /* на Диске руками: дописали букву Y — карточка получает тег Y */
      mvDir(RTS + '1/74595_модель', RTS + '1/Y_74595_модель');
      await page.evaluate(() => cpMirrorSync(true));
      const byDisk = await tags95();
      /* на Диске руками: букву стёрли — 2.0.112: с карточки буква не снимается, папка подписывается снова */
      mvDir(RTS + '1/Y_74595_модель', RTS + '1/74595_модель');
      await page.evaluate(() => cpMirrorSync(true));
      const cleared = await tags95();
      for (let i = 0; i < 40 && !DIRS.has(RTS + '1/Y_74595_модель'); i++) await page.waitForTimeout(50);
      check('на Диске дописали букву (Y_74595_модель) — карточка получила тег Y; 2.0.112: букву с Диска стёрли — у карточки она остаётся, папка снова Y_74595_модель',
        byDisk === 'Y' && cleared === 'Y' && DIRS.has(RTS + '1/Y_74595_модель') && !DIRS.has(RTS + '1/74595_модель'), JSON.stringify([byDisk, cleared, dirsNow()]));
      /* 2.0.112: у артикула две карточки, у одной буквы нет — это не «букву сняли» */
      const two = await page.evaluate(() => {
        const cs = App.cards.filter(c => c.cpArticle === '74595');
        const c2 = { id: 'tmp74595', title: '74595 детали', cpArticle: '74595', tags: [] };
        const r = [cs.length, cpRtProgLetter(cs.concat([c2]), 'Y'), cpRtProgLetter([c2], 'Y'), cpRtProgLetter(cs.concat([c2]).map(c => c === c2 ? Object.assign({}, c2, { tags: ['U'] }) : c), 'Y')];
        return r;
      });
      check('2.0.112: у артикула карточка без буквы рядом с карточкой Y — буква остаётся Y; без буквы все — снята; у одной стала U — U', two[1] === 'Y' && two[2] === '' && two[3] === 'U', JSON.stringify(two));
      /* дальше: все карточки без буквы, папка снова без буквы — как было для проверки конфликта */
      await page.evaluate(() => { App.cards.filter(c => c.cpArticle === '74595').forEach(c => { c.tags = (c.tags || []).filter(t => t !== 'Y' && t !== 'U'); }); cbMarkDirty(); });
      for (let i = 0; i < 60 && !DIRS.has(RTS + '1/74595_модель'); i++) await page.waitForTimeout(50);
      /* и там и там сразу (U в программе, Y на Диске) — побеждает Диск */
      await page.evaluate(() => { CP.rtPushMs = 100000; const c = App.cards.find(c => c.title === '74595'); c.tags = cpTagsWith(c.tags || [], 'U'); });
      mvDir(RTS + '1/74595_модель', RTS + '1/Y_74595_модель');
      await page.evaluate(() => cpMirrorSync(true));
      await page.waitForTimeout(200);
      check('2.0.111: поменяли и в программе (U), и на Диске (Y) — побеждает Диск: карточка Y, папка Y_74595_модель', await tags95() === 'Y' && DIRS.has(RTS + '1/Y_74595_модель'), JSON.stringify([await tags95(), dirsNow()]));
      /* вернуть как было */
      await page.evaluate(k => { clearTimeout(cpRtPushTimer); CP.rtDirs = null; delete cpMeta().rtLetter; CP.rtPushMs = 0; App.cards.find(c => c.title === '74595').tags = k; }, keep95);
      mvDir(RTS + '1/Y_74595_модель', RTS + '1/74595_модель');
      if (DIRS.has(RTS + '1/U_74596_модель') === false && DIRS.has(RTS + '1/74596_модель')) mvDir(RTS + '1/74596_модель', RTS + '1/U_74596_модель');
    }
    /* файл появился на этапе — статус ставится сам */
    DIRS.add(APS + '/1');
    FILES.set(APS + '/1/IMG_0101.jpg', Buffer.from('I'.repeat(40)));
    await page.evaluate(() => cpMirrorSync(true));
    check('файл лежит в согласовании — кадр «на согласовании» (поставил Диск)', await page.evaluate(id => cpMeta().status[id] && cpMeta().status[id].s === 'approval' && cpMeta().status[id].by === 'Диск', img));
    await page.evaluate(id => { delete CP.settings.approve; CP.mirror = null; if (window.__prevImgStatus) cpMeta().status[id] = window.__prevImgStatus; cpMeta().delivered = window.__del; cbMarkDirty(); }, img);
  }

  /* статус пачкой: отмеченные в списке справа — в брак, на согласование, снять, на ретушь */
  await page.evaluate(() => { CP.checked = {}; cbRenderOutline(); });
  const bt = await page.evaluate(() => [App.cards.find(c => c.title === '74596').id, App.cards.find(c => c.title === '74598').id, App.photos.find(p => /manekin2/.test(p.disk)).id]);
  await page.check('[data-cp-ck="' + bt[0] + '"]');
  await page.check('[data-cp-ck="' + bt[1] + '"]');
  await page.click('[data-cp-batch="reshoot"]');
  await page.waitForSelector('#cpBrak.cp-open', { timeout: 5000 }).catch(() => {});
  check('пачкой «В брак» — одно окно на всю пачку', /карточек 2/.test(await page.textContent('#cpBrak h3').catch(() => '')));
  await page.check('#cpBrak input[value="photo"]');
  await page.click('#cpBrak [data-cp-brak-go]');
  await page.waitForFunction(x => { var m = cpMeta(); return m.cardStatus[x[0]] && m.cardStatus[x[0]].s === 'reshoot' && m.cardStatus[x[1]] && m.status[x[2]] && m.status[x[2]].s === 'reshoot'; }, bt, { timeout: 8000 }).catch(() => {});
  check('пачкой «В брак»: обе карточки и их кадры', await page.evaluate(x => { var m = cpMeta(); return m.cardStatus[x[0]].s === 'reshoot' && m.cardStatus[x[1]].s === 'reshoot' && m.status[x[2]].s === 'reshoot'; }, bt));
  await page.click('[data-cp-batch="approval"]');
  await page.waitForFunction(x => { var m = cpMeta(); return m.cardStatus[x[0]] && m.cardStatus[x[0]].s === 'approval' && m.status[x[2]] && m.status[x[2]].s === 'approval'; }, bt, { timeout: 8000 }).catch(() => {});
  check('пачкой «На согласование»', await page.evaluate(x => { var m = cpMeta(); return m.cardStatus[x[0]].s === 'approval' && m.status[x[2]].s === 'approval'; }, bt));
  await page.click('[data-cp-batch=""]');
  check('пачкой «Снять статус»', await page.evaluate(x => { var m = cpMeta(); return !m.cardStatus[x[0]] && !m.cardStatus[x[1]] && !m.status[x[2]]; }, bt));
  await page.click('[data-cp-batch="retouch"]');
  await page.waitForFunction(x => cpMeta().status[x[2]] && cpMeta().status[x[2]].s === 'retouch' && cpMeta().events.some(e => e.action === 'to_retouch' && /74596/.test(e.card || '') && e.folder), bt, { timeout: 8000 }).catch(() => {});
  check('пачкой «На ретушь»: статусы и одна запись в журнале с копированием', await page.evaluate(x => cpMeta().cardStatus[x[0]].s === 'retouch' && cpMeta().events.some(e => e.action === 'to_retouch' && /74596/.test(e.card || '') && e.folder), bt));
  check('пачкой «На ретушь»: пустая карточка (файлов на Диске нет) статус не получает — статус только там, где есть файлы', await page.evaluate(x => !cpMeta().cardStatus[x[1]], bt));
  {
    const target = await page.evaluate(x => {
      const card = cbCardById(x[0]), p = cbPhotoById(x[2]);
      const root = cpRtRootOf(CP.shoot.path, cpRetouchBase(CP.shoot.path, CP.shoot.name));
      return cpRtCopyPath(root + '/' + cpRetouchRel(p, card, CP.shoot.path), CP.shoot.path);
    }, bt);
    const stale = target.slice(0, target.lastIndexOf('/')) + '/старый_отбор.jpg';
    FILES.set(stale, Buffer.from('old selection'));
    const before = await page.evaluate(x => cpMeta().events.filter(e => e.action === 'to_retouch').length, bt);
    await page.click('[data-cp-batch="retouch"]');
    for (let i = 0; i < 60 && FILES.has(stale); i++) await page.waitForTimeout(100);
    await page.waitForFunction(n => cpMeta().events.filter(e => e.action === 'to_retouch').length > n, before);
    check('повторная отправка на ретушь заменяет артикул целиком, включая удаление лишнего файла', FILES.has(target) && !FILES.has(stale), target);
  }
  await page.evaluate(() => { CP.checked = {}; cbRenderOutline(); });

  /* все файлы: видео тоже уходит в архив */
  await page.waitForFunction(() => !App.dirty && !CP.saving, null, { timeout: 8000 });
  await page.evaluate(() => cpShowShelf());
  await page.fill('#cpShelfSearch', 'МОДЕЛЬ');
  await page.click('.cp-shoot');
  await page.waitForSelector('#cpPanel.cp-open [data-cp-p="download"]', { timeout: 10000 });
  await page.evaluate(() => { CP.directMin = 400; CP.directPart = 200; });   /* clip.mp4 (500 байт) — «крупный» */
  /* из исходников скачивается всё — видео и прочие файлы считаются сами */
  await page.waitForFunction(() => CP.sel && CP.sel.allList && /других файлов: 1/.test(document.querySelector('#cpPanel .cp-sum').textContent), null, { timeout: 8000 });
  check('«Все файлы»: видео посчитано, мусор (.DS_Store) — нет', true);
  /* видео: «только видео» / «без видео», ничего не отмечено — всё */
  check('сверху — «только видео 1» и «без видео»; ничего не отмечено — «Скачать всё из Архив»', await page.evaluate(() =>
    /только видео 1/.test(document.querySelector('[data-cp-media="video"]').textContent) && !!document.querySelector('[data-cp-media="novideo"]')
    && /Скачать всё из Архив/.test(document.querySelector('[data-cp-p="download"]').textContent)));
  await page.click('[data-cp-media="video"]');
  check('«только видео» — кадров нет, кнопка «Скачать только видео · 1»', /Скачать только видео · 1/.test(await page.textContent('[data-cp-p="download"]')) && await page.evaluate(() => cpFiltered(CP.sel).length === 0));
  await page.click('[data-cp-media="novideo"]');
  check('«без видео» — видео не скачивается', /Скачать без видео/.test(await page.textContent('[data-cp-p="download"]')) && await page.evaluate(() => cpFilteredOthers(CP.sel).every(x => !/\.mp4$/.test(x.file.name)) && cpFiltered(CP.sel).length > 0));
  await page.click('[data-cp-media="novideo"]');
  await page.click('[data-cp-p="download"]');
  await page.waitForFunction(() => [...document.querySelectorAll('#cpDlCard a.cp-dlcard-btn')].some(a => a.textContent === 'clip.mp4'), null, { timeout: 10000 });
  for (let i = 0; i < 30 && !DOWNLOADS.some(p => /видео\/clip\.mp4$/.test(p)); i++) await page.waitForTimeout(100);
  check('крупное видео — отдельной ссылкой, перенесено частями и скачивается', MPU_PARTS.length === 3 && DOWNLOADS.some(p => /видео\/clip\.mp4$/.test(p)), MPU_PARTS.join(',') + ' :: ' + DOWNLOADS.slice(-3).join(' | '));
  await page.evaluate(() => { CP.directMin = 3.9 * 1024 * 1024 * 1024; CP.directPart = 256 * 1024 * 1024; });
  /* видео — в том же архиве, кусками (Маша, 08.11: «на 5 ГБ 15 архивов»): clip.mp4 (500 байт) — «большой», куски по 200 */
  const zVid = latestZip('2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST');
  {
    /* новый архив — новый ключ или тот же ключ с новым содержимым (номер скачивания мог не успеть вырасти) */
    const crcBefore = CRC_CALLS.length, slBefore = ZIP_SLICES.length, zBefore = new Map(ZIPS);
    const fresh = () => [...ZIPS.keys()].find(k => !zBefore.has(k) || zBefore.get(k) !== ZIPS.get(k));
    await page.evaluate(() => { CP.zipBigMin = 300; CP.zipSlice = 200; CP.zipTarget = 250; CP.zipPartMin = 100; });
    await page.click('[data-cp-p="download"]');
    for (let i = 0; i < 80 && !fresh(); i++) await page.waitForTimeout(100);
    const zk = fresh();
    const zn = zk ? ZIPS.get(zk) : [];
    check('видео — в том же архиве одним файлом: контрольная сумма по кускам (3), в архив тремя кусками, отдельных ссылок нет',
      zn.filter(n => /видео\/clip\.mp4$/.test(n)).length === 1 && CRC_CALLS.length - crcBefore === 3 && ZIP_SLICES.length - slBefore === 3
      && ZIP_SLICES.slice(slBefore).filter(x => / head$/.test(x)).length === 1
      && !(await page.evaluate(() => [...document.querySelectorAll('#cpDlCard a.cp-dlcard-btn')].some(a => a.textContent === 'clip.mp4'))),
      JSON.stringify([zk, zn, CRC_CALLS.slice(crcBefore), ZIP_SLICES.slice(slBefore)]));
    await page.evaluate(() => { CP.zipBigMin = 64 * 1024 * 1024; CP.zipSlice = 256 * 1024 * 1024; CP.zipTarget = 400 * 1024 * 1024; CP.zipPartMin = 6 * 1024 * 1024; });
  }
  check('«скачать всё» из исходников: структура как на Диске, кадр карточки артикула — в папке артикула (и кадр лука, попавший в карточку)',
    zVid.some(n => /_TEST\/1\/74595_модель\/IMG_0101\.jpg$/.test(n)) && zVid.some(n => /_TEST\/1\/74595_модель\/manekin\.jpg$/.test(n)) && !zVid.some(n => /_TEST\/74595\//.test(n)), zVid.join(' | '));
  check('«Все файлы»: кадры в архиве, видео в архив не попало', !zVid.some(n => /clip\.mp4$/.test(n)) && zVid.filter(n => /\.jpg$/.test(n)).length === 4, zVid.join(' | '));

  /* дерево папок на панели: раскрыть до последнего уровня, отметить одну вложенную, статусы вложенных */
  check('папки с вложенными — кнопка «папок: N», вложенные скрыты', await page.evaluate(() =>
    /папок: 3/.test(document.querySelector('[data-cp-exp="1"]').textContent) && !document.querySelector('[data-cp-fold="1/74595_модель"]')));
  await page.click('[data-cp-exp="1"]');
  check('раскрыл лук: артикулы со счётом и статусами (на ретуши), пустая папка — тоже', await page.evaluate(() => {
    var row = n => document.querySelector('[data-cp-fold="' + n + '"]').closest('.cp-fold');
    return /на ретуши 2/.test(row('1/74595_модель').textContent) && /· 2/.test(row('1/74595_модель').textContent) && /· 0/.test(row('1/74598_модель').textContent) && /на ретуши 1/.test(row('1/74596_модель').textContent);
  }), await page.evaluate(() => [...document.querySelectorAll('#cpPanel .cp-fold-sub')].map(r => r.textContent).join(' | ')));
  await page.check('[data-cp-fold="1/74596_модель"]');
  check('отмечена вложенная папка — в скачивание идёт только она', /Будет скачано: 1 из 4/.test(await page.textContent('#cpPanel .cp-sum')), await page.textContent('#cpPanel .cp-sum'));
  await page.check('[data-cp-fold="1"]');
  check('отметил лук — вложенные отмечены вместе с ним и заблокированы', await page.evaluate(() =>
    document.querySelector('[data-cp-fold="1/74596_модель"]').checked && document.querySelector('[data-cp-fold="1/74596_модель"]').disabled && !CP.sel.folders['1/74596_модель']));
  await page.uncheck('[data-cp-fold="1"]');
  await page.check('[data-cp-fold="1/74595_модель"]');
  const zipsBefore = new Set(ZIPS.keys());
  await page.click('[data-cp-p="download"]');
  for (let i = 0; i < 60 && ![...ZIPS.keys()].some(k => !zipsBefore.has(k)); i++) await page.waitForTimeout(100);
  const zSub = [...ZIPS.entries()].filter(([k]) => !zipsBefore.has(k)).flatMap(([, v]) => v);
  check('«Скачать отмеченные» по вложенной папке: в архиве только её кадры', zSub.length === 2 && zSub.every(n => /_TEST\/1\/74595_модель\//.test(n)), zSub.join(' | '));
  await page.screenshot({ path: path.join(ROOT, 'tests', 'shot-tree-open.png') });
  await page.click('[data-cp-p="expall"]');
  check('«свернуть все» сворачивает дерево', await page.evaluate(() => !document.querySelector('[data-cp-fold="1/74595_модель"]')));
  check('у свёрнутой папки видно, что внутри отмечено', /отмечено 1/.test(await page.textContent('[data-cp-exp="1"]')));
  await page.screenshot({ path: path.join(ROOT, 'tests', 'shot-tree.png') });
  /* панель скачивания можно скрыть */
  await page.click('#cpPanelToggle');
  check('«Скрыть панель»: панели съёмки нет', await page.evaluate(() => document.body.classList.contains('cp-panel-off') && getComputedStyle(document.getElementById('cpPanel')).display === 'none'));
  await page.click('#cpPanelToggle');
  await page.click('[data-cp-exp="1"]');
  await page.uncheck('[data-cp-fold="1/74595_модель"]').catch(() => {});
  await page.check('[data-cp-fold="1/74596_модель"]');
  await page.click('[data-cp-p="open"]');
  await page.waitForFunction(() => !document.getElementById('cpShelf').classList.contains('cp-open'));
  check('отмеченная для скачивания папка не фильтрует карточки при открытии съёмки', await page.evaluate(() =>
    !CP.cardFolders && [...document.querySelectorAll('#cbCards .cb-card')].every(el => el.style.display !== 'none')));
  await page.click('#cpViewBar summary');
  await page.selectOption('#cpCardFolder', '1/74596_модель');
  check('ручной фильтр показывает карточку выбранной папки', await page.evaluate(() => {
    var vis = id => getComputedStyle(document.querySelector('#cbCards .cb-card[data-cid="' + id + '"]')).display !== 'none';
    var a = App.cards.find(c => c.title === '74595'), b = App.cards.find(c => c.title === '74596');
    return vis(b.id) && !vis(a.id);
  }));
  await page.click('[data-cp-view-all]');
  check('«Сбросить» убирает фильтр папки', await page.evaluate(() => !CP.cardFolders && [...document.querySelectorAll('#cbCards .cb-card')].every(el => el.style.display !== 'none')));
  /* «Назад» в браузере — на витрину, «Вперёд» — обратно в съёмку */
  await page.evaluate(() => history.back());
  await page.waitForFunction(() => document.getElementById('cpShelf').classList.contains('cp-open'), null, { timeout: 5000 }).catch(() => {});
  check('«Назад» в браузере из съёмки — витрина', await page.evaluate(() => document.getElementById('cpShelf').classList.contains('cp-open') && !!CP.shoot));
  await page.evaluate(() => history.forward());
  await page.waitForFunction(() => !document.getElementById('cpShelf').classList.contains('cp-open'), null, { timeout: 5000 }).catch(() => {});
  check('«Вперёд» — снова в съёмке', await page.evaluate(() => !document.getElementById('cpShelf').classList.contains('cp-open') && /МОДЕЛЬ/.test(CP.shoot.name)));

  /* оптика: выгрузка как в папках */
  await page.evaluate(() => cpShowShelf());
  await page.fill('#cpShelfSearch', 'ОПТИКА');
  await page.click('.cp-shoot');
  await page.waitForSelector('#cpPanel.cp-open [data-cp-fold]', { timeout: 10000 });
  check('оптика: тип и «выгрузка как в папках» на панели', /Оптика, выгрузка как в папках/.test(await page.textContent('#cpPanel .cp-panel-head small')));
  await page.click('[data-cp-p="download"]');
  await page.waitForFunction(() => [...document.querySelectorAll('#cpDlCard a.cp-dlcard-btn')].some(a => /ОПТИКА/.test(decodeURIComponent(a.href))), null, { timeout: 10000 });
  const zOpt = latestZip('2026-09-21_SV_ОПТИКА_N');
  check('оптика: в архиве исходные папки бренда и артикула', zOpt.includes('2026-09-21_SV_ОПТИКА_N/maxmara_оптика/75327_оптика_N/s1.jpg'), [...ZIPS.keys()].join(' | ') + ' :: ' + zOpt.join(' | '));
  await page.fill('#cpShelfSearch', '1043');

  /* ---------- отбор после ретуши и скачивания ---------- */
  await page.evaluate(() => cpShowShelf());
  await page.fill('#cpShelfSearch', '1043');
  await page.dblclick('.cp-shoot');
  await page.waitForFunction(() => CP.shoot && CP.shoot.name === 'LM-1043' && !document.getElementById('cpShelf').classList.contains('cp-open') && App.cards.length, null, { timeout: 10000 });
  await page.waitForTimeout(300);
  const g = await page.evaluate(() => {
    var c = App.cards[0], m = cpMeta();
    var a = App.photos.find(p => /\/a\.jpg$/.test(p.disk));
    return { a: a.id, dl: (m.downloads[a.id] || {}).n || 0, st: (m.status[a.id] || {}).s, cst: (m.cardStatus[c.id] || {}).s, mode: c.mode };
  });
  check('исходное: кадр a скачан и на ретуши, карточка на ретуши', g.dl >= 1 && g.st === 'retouch' && g.cst === 'retouch', JSON.stringify(g));
  await page.evaluate(() => {
    var c = App.cards[0];
    var a = App.photos.find(p => /\/a\.jpg$/.test(p.disk));
    if (c.mode === 'auto') c.pids = c.pids.filter(x => x !== a.id); else c.slots.forEach(s => { if (s.pid === a.id) s.pid = null; });
    cbMarkDirty(); cbRenderCards();
  });
  check('убрали скачанный кадр — «Удалено из отбора», карточка «изменена после скачивания»', await page.evaluate(() => {
    var a = App.photos.find(p => /\/a\.jpg$/.test(p.disk));
    return cpMeta().status[a.id].s === 'removed' && !!App.cards[0].cpChangedAfterDl && !!document.querySelector('#cbCards .cp-card-warn');
  }));
  await page.evaluate(() => {
    var c = App.cards[0];
    var d = App.photos.find(p => /\/d\.jpg$/.test(p.disk));
    if (c.mode === 'auto') c.pids.push(d.id); else { var s = c.slots.find(x => !x.pid); s.pid = d.id; }
    cbMarkDirty(); cbRenderCards();
  });
  await page.waitForFunction(() => {
    var d = App.photos.find(p => /\/d\.jpg$/.test(p.disk));
    return cpMeta().status[d.id] && cpMeta().status[d.id].s === 'retouch';
  }, null, { timeout: 8000 });
  for (let i = 0; i < 50 && !FILES.has('disk:/Архив/РЕТУШЬ/LM-1043/part2/d.jpg'); i++) await page.waitForTimeout(100);
  check('добавили в карточку на ретуши — кадр сам ушёл на ретушь (и копия)', FILES.has('disk:/Архив/РЕТУШЬ/LM-1043/part2/d.jpg'), [...FILES.keys()].filter(k => /РЕТУШЬ\/LM-1043/.test(k)).join(' | '));
  check('журнал: изменение после скачивания и удалённое', await page.evaluate(() => {
    var ev = cpMeta().events.map(e => e.action);
    return ev.includes('changed_after_download') && ev.includes('removed_after_download') && ev.includes('added_to_retouch_card');
  }));
  /* убрали из карточки — статус, полученный от неё, снимается; брак остаётся; в другой карточке на ретуши — ретушь */
  const gs = await page.evaluate(async () => {
    var tpl = App.templates[0];
    cbAddCardFromTpl(tpl.id); var A = App.cards[App.cards.length - 1];
    cbAddCardFromTpl(tpl.id); var B = App.cards[App.cards.length - 1];
    var b = App.photos.find(p => /\/b\.jpg$/.test(p.disk)), c = App.photos.find(p => /\/c\.jpg$/.test(p.disk));
    var put = (card, ids) => { if (card.mode === 'auto') card.pids = ids.slice(); else ids.forEach((id, i) => { if (card.slots[i]) card.slots[i].pid = id; }); };
    var take = (card, id) => { if (card.mode === 'auto') card.pids = card.pids.filter(x => x !== id); else card.slots.forEach(s => { if (s.pid === id) s.pid = null; }); };
    put(A, [b.id, c.id]); cbMarkDirty(); cbRenderCards();
    cpDoAction('approval', [b.id], A.id);
    CP.brakAuto = { kind: 'photo', note: '' }; cpDoAction('reshoot', [c.id], A.id); CP.brakAuto = null;
    /* статус — после копии: ждём, пока оба появятся */
    for (var w = 0; w < 80 && !(cpMeta().status[b.id] && cpMeta().status[c.id] && cpMeta().status[c.id].s === 'reshoot'); w++) await new Promise(r => setTimeout(r, 100));
    var before = [cpMeta().status[b.id] && cpMeta().status[b.id].s, cpMeta().status[c.id] && cpMeta().status[c.id].s];
    take(A, b.id); take(A, c.id); cbMarkDirty(); cbRenderCards();
    var after = [cpMeta().status[b.id] ? cpMeta().status[b.id].s : '', cpMeta().status[c.id] ? cpMeta().status[c.id].s : ''];
    /* кадр на согласовании в карточке A переносим в карточку B, которая на ретуши */
    put(A, [b.id]); cbMarkDirty(); cbRenderCards();
    cpDoAction('approval', [b.id], A.id);
    for (var w2 = 0; w2 < 80 && !(cpMeta().status[b.id] && cpMeta().status[b.id].s === 'approval'); w2++) await new Promise(r => setTimeout(r, 100));
    cpSetStatus([], 'retouch', B.id); cbMarkDirty(); cbRenderCards();
    take(A, b.id); put(B, [b.id]); cbMarkDirty(); cbRenderCards();
    return { before, after, A: A.id, B: B.id, b: b.id };
  });
  check('убрали из карточки: «на согласовании» снято, брак остался', gs.before.join() === 'approval,reshoot' && gs.after.join() === ',reshoot', JSON.stringify(gs));
  await page.waitForFunction(b => cpMeta().status[b] && cpMeta().status[b].s === 'retouch', gs.b, { timeout: 8000 }).catch(() => {});
  check('перенесли в карточку на ретуши — статус прежней карточки снят, кадр ушёл на ретушь', await page.evaluate(x => cpMeta().status[x.b].s === 'retouch' && cpMeta().status[x.b].card === x.B, gs));
  await page.evaluate(x => { App.cards = App.cards.filter(c => c.id !== x.A && c.id !== x.B); delete cpMeta().cardStatus[x.B]; cbMarkDirty(); cbRenderCards(); }, gs);

  /* теги словаря прямо на шапке карточки; в группе «один» — один тег */
  await page.evaluate(() => { CP.dict = cpParseDict('[Ретушёры: один]\nY\nU\n[Срочность]\nСрочно\n[Служебные: не в карточке]\nтест'); cbRenderCards(); });
  check('на шапке карточки все теги словаря, кроме групп «не в карточке»', await page.evaluate(() => {
    var b = [...document.querySelectorAll('#cbCards .cb-card:first-child [data-cp-cardtag]')].map(x => x.getAttribute('data-cp-cardtag'));
    return ['Y', 'U', 'Срочно'].every(t => b.includes(t)) && !b.includes('тест');
  }));
  await page.click('#cbCards .cb-card:first-child [data-cp-cardtag="Y"]');
  await page.click('#cbCards .cb-card:first-child [data-cp-cardtag="U"]');
  await page.click('#cbCards .cb-card:first-child [data-cp-cardtag="Срочно"]');
  check('нажал — тег стоит; в группе «один» выбранный заменяет прежний', await page.evaluate(() => {
    var t = App.cards[0].tags || [];
    return t.includes('U') && !t.includes('Y') && t.includes('Срочно') && !!document.querySelector('#cbCards .cb-card:first-child .cp-tg-on[data-cp-cardtag="U"]');
  }), JSON.stringify(await page.evaluate(() => App.cards[0].tags)));
  await page.locator('#cbCards .cb-card').first().locator('.cb-card-head').screenshot({ path: path.join(ROOT, 'tests', 'shot-cardhead.png') });
  await page.click('#cbCards .cb-card:first-child [data-cp-cardtag="Срочно"]');
  check('повторное нажатие снимает тег', await page.evaluate(() => !(App.cards[0].tags || []).includes('Срочно')));
  /* большой «+» */
  const nCards = await page.evaluate(() => App.cards.length);
  await page.click('#cbCards .cp-addcard:not(.cp-collect)');
  check('большой «+» в поле карточек создаёт карточку-автоленту', await page.evaluate(n => App.cards.length === n + 1 && App.cards[App.cards.length - 1].mode === 'auto', nCards));
  await page.evaluate(() => { var b = App.photos.find(p => /\/b\.jpg$/.test(p.disk)); cpAddAutoCard(b.id); });
  check('кадр, брошенный на «+», сразу в новой карточке', await page.evaluate(() => App.cards[App.cards.length - 1].pids.length === 1));
  await page.waitForFunction(() => !App.dirty, null, { timeout: 8000 });

  /* ---------- надёжное сохранение ---------- */
  check('в строке съёмки видно, что отбор сохранён', /сохранено \d\d:\d\d/.test(await page.textContent('#cpStatusLine')), await page.textContent('#cpStatusLine'));
  const SP = 'disk:/Архив/LM-1043/_contentpulse.json';
  const SNAPDIR = 'disk:/_ContentPulse/версии отборов/LM-1043/';
  check('перед записью отбора сохранилась его версия в «версии отборов»', [...FILES.keys()].some(k => k.indexOf(SNAPDIR) === 0 && /\.json$/.test(k)),
    [...FILES.keys()].filter(k => /версии/.test(k)).join(' | '));
  /* кто-то другой успел сохранить отбор: добавил свою карточку */
  {
    const other = JSON.parse(FILES.get(SP).toString());
    const c0 = JSON.parse(JSON.stringify(other.cards[0]));
    c0.id = 'ext1'; c0.title = 'Чужая карточка'; c0.pids = []; (c0.slots || []).forEach(s => s.pid = null);
    other.cards.push(c0);
    FILES.set(SP, Buffer.from(JSON.stringify(other)));
  }
  await page.evaluate(() => { App.cards[0].title = 'Моя правка'; cbMarkDirty(); cbAutosaveNow(); });
  await page.waitForFunction(() => !App.dirty && App.cards.some(c => c.title === 'Чужая карточка'), null, { timeout: 10000 }).catch(() => {});
  {
    const st = JSON.parse(FILES.get(SP).toString());
    check('конфликт: версии склеены — и моя правка, и чужая карточка на Диске', st.cards.some(c => c.title === 'Моя правка') && st.cards.some(c => c.title === 'Чужая карточка'),
      JSON.stringify(st.cards.map(c => c.title)));
    check('конфликт записан в журнал', st.meta.cp.events.some(e => e.action === 'merged'));
  }
  /* правки не успели сохраниться (закрыли вкладку) — при открытии возвращаются */
  await page.evaluate(() => {
    var d = cbProjectData();
    var c = JSON.parse(JSON.stringify(d.cards[0])); c.id = 'bak1'; c.title = 'Из копии в браузере';
    d.cards.push(c);
    cpBackupSave(CP.shoot.path, d, CP.rev);
  });
  await page.evaluate(() => cpShowShelf());
  await page.fill('#cpShelfSearch', 'МОДЕЛЬ');
  await page.dblclick('.cp-shoot');
  await page.waitForFunction(() => CP.shoot && /МОДЕЛЬ/.test(CP.shoot.name) && !document.getElementById('cpShelf').classList.contains('cp-open'), null, { timeout: 10000 });
  await page.evaluate(() => cpShowShelf());
  await page.fill('#cpShelfSearch', '1043');
  await page.dblclick('.cp-shoot');
  await page.waitForFunction(() => CP.shoot && CP.shoot.name === 'LM-1043' && App.cards.some(c => c.title === 'Из копии в браузере') && !App.dirty, null, { timeout: 10000 }).catch(() => {});
  check('несохранённые правки из браузера восстановлены и записаны на Диск', JSON.parse(FILES.get(SP).toString()).cards.some(c => c.title === 'Из копии в браузере')
    && await page.evaluate(() => !localStorage.getItem('cp_bak:' + CP.shoot.path)));
  /* версии: сохранить сейчас, поправить, вернуть */
  await page.evaluate(() => document.getElementById('cpMenuVersions').click());
  await page.waitForSelector('#cpVers.cp-open', { timeout: 3000 });
  await page.waitForTimeout(1100);
  await page.click('#cpVersNow');
  await page.waitForFunction(() => document.querySelectorAll('#cpVersList [data-cp-vers]').length >= 2, null, { timeout: 8000 });
  await page.click('#cpVersClose');
  await page.waitForTimeout(1100);
  await page.evaluate(() => { App.cards[0].title = 'После версии'; cbMarkDirty(); cbAutosaveNow(); });
  await page.waitForFunction(() => !App.dirty, null, { timeout: 8000 });
  check('правка после версии на Диске', JSON.parse(FILES.get(SP).toString()).cards[0].title === 'После версии');
  await page.evaluate(() => document.getElementById('cpMenuVersions').click());
  await page.waitForFunction(() => document.querySelectorAll('#cpVersList [data-cp-vers]').length >= 2, null, { timeout: 8000 });
  page.once('dialog', d => d.accept());
  await page.click('#cpVersList [data-cp-vers]');
  await page.waitForFunction(() => App.cards[0].title !== 'После версии' && !App.dirty, null, { timeout: 10000 }).catch(() => {});
  {
    const st = JSON.parse(FILES.get(SP).toString());
    const snaps = [...FILES.keys()].filter(k => k.indexOf(SNAPDIR) === 0).sort();
    const lastSnap = JSON.parse(FILES.get(snaps[snaps.length - 1]).toString());
    check('«Вернуть»: отбор на Диске — как в версии, правка после неё ушла', st.cards[0].title === 'Моя правка' && st.cards.some(c => c.title === 'Из копии в браузере'), JSON.stringify(st.cards.map(c => c.title)));
    check('перед возвратом текущий отбор тоже сохранён версией', lastSnap.cards[0].title === 'После версии', snaps.join(' | '));
    check('возврат версии — в журнале', st.meta.cp.events.some(e => e.action === 'restore_version'));
  }
  await page.screenshot({ path: path.join(ROOT, 'tests', 'shot-versions.png') });

  /* служебная папка рядом с архивом: КАТАЛОГ/_ContentPulse, настройки переезжают из корня */
  await page.evaluate(() => cpShowShelf());
  await page.click('#cpGear');
  await page.fill('#cpArchiveInput', 'КАТАЛОГ/00_АРХИВ');
  await page.click('#cpArchiveApply');
  await page.waitForFunction(() => CP_CONFIG.serviceDir === 'disk:/КАТАЛОГ/_ContentPulse' && CP.dict && CP.dict.length, null, { timeout: 10000 });
  check('служебная папка — рядом с архивом, в КАТАЛОГ', await page.evaluate(() => /КАТАЛОГ\/_ContentPulse/.test(document.getElementById('cpSetServiceDir').textContent)));
  check('файлы настроек скопированы из корня в КАТАЛОГ/_ContentPulse', ['теги.txt', 'структура.txt', 'настройки.txt'].every(n => FILES.has('disk:/КАТАЛОГ/_ContentPulse/' + n)) && FILES.has('disk:/_ContentPulse/теги.txt'),
    [...FILES.keys()].filter(k => /КАТАЛОГ/.test(k)).join(' | '));
  /* общий диск Яндекс 360: вставили адрес из браузера — витрина, съёмка, отбор, ретушь идут через /virtual-disks */
  await page.fill('#cpShelfSearch', '');
  await page.fill('#cpArchiveInput', 'https://disk.yandex.ru/client/aa/d_TESTVD/01_%D0%98%D0%A1%D0%A5%D0%9E%D0%94%D0%9D%D0%98%D0%9A%D0%98');
  await page.click('#cpArchiveApply');
  await page.waitForFunction(() => CP.archive === 'vd:TESTVD:disk:/01_ИСХОДНИКИ' && [...document.querySelectorAll('.cp-shoot')].some(b => b.dataset.name === '2026-11-06_SV_ПРЕДМЕТКА_VD'), null, { timeout: 10000 }).catch(() => {});
  check('общий диск: адрес …/client/aa/d_<метка>/… понят, съёмки на витрине', await page.evaluate(() =>
    CP.archive === 'vd:TESTVD:disk:/01_ИСХОДНИКИ' && [...document.querySelectorAll('.cp-shoot')].some(b => b.dataset.name === '2026-11-06_SV_ПРЕДМЕТКА_VD')),
    await page.evaluate(() => CP.archive + ' :: ' + document.getElementById('cpShelfList').textContent.slice(0, 200)));
  await page.waitForFunction(() => CP_CONFIG.serviceDir === 'vd:TESTVD:disk:/_ContentPulse' && CP.dict && CP.dict.length, null, { timeout: 10000 }).catch(() => {});
  check('общий диск: служебная папка рядом с архивом, теги и структура переехали, папка ретуши — нет',
    FILES.has('vd:TESTVD:disk:/_ContentPulse/теги.txt') && FILES.has('vd:TESTVD:disk:/_ContentPulse/структура.txt') && !FILES.has('vd:TESTVD:disk:/_ContentPulse/настройки.txt')
    && /Общий диск\/_ContentPulse/.test(await page.textContent('#cpSetServiceDir')),
    [...FILES.keys()].filter(k => /^vd:/.test(k)).join(' | ') + ' :: ' + await page.textContent('#cpSetServiceDir'));
  await page.keyboard.press('Escape');
  await page.fill('#cpShelfSearch', 'VD');
  await page.dblclick('.cp-shoot');
  await page.waitForFunction(() => CP.shoot && /ПРЕДМЕТКА_VD/.test(CP.shoot.name) && App.photos.filter(p => p.dataUrl).length === 2, null, { timeout: 10000 }).catch(() => {});
  check('общий диск: съёмка открылась, кадры и превью есть', await page.evaluate(() => App.photos.filter(p => p.dataUrl).length === 2 && App.photos.every(p => /^vd:TESTVD:disk:\//.test(p.disk))),
    await page.evaluate(() => JSON.stringify(App.photos.map(p => p.disk))));
  await page.evaluate(() => {
    var tpl = App.templates[0]; cbAddCardFromTpl(tpl.id); var c = App.cards[App.cards.length - 1];
    var p1 = App.photos.find(p => /p1\.jpg$/.test(p.disk));
    if (c.mode === 'auto') c.pids = [p1.id]; else c.slots[0].pid = p1.id;
    cbMarkDirty(); cbRenderCards();
    cpDoAction('retouch', [p1.id], c.id);
  });
  await page.waitForFunction(() => !App.dirty && App.projectMeta.cp.events.some(e => e.action === 'to_retouch'), null, { timeout: 10000 }).catch(() => {});
  const VDS = 'vd:TESTVD:disk:/01_ИСХОДНИКИ/2026-11-06_SV_ПРЕДМЕТКА_VD';
  check('общий диск: отбор сохранён в папке съёмки, копия на ретушь — со структурой', FILES.has(VDS + '/_contentpulse.json') && FILES.has(VDS + '/Ретушь/zarina/76001_предм/p1.jpg'),
    [...FILES.keys()].filter(k => /^vd:/.test(k)).join(' | '));
  check('общий диск: запросы — только через /virtual-disks, ни одного пути общего диска в обычный API',
    VD_CALLS.some(c => /^GET /.test(c)) && VD_CALLS.some(c => /upload/.test(c)) && !log.some(l => / \/v1\/disk\/resources(\/\w+)? vd:/.test(l)),
    log.filter(l => / \/v1\/disk\/resources(\/\w+)? vd:/.test(l)).slice(0, 3).join(' | '));
  /* проверка доступа: метка с «d_» и без, выжимка ответов, без токена */
  await page.evaluate(() => cpShowShelf());
  await page.click('#cpGear');
  await page.click('#cpDiag');
  await page.waitForFunction(() => /готово/.test(document.getElementById('cpDiagText').value), null, { timeout: 10000 });
  {
    const t = await page.inputValue('#cpDiagText');
    check('«Проверить доступ»: общий диск по метке, список папок, нет токена', /общий диск TESTVD, корень: HTTP 200/.test(t) && /dir  01_ИСХОДНИКИ/.test(t) && /d_TESTVD/.test(t) && !/TESTTOKEN/.test(t), t.slice(0, 900).replace(/\n/g, ' ⏎ '));
  }
  await page.click('#cpDiagClose');
  check('«vd:<метка>» без «disk:» понимается', await page.evaluate(() => cpNormArchive('vd:abc123') === 'vd:abc123:disk:/' && cpNormArchive('disk:/vd:abc123') === 'vd:abc123:disk:/'));
  await page.click('#cpGear');
  await page.fill('#cpArchiveInput', 'Архив');
  await page.click('#cpArchiveApply');
  await page.waitForFunction(() => CP_CONFIG.serviceDir === 'disk:/_ContentPulse', null, { timeout: 5000 });
  await page.keyboard.press('Escape');
  await page.fill('#cpShelfSearch', '1043');

  check('служебная папка не видна на витрине', await page.evaluate(() => CP.shoots.every(s => s.name.charAt(0) !== '_')));

  /* витрина: что нужно сделать — Отбор / Ретушь / Согласование (сводка в свойствах папки съёмки) */
  {
    const mk = (name, status, cardStatus, delivered, tags) => {
      const dir = 'disk:/Архив/' + name;
      DIRS.add(dir);
      FILES.set(dir + '/x.jpg', Buffer.from('X'.repeat(50)));
      FILES.set(dir + '/_contentpulse.json', Buffer.from(JSON.stringify({ app: 'cardboard', version: 3, name, nextId: 5,
        photos: [{ id: 'p1', name: 'x.jpg', disk: dir + '/x.jpg' }], cards: [{ id: 'c1', title: 'K', mode: 'auto', pids: ['p1'], tags: tags || [] }], containers: [], templates: [],
        meta: { cp: { status: status ? { p1: { s: status, by: 't', ts: '2026-11-06T10:00:00Z', card: 'c1' } } : {}, cardStatus: cardStatus ? { c1: { s: cardStatus, by: 't', ts: '2026-11-06T10:00:00Z' } } : {}, downloads: {}, likes: {}, folderTags: {}, events: [], delivered: delivered ? { c1: { files: 1, letter: 'Y', date: '06.11.2026' } } : {} } } })));
    };
    mk('2026-11-04_СДАНА', 'retouch', 'retouch', true);
    /* папка сданной съёмки ещё лежит в ретуши — но в фильтре ретуши её быть не должно */
    DIRS.add('disk:/Архив/РЕТУШЬ/2026-11-04_СДАНА'); FILES.set('disk:/Архив/РЕТУШЬ/2026-11-04_СДАНА/x.jpg', Buffer.from('X'.repeat(50)));
    DIRS.add('disk:/Архив/РЕТУШЬ/2026-11-03_ЗАБРАЛИ'); FILES.set('disk:/Архив/РЕТУШЬ/2026-11-03_ЗАБРАЛИ/x.jpg', Buffer.from('X'.repeat(50)));
    mk('2026-11-03_ЗАБРАЛИ', 'retouch', 'retouch', false, ['Y']);
    mk('2026-11-05_ЖДЁТ_РЕТУШИ', 'retouch', 'retouch');
    mk('2026-11-05_ЖДЁТ_СОГЛАСОВАНИЯ', 'approval', 'approval');
    PROPS.delete('disk:/Архив/LM-1043');
    await page.evaluate(() => { CP.dict = cpParseDict('[Ретушёры: один]\nY\nU'); cpShowShelf(); });
    await page.fill('#cpShelfSearch', '');
    await page.evaluate(() => cpRenderShoots());
    await page.waitForFunction(() => document.getElementById('cpStages') && !document.querySelector('.cp-stages-wait') && CP.shoots.length > 3, null, { timeout: 20000 }).catch(() => {});
    /* «забрали» зависит от словаря (буквы ретушёров): пересчитать с ним */
    PROPS.delete('disk:/Архив/2026-11-03_ЗАБРАЛИ');
    await page.evaluate(() => { CP.dict = cpParseDict('[Ретушёры: один]\nY\nU'); return cpLoadShoots(); });
    await page.waitForFunction(() => !document.querySelector('.cp-stages-wait') && CP.shoots.some(d => d.name === '2026-11-03_ЗАБРАЛИ' && (d.cpSum || (d.custom_properties || {}).cp_sum)), null, { timeout: 20000 }).catch(() => {});
    check('сводка съёмок без неё — посчитана в фоне и записана в свойства папок', PROPS.has('disk:/Архив/LM-1043') && /^v5;/.test(PROPS.get('disk:/Архив/LM-1043').cp_sum)
      && /rt=1/.test((PROPS.get('disk:/Архив/2026-11-05_ЖДЁТ_РЕТУШИ') || {}).cp_sum || ''), JSON.stringify([...PROPS.entries()]));
    const shownFor = async key => { await page.click('[data-cp-stage="' + key + '"]'); return page.evaluate(() => [...document.querySelectorAll('#cpShelfList .cp-shoot')].map(b => b.dataset.name)); };
    const rt = await shownFor('retouch');
    check('фильтр папки ретуши: съёмки, у которых папка лежит в РЕТУШЬ; без папки на Диске — нет', rt.includes('LM-1043') && !rt.includes('2026-11-05_ЖДЁТ_РЕТУШИ'), rt.join(' | '));
    check('список ретуши показывает и сданные, и незавершённые съёмки, если их папки на Диске', rt.includes('2026-11-04_СДАНА') && rt.includes('2026-11-03_ЗАБРАЛИ'), rt.join(' | '));
    const ap = await shownFor('approval');
    check('фильтр «Согласование»', ap.includes('2026-11-05_ЖДЁТ_СОГЛАСОВАНИЯ') && !ap.includes('2026-11-05_ЖДЁТ_РЕТУШИ'), ap.join(' | '));
    const sl = await shownFor('select');
    check('фильтр «Отбор»: съёмки без отбора (LM-2001) — тут, готовые — нет', sl.includes('LM-2001') && !sl.includes('2026-11-05_ЖДЁТ_РЕТУШИ'), sl.join(' | '));
    await page.click('[data-cp-stage=""]');
    check('под съёмкой — что ждёт: «ретушь: 1», «отбора нет»', await page.evaluate(() => {
      var row = n => [...document.querySelectorAll('#cpShelfList .cp-shoot')].find(b => b.dataset.name === n);
      return /ждут ретушёра: 1/.test(row('2026-11-05_ЖДЁТ_РЕТУШИ').textContent) && /отбора нет/.test(row('LM-2001').textContent)
        && /отбор 1/.test((row('2026-09-21_SV_ОПТИКА_N').querySelector('.cp-artbar') || {}).textContent || '');
    }));
    check('фильтры названы как папки на Диске: архив, Отбор, РЕТУШЬ…', /^Архив\s*\d+Отбор/.test((await page.textContent('#cpStages')).trim()) && /РЕТУШЬ\s*\d+/.test(await page.textContent('#cpStages')), await page.textContent('#cpStages'));
    /* задали папку согласования — фильтр называется как она и показывает съёмки, у которых там есть папка */
    await page.evaluate(() => { CP.settings.approve = 'disk:/Этапы/02_СОГЛАСОВАНИЕ'; return cpScanStages(); });
    const ap2 = await shownFor('approval');
    check('папка согласования: фильтр «02_СОГЛАСОВАНИЕ», съёмка с «!_» в нём, без папки — нет', /02_СОГЛАСОВАНИЕ\s*1/.test(await page.textContent('#cpStages')) && ap2.includes('2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST') && !ap2.includes('2026-11-05_ЖДЁТ_СОГЛАСОВАНИЯ'), JSON.stringify([ap2, await page.textContent('#cpStages')]));
    await page.evaluate(() => { delete CP.settings.approve; return cpScanStages(); });
    await page.click('[data-cp-stage=""]');
    check('под съёмкой — артикулы по стадиям: полоска и числа', await page.evaluate(() => {
      var row = n => [...document.querySelectorAll('#cpShelfList .cp-shoot')].find(b => b.dataset.name === n);
      var a = row('2026-11-04_СДАНА').querySelector('.cp-artbar'), b = row('2026-11-05_ЖДЁТ_РЕТУШИ').querySelector('.cp-artbar'), c = row('2026-11-05_ЖДЁТ_СОГЛАСОВАНИЯ').querySelector('.cp-artbar');
      return a && /артикулов 1/.test(a.textContent) && /Сайт 1/.test(a.textContent) && b && /РЕТУШЬ 1/.test(b.textContent) && c && /Согласование 1/.test(c.textContent) && !row('LM-2001').querySelector('.cp-artbar')
        && /артикулов 3/.test(row('2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST').querySelector('.cp-artbar').textContent) && /Сайт 1/.test(row('2026-10-27_SV_МОДЕЛЬ_МУЖ_TEST').querySelector('.cp-artbar').textContent)
        && /забрали 1/.test(row('2026-11-03_ЗАБРАЛИ').querySelector('.cp-artbar').textContent) && !/скачано/.test(document.getElementById('cpShelfList').textContent);
    }), await page.evaluate(() => [...document.querySelectorAll('#cpShelfList .cp-artbar')].map(x => x.textContent).join(' | ')));
    await page.screenshot({ path: path.join(ROOT, 'tests', 'shot-stages.png') });
    await page.fill('#cpShelfSearch', '1043');
    await page.evaluate(() => cpRenderShoots());
  }

  /* один путь — КАТАЛОГ: этапы по папкам, фильтры = папки, 00_АРХИВ не читаем, недостающие — кнопкой */
  {
    const K = 'disk:/КАТАЛОГ';
    [K + '/01_ИСХОДНИКИ', K + '/01_ИСХОДНИКИ/2026-11-06_SV_КАТ', K + '/02_ОТБОР', K + '/02_ОТБОР/2026-11-06_SV_КАТ', K + '/03_РЕТУШЬ', K + '/04_САЙТ', K + '/04_САЙТ/01.11', K + '/ПРОЧЕЕ'].forEach(d => DIRS.add(d));
    FILES.set(K + '/04_САЙТ/01.11/s.jpg', Buffer.from('S'.repeat(30)));
    FILES.set(K + '/01_ИСХОДНИКИ/2026-11-06_SV_КАТ/k1.jpg', Buffer.from('K'.repeat(60)));
    FILES.set(K + '/02_ОТБОР/2026-11-06_SV_КАТ/k1.jpg', Buffer.from('K'.repeat(60)));
    /* в ретуши — две папки артикулов, одну ретушёр Y уже забрал */
    [K + '/03_РЕТУШЬ/2026-11-06_SV_КАТ', K + '/03_РЕТУШЬ/2026-11-06_SV_КАТ/Y_74001_модель', K + '/03_РЕТУШЬ/2026-11-06_SV_КАТ/74002_модель'].forEach(d => DIRS.add(d));
    FILES.set(K + '/03_РЕТУШЬ/2026-11-06_SV_КАТ/Y_74001_модель/k1.jpg', Buffer.from('K'.repeat(60)));
    FILES.set(K + '/03_РЕТУШЬ/2026-11-06_SV_КАТ/74002_модель/k2.jpg', Buffer.from('K'.repeat(60)));
    await page.fill('#cpShelfSearch', '');
    await page.click('#cpGear');
    await page.fill('#cpArchiveInput', 'КАТАЛОГ');
    await page.click('#cpArchiveApply');
    await page.waitForFunction(() => CP.catalogList && CP.shoots && CP.shoots.some(s => s.name === '2026-11-06_SV_КАТ') && /02_ОТБОР\s*1/.test(document.getElementById('cpStages').textContent), null, { timeout: 10000 }).catch(() => {});
    const st = await page.evaluate(() => ({ sd: CP_CONFIG.serviceDir, shoots: CP.shoots.map(s => s.name), stages: document.getElementById('cpStages').textContent, s: CP.settings }));
    check('каталог: служебная папка внутри, съёмки только из исходников (00_АРХИВ не читаем)', st.sd === K + '/_ContentPulse' && st.shoots.includes('2026-11-06_SV_КАТ') && !st.shoots.includes('2026-11-01_SV_ПРЕДМЕТКА') && !st.shoots.includes('02_ОТБОР'), JSON.stringify(st));
    /* другой браузер (или Windows): «каталог» в нём ещё не запомнен — витрина узнаёт его сама */
    await page.evaluate(() => { cpSet('cp_catalog', ''); CP_CONFIG.serviceDir = 'disk:/_ContentPulse'; return cpLoadShoots(); });
    await page.waitForFunction(() => /^01_ИСХОДНИКИ/.test(document.getElementById('cpStages').textContent.trim()), null, { timeout: 8000 }).catch(() => {});
    check('каталог не запомнен в браузере — узнаётся сам: фильтры по папкам, служебная папка внутри каталога', await page.evaluate(k => cpGet('cp_catalog', '') === k
      && CP_CONFIG.serviceDir === k + '/_ContentPulse' && /^01_ИСХОДНИКИ/.test(document.getElementById('cpStages').textContent.trim()), K), await page.textContent('#cpStages'));
    check('что значит папка — по смыслу имени, потом по номеру: 04_САЙТ — сайт', await page.evaluate(() => cpCatRoleOf('04_САЙТ', {}) === 'site' && cpCatRoleOf('04_ОТРЕТУШИРОВАНО', {}) === 'review'
      && cpCatRoleOf('03_РЕТУШЬ', {}) === 'retouch' && cpCatRoleOf('00_АРХИВ', {}) === 'archive' && cpCatRoleOf('02_ОТБОР', {}) === 'approval' && cpCatRoleOf('05_X', {}) === 'site' && cpCatRoleOf('ПРОЧЕЕ', {}) === 'skip'));
    check('каталог: фильтры = папки (01, 02_ОТБОР, 03, 04_САЙТ — по имени это сайт), нет «отретушировано» — нет фильтра, внутреннего «Отбора» нет',
      /^01_ИСХОДНИКИ\s*\d+02_ОТБОР/.test(st.stages.trim()) && !/Отбор в/.test(st.stages) && /02_ОТБОР\s*1/.test(st.stages) && /03_РЕТУШЬ/.test(st.stages) && /04_САЙТ/.test(st.stages) && !/ОТРЕТУШ|Согласование|ПРОЧЕЕ/.test(st.stages)
      && st.s.approve === K + '/02_ОТБОР' && st.s.retouch === K + '/03_РЕТУШЬ' && st.s.site === K + '/04_САЙТ' && !st.s.retouched, st.stages);
    await page.evaluate(() => { CP.dict = cpParseDict('[Ретушёры: один]\nY\nU'); return cpCountStageArts(); });
    await page.waitForFunction(() => { const b = [...document.querySelectorAll('#cpShelfList .cp-shoot')].find(x => x.dataset.name === '2026-11-06_SV_КАТ'); return b && /03_РЕТУШЬ/.test(b.textContent); }, null, { timeout: 8000 }).catch(() => {});
    const katCard = await page.evaluate(() => { const b = [...document.querySelectorAll('#cpShelfList .cp-shoot')].find(x => x.dataset.name === '2026-11-06_SV_КАТ'); return b ? b.textContent : ''; });
    check('под съёмкой — где сейчас её артикулы, по папкам: 02_ОТБОР есть, 03_РЕТУШЬ 2 (забрали 1)', /02_ОТБОР есть/.test(katCard) && /03_РЕТУШЬ 2 \(забрали 1\)/.test(katCard) && !/ждут ретушёра/.test(katCard), katCard);
    /* в фильтре этапа панель съёмки показывает, что лежит в папке этапа сейчас */
    await page.keyboard.press('Escape');
    /* папка ретуши (2.0.95): без буквы не скачать, скачанное и забранное скрыто, «и уже скачанные» — отдельной галкой */
    const KSTATE = K + '/01_ИСХОДНИКИ/2026-11-06_SV_КАТ/_contentpulse.json', KRT = K + '/03_РЕТУШЬ/2026-11-06_SV_КАТ';
    FILES.set(KSTATE, Buffer.from(JSON.stringify({ app: 'cardboard', version: 3, name: '2026-11-06_SV_КАТ', nextId: 10,
      photos: [{ id: 'p1', name: 'k1.jpg', disk: K + '/01_ИСХОДНИКИ/2026-11-06_SV_КАТ/k1.jpg', kind: 'photo', w: 0, h: 0 }],
      cards: [{ id: 'c1', title: '74001', mode: 'auto', pids: ['p1'], slots: [], tags: ['Y'] }], containers: [], templates: [],
      meta: { cp: { status: {}, cardStatus: {}, events: [] } } })));
    const kState = () => JSON.parse(FILES.get(KSTATE).toString());
    const stBtn = () => page.evaluate(() => { const b = document.querySelector('[data-cp-stdl]'); return [b.textContent, b.disabled]; });
    await page.click('[data-cp-stage="retouch"]');
    LIST_SLOW = { re: /03_РЕТУШЬ\/[^/]+\/74002_модель$/, ms: 2500 };
    await page.click('#cpShelfList .cp-shoot[data-name="2026-11-06_SV_КАТ"]');
    await page.waitForFunction(() => /74002_модель/.test(document.getElementById('cpPanel').textContent), null, { timeout: 2000 }).catch(() => {});
    check('имена папок в панели ретуши видны до счёта файлов и включения скачивания', await page.evaluate(() => {
      const panel = document.getElementById('cpPanel');
      return /Читаю папку/.test(panel.textContent) && /74002_модель/.test(panel.textContent) && !panel.querySelector('[data-cp-stdl]');
    }));
    LIST_SLOW = null;
    await page.waitForFunction(() => /Здесь файлов: 2/.test((document.getElementById('cpPanel') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
    let pan = await page.textContent('#cpPanel');
    /* 2.0.112: буква в имени папки — «назначено», а не «скачано»: пока своя буква не выбрана, видно всё, что лежит */
    check('панель в фильтре 03_РЕТУШЬ: видно всё, что лежит, — и 74002_модель, и назначенное Y_74001_модель (буква в имени папки не прячет); не исходники', /в папке 03_РЕТУШЬ/.test(pan)
      && /Y_74001_модель/.test(pan) && /74002_модель/.test(pan) && /Здесь файлов: 2/.test(pan) && !/скрыто/.test(pan), pan.slice(0, 500));
    check('из папки ретуши не скачать без буквы ретушёра: кнопка выключена, сверху «Кто скачивает» — буквы из словаря', await page.evaluate(() => {
      const b = document.querySelector('[data-cp-stdl]');
      return b.disabled && /Отметьте свою букву/.test(b.textContent) && [...document.querySelectorAll('#cpPanel [data-cp-swho]')].map(x => x.textContent).join() === 'Y,U'; }), JSON.stringify(await stBtn()));
    await page.click('#cpPanel [data-cp-swho="U"]');
    pan = await page.textContent('#cpPanel');
    check('выбор своей буквы сохраняет видимость папки другого ретушёра и его буквы', /Y_74001_модель/.test(pan) && /забрал Y/.test(pan), pan);
    await page.check('#cpPanel [data-cp-staken]');
    pan = await page.textContent('#cpPanel');
    check('2.0.112: выбрала букву U — назначенное другому (Y_74001_модель) скрыто, видно только незабранное 74002_модель', !/Y_74001_модель/.test(pan) && /74002_модель/.test(pan)
      && /Можно забрать: 1/.test(pan) && /уже скачано или сдано \(скрыто\): 1/.test(pan), pan.slice(0, 500));
    await page.uncheck('#cpPanel [data-cp-staken]');
    pan = await page.textContent('#cpPanel');
    check('галка «показать скачанное» сверху — видно и забранное: Y_74001_модель (забрал Y), файлов 2', /Y_74001_модель/.test(pan) && /забрал Y/.test(pan) && /Здесь файлов: 2/.test(pan), pan.slice(0, 500));
    /* теги сверху: буква ретушёра из имени папки и «без ретушёра» */
    check('панель этапа: сверху теги — Y 1, «без ретушёра» 1', await page.evaluate(() => {
      const t = [...document.querySelectorAll('#cpPanel [data-cp-stag]')].map(b => b.textContent.trim());
      return t.includes('Y 1') && t.includes('без ретушёра 1'); }), await page.evaluate(() => [...document.querySelectorAll('#cpPanel [data-cp-stag]')].map(b => b.textContent.trim()).join(' | ')));
    let sb = await stBtn();
    check('отметила свою букву U — «Скачать как U · 1»: показанное скачанное в архив само не идёт', /Скачать как U · 1/.test(sb[0]) && !sb[1], JSON.stringify(sb));
    await page.click('#cpPanel [data-cp-stag="Y"]');
    sb = await stBtn();
    check('тег Y — это уже забранное: без галки «и уже скачанные» скачивать нечего', /Скачать по тегам как U · 0/.test(sb[0]) && sb[1], JSON.stringify(sb));
    await page.check('#cpPanel [data-cp-sagain]');
    sb = await stBtn();
    check('галка «и уже скачанные» перед кнопкой — «Скачать по тегам как U · 1»', /Скачать по тегам как U · 1/.test(sb[0]) && !sb[1], JSON.stringify(sb));
    await page.click('[data-cp-stdl]');
    await page.waitForFunction(() => /Архив готов/.test((document.getElementById('cpDlCard') || {}).textContent || ''), null, { timeout: 10000 }).catch(() => {});
    for (let i = 0; i < 60 && !(kState().meta.cp.rtdl || {})['74001_модель/k1.jpg']; i++) await page.waitForTimeout(100);
    const zY = latestZip('2026-11-06_SV_КАТ');
    check('скачалось только из выбранной папки Y, а в архиве папка артикула подписана U', zY.length === 1 && zY[0] === '2026-11-06_SV_КАТ/U_74001_модель/k1.jpg', JSON.stringify([...ZIPS.keys()].slice(-2)) + ' ' + zY.join(' | '));
    let ks = kState(), rec = (ks.meta.cp.rtdl || {})['74001_модель/k1.jpg'] || {};
    const evDl = (ks.meta.cp.events || []).filter(e => e.action === 'download_retouch').pop() || {};
    check('скачали — в отборе съёмки запись: кто (буква U), когда, какой архив; в журнале — событие', rec.l === 'U' && rec.n === 1 && !!rec.ts && rec.export === '2026-11-06_SV_КАТ' && !!rec.rid
      && evDl.letter === 'U' && evDl.count === 1 && /74001/.test(evDl.card || ''), JSON.stringify([rec, evDl]));
    check('забрал другой ретушёр — буква карточки сменилась: была Y, стала U (в журнале — «сменили ретушёра»)', JSON.stringify(ks.cards[0].tags) === '["U"]' && /сменили ретушёра: 74001 \(Y → U\)/.test(evDl.note || ''), JSON.stringify([ks.cards[0].tags, evDl.note]));
    for (let i = 0; i < 40 && !DIRS.has(KRT + '/U_74001_модель'); i++) await page.waitForTimeout(50);
    check('2.0.111: забрал U из папки «Y_74001_модель» — папка артикула в 03 переименована под букву: U_74001_модель', DIRS.has(KRT + '/U_74001_модель') && !DIRS.has(KRT + '/Y_74001_модель')
      && FILES.has(KRT + '/U_74001_модель/k1.jpg'), JSON.stringify([...DIRS].filter(d => d.indexOf(KRT) === 0)));
    await page.waitForFunction(() => /скачано: U/.test((document.getElementById('cpPanel') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    const checkedLetter = (kState().meta.cp.rtLetter || {})['74001'];
    check('подтверждённая буква папки записана вместе со временем скачивания', checkedLetter && checkedLetter.l === 'U' && checkedLetter.ts === rec.ts, JSON.stringify(checkedLetter));
    const renamedFile = await page.evaluate(root => {
      const file = { path: root + '/Y_74001_модель/переименованный_кадр.jpg', name: 'переименованный_кадр.jpg', size: 12 };
      const sel = { name: CP.sel.name, path: CP.sel.path, data: CP.sel.data, stage: 'retouch', stageFiles: [{ root, files: [file] }] };
      cpStageTagIndex(sel);
      return [file.cpPid, file.cpCards, file.cpTags];
    }, KRT);
    check('кадр с другим именем в папке артикула всё равно связан с карточкой для скачивания и тега', renamedFile[0] === '' && renamedFile[1].includes('c1') && renamedFile[2].includes('U'), JSON.stringify(renamedFile));
    pan = await page.textContent('#cpPanel');
    sb = await stBtn();
    check('после скачивания у папки — «скачано: U», галка «и уже скачанные» снята сама', /скачано: U/.test(pan) && await page.evaluate(() => !document.querySelector('#cpPanel [data-cp-sagain]').checked) && sb[1], pan.slice(0, 600));
    /* обычный путь: ничего не отмечая, кроме буквы, — только то, что ещё не забрали */
    await page.click('#cpPanel [data-cp-stag-reset]');
    await page.check('#cpPanel [data-cp-staken]');
    sb = await stBtn();
    check('сняла «показать скачанное» — снова только незабранное: «Скачать как U · 1»', /Скачать как U · 1/.test(sb[0]) && !sb[1] && !/Y_74001_модель/.test(await page.textContent('#cpPanel')), JSON.stringify(sb));
    const zb2 = new Set(ZIPS.keys());
    await page.click('[data-cp-stdl]');
    for (let i = 0; i < 80 && !(kState().meta.cp.rtdl || {})['74002_модель/k2.jpg']; i++) await page.waitForTimeout(100);
    await page.waitForFunction(() => /Забирать нечего/.test((document.getElementById('cpPanel') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    const z2 = [...ZIPS.entries()].filter(([k]) => !zb2.has(k)).flatMap(([, v]) => v);
    pan = await page.textContent('#cpPanel');
    check('скачала как U остальное — в архиве только 74002_модель/k2.jpg; в списке пусто: «Забирать нечего», скрыто 2', z2.length === 1 && /74002_модель\/k2\.jpg$/.test(z2[0])
      && /Забирать нечего/.test(pan) && /Можно забрать: 0/.test(pan) && /уже скачано или сдано \(скрыто\): 2/.test(pan) && (await stBtn())[1], JSON.stringify(z2) + ' ' + pan.slice(0, 400));
    /* копию убрали из папки ретуши и положили заново (тот же путь, другой файл) — она снова не скачана */
    check('2.0.111: скачала как U «74002_модель» — в 03 стала «U_74002_модель»', DIRS.has(KRT + '/U_74002_модель') && !DIRS.has(KRT + '/74002_модель'), JSON.stringify([...DIRS].filter(d => d.indexOf(KRT) === 0)));
    RID_GEN.set(KRT + '/U_74002_модель/k2.jpg', 1);
    await page.click('[data-cp-p="close"]');
    await page.click('#cpShelfList .cp-shoot[data-name="2026-11-06_SV_КАТ"]');
    await page.waitForFunction(() => /к скачиванию: 1/.test((document.getElementById('cpPanel') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
    pan = await page.textContent('#cpPanel');
    check('файл в папке ретуши заменили новой копией — он снова в списке «можно забрать» (папка U_74002_модель — назначено U, но не скачано), буква не запомнена (отметить заново)',
      /к скачиванию: 1/.test(pan) && /74002_модель/.test(pan)
      && await page.evaluate(() => !document.querySelector('#cpPanel [data-cp-swho].cp-on') && document.querySelector('[data-cp-stdl]').disabled), pan.slice(0, 400));
    /* 2.0.96: сданное из ретуши отфильтровывается — в строке съёмки, в фильтре и в списке «можно забрать» */
    const ph = await page.evaluate(() => {
      const d = CP.shoots.find(s => s.name === '2026-11-06_SV_КАТ'), low = d.name.toLowerCase();
      window.__keep96 = { arts: JSON.stringify(CP.stageArts), pres: JSON.stringify(CP.stagePresence) };
      const rt = () => (cpArtPhys(d).find(x => x.key === 'retouch') || { n: 0 });
      const before = [rt().n, rt().took, cpStagesFor(d).retouch];
      (CP.stagePresence.site = CP.stagePresence.site || {})[low] = true;
      (CP.stageArts.site = CP.stageArts.site || {})[low] = { '74002': '' };
      const one = [rt().n, rt().took, cpStagesFor(d).retouch, (cpArtPhys(d).find(x => x.key === 'site') || {}).n];
      CP.stageArts.site[low]['74001'] = '';
      const none = [(cpArtPhys(d).find(x => x.key === 'retouch') || { n: -9 }).n, cpStagesFor(d).retouch, cpArtsLeft(d, 'retouch')];
      delete CP.stageArts.site[low]['74001'];
      return { before, one, none };
    });
    check('артикул считается там, куда дошёл дальше всего: в ретуши 2, один сдан — в ретуши 1; сданы оба — в ретуши 0, съёмка остаётся в списке',
      JSON.stringify(ph.before) === '[2,1,true]' && JSON.stringify(ph.one) === '[1,1,true,1]' && JSON.stringify(ph.none) === '[0,true,0]', JSON.stringify(ph));
    await page.click('[data-cp-p="close"]');
    await page.click('#cpShelfList .cp-shoot[data-name="2026-11-06_SV_КАТ"]');
    await page.waitForFunction(() => /Здесь файлов: 2/.test(document.getElementById('cpPanel').textContent));
    pan = await page.textContent('#cpPanel');
    check('видна папка сданного артикула и отметка «сдано»', /74002_модель/.test(pan) && /На сайте/.test(pan) && /к скачиванию: 0/.test(pan), pan);
    await page.check('#cpPanel [data-cp-staken]');
    check('сданный артикул скрывается только после включения ручного фильтра', !/74002_модель/.test(await page.textContent('#cpPanel')));
    await page.evaluate(() => { CP.stageArts = JSON.parse(window.__keep96.arts); CP.stagePresence = JSON.parse(window.__keep96.pres); cpRenderShoots(); });
    /* 2.0.102: папка этапа не прочиталась — это не «в ретуши пусто»: счёт под съёмкой и фильтр остаются */
    const scan = () => page.evaluate(async () => {
      await cpScanStages(); await cpCountStageArts();
      const d = CP.shoots.find(s => s.name === '2026-11-06_SV_КАТ'), rt = (cpArtPhys(d) || []).find(x => x.key === 'retouch');
      const tile = [...document.querySelectorAll('#cpShelfList .cp-shoot')].find(x => x.dataset.name === d.name);
      return [!!(CP.stagePresence.retouch || {})[d.name.toLowerCase()], rt ? rt.n : null, cpStagesFor(d).retouch, (CP.stageFailed || []).join(), /03_РЕТУШЬ 2/.test(tile ? tile.textContent : ''),
        document.getElementById('cbToast').textContent];
    });
    const sc0 = await scan();
    LIST_FAIL = /03_РЕТУШЬ/;
    const sc1 = await scan();
    LIST_FAIL = null;
    const sc2 = await scan();
    const fastRetouch = await page.evaluate(async () => {
      const path = CP.settings.approve, list = cpListDirs, filter = CP.stageFilter;
      const old = CP.stagePresence.retouch;
      let unblock, approvalPending = false;
      const gate = new Promise(r => { unblock = r; });
      CP.stageFilter = 'retouch';
      CP.stagePresence.retouch = {};
      cpListDirs = function (p, prio) {
        if (p !== path) return list(p, prio);
        approvalPending = true;
        return gate.then(() => list(p, prio));
      };
      const scan = cpScanStages();
      try {
        const ready = () => approvalPending && !!document.querySelector('#cpShelfList .cp-shoot[data-name="2026-11-06_SV_КАТ"]');
        for (let i = 0; i < 40 && !ready(); i++) await new Promise(r => setTimeout(r, 25));
        return ready();
      } finally {
        unblock();
        cpListDirs = list;
        CP.stageFilter = filter;
        if (!CP.stagePresence.retouch) CP.stagePresence.retouch = old;
        await scan;
        cpRenderShoots();
      }
    });
    check('список ретуши появляется, пока папка согласования ещё не ответила', fastRetouch);
    const refreshRetouch = await page.evaluate(async () => {
      const path = CP.settings.site, list = cpListDirs, filter = CP.stageFilter;
      let unblock, sitePending = false, next;
      const gate = new Promise(r => { unblock = r; });
      CP.stageFilter = 'retouch';
      cpListDirs = function (p, prio) {
        if (p !== path) return list(p, prio);
        sitePending = true;
        return gate.then(() => list(p, prio));
      };
      const scan = cpScanStages();
      try {
        for (let i = 0; i < 40 && !sitePending; i++) await new Promise(r => setTimeout(r, 25));
        if (!sitePending) return false;
        CP.stagePresence.retouch = {};
        cpRenderShoots();
        _cpRetouchReadAt = 0;   /* пользователь вернулся в «Ретушь» посреди длинной сверки */
        next = cpScanStages();
        const ready = () => !!document.querySelector('#cpShelfList .cp-shoot[data-name="2026-11-06_SV_КАТ"]');
        for (let i = 0; i < 40 && !ready(); i++) await new Promise(r => setTimeout(r, 25));
        return ready();
      } finally {
        unblock();
        cpListDirs = list;
        CP.stageFilter = filter;
        await scan;
        await next;
        cpRenderShoots();
      }
    });
    check('повторное чтение ретуши не стоит в очереди за долгой сверкой «Сайта»', refreshRetouch);
    LIST_FAIL = /03_РЕТУШЬ$/;
    const readError = await page.evaluate(async () => {
      const filter = CP.stageFilter, prior = CP.stagePresence.retouch;
      CP.stageFilter = 'retouch';
      delete CP.stagePresence.retouch;
      try {
        await cpScanStages();
        const text = document.getElementById('cpShelfList').textContent;
        return /Не удалось прочитать папку 03_РЕТУШЬ/.test(text) && !/Таких съёмок нет/.test(text);
      } finally {
        CP.stagePresence.retouch = prior;
        CP.stageFilter = filter;
      }
    });
    LIST_FAIL = null;
    await scan();
    check('если список ретуши не прочитался при первом заходе — показана ошибка чтения', readError);
    /* 2.0.103: программа только что отправила артикул на ретушь — на витрине он сразу, и сверка его не стирает, пока Диск не покажет папку сам */
    const rc = await page.evaluate(async () => {
      const d = CP.shoots.find(s => s.name === '2026-11-06_SV_КАТ'), d2 = { name: '2026-11-07_SV_ТОЛЬКО_ЧТО', path: d.path + '_2' }, low = d.name.toLowerCase();
      const n = x => ((cpArtPhys(x) || []).find(y => y.key === 'retouch') || { n: 0 }).n;
      cpStageNote('retouch', d.name, CP.settings.retouch + '/' + d.name, ['74003']);
      cpStageNote('retouch', d2.name, CP.settings.retouch + '/' + d2.name, ['99001']);
      const now = [n(d), n(d2), cpStagesFor(d2).retouch];
      await cpScanStages(); await cpCountStageArts();
      const afterScan = [n(d), n(d2), cpStagesFor(d2).retouch];
      CP.stageRecent.retouch[low].ts = CP.stageRecent.retouch[d2.name.toLowerCase()].ts = Date.now() - 200000;   /* прошло больше двух минут, а на Диске так и нет */
      await cpScanStages(); await cpCountStageArts();
      return [now, afterScan, [n(d), n(d2), cpStagesFor(d2).retouch]];
    });
    check('отправили на ретушь — под съёмкой и в фильтре видно сразу и после сверки (Диск ещё не показывает папку); через две минуты верим только Диску',
      JSON.stringify(rc) === '[[3,1,true],[3,1,true],[2,0,false]]', JSON.stringify(rc));
    check('папка ретуши не прочиталась с Диска — «03_РЕТУШЬ 2» под съёмкой и фильтр остаются (раньше пропадали), об ошибке сказано; прочиталась — как было',
      JSON.stringify(sc0.slice(0, 5)) === '[true,2,true,"",true]' && JSON.stringify(sc1.slice(0, 5)) === '[true,2,true,"retouch",true]' && /Не прочиталась папка этапа: 03_РЕТУШЬ/.test(sc1[5])
      && JSON.stringify(sc2.slice(0, 5)) === '[true,2,true,"",true]', JSON.stringify([sc0, sc1, sc2]));
    /* 2.0.103: «Сайт» как туда сдают сейчас — дата / буква / номер / съёмка / партия; старые даты читаются один раз и запоминаются */
    {
      const SITE = K + '/04_САЙТ', SH = '2026-11-06_SV_КАТ';
      const D1 = SITE + '/02.10.26/Y/1/' + SH, D2 = SITE + '/03.10.26/U/2/' + SH;
      [SITE + '/02.10.26', SITE + '/02.10.26/Y', SITE + '/02.10.26/Y/1', D1, D1 + '/Y_1', D1 + '/Y_1/74001_модель', D1 + '/Y_1/74009_пустая',
        SITE + '/03.10.26', SITE + '/03.10.26/U', SITE + '/03.10.26/U/2', D2, D2 + '/U_2'].forEach(d => DIRS.add(d));
      FILES.set(D1 + '/Y_1/74001_модель/k1.jpg', Buffer.from('S'.repeat(40)));
      FILES.set(D2 + '/U_2/74002_1.jpg', Buffer.from('S'.repeat(41)));      /* без папки артикула — артикул по имени файла */
      const siteNow = () => page.evaluate(async () => {
        await cpScanStages(); await cpCountStageArts();
        const d = CP.shoots.find(s => s.name === '2026-11-06_SV_КАТ'), low = d.name.toLowerCase(), ph = cpArtPhys(d) || [];
        const closed = cpArchAssess(null, { '74001': true, '74002': true }, (CP.stageArts.site || {})[low] || {}, {});
        const other = cpArchAssess(null, { '74001': true, '74009': true }, (CP.stageArts.site || {})[low] || {}, {});
        const ready = cpArchIsComplete(closed), arch = closed, rejectsUnknownCode = !cpArchIsComplete(other);
        const sf = CP.stageFilter; CP.stageFilter = ''; cpRenderShoots();
        const tile = [...document.querySelectorAll('#cpShelfList .cp-shoot')].find(x => x.dataset.name === d.name);
        const tip = [...(tile ? tile.querySelectorAll('.cp-artbar-leg span[title*="артикулы"]') : [])].map(x => x.title).filter(x => /САЙТ/.test(x) || true).pop() || '';
        CP.stageFilter = sf; cpRenderShoots();
        return { tip, pres: !!(CP.stagePresence.site || {})[low], codes: Object.keys((CP.stageArts.site || {})[low] || {}).sort().join(), paths: ((CP.stagePaths.site || {})[low] || []).length,
          rejectsUnknownCode, site: (ph.find(x => x.key === 'site') || {}).n, retouch: (ph.find(x => x.key === 'retouch') || { n: -9 }).n, arch, ready, cached: Object.keys(JSON.parse(localStorage.getItem(cpSiteOldKey(CP.archive)) || '{}')).length };
      });
      await page.evaluate(() => { CP.siteFreshDates = 0; });   /* обе тестовые даты — «прошлые»: читаются один раз и запоминаются */
      const s1 = await siteNow();
      check('«Сайт» в виде «дата / буква / номер / съёмка / партия» читается: оба артикула на сайте (один — по имени файла), из ретуши они ушли, съёмка «готова к архиву» по самой папке сайта',
        s1.pres && s1.codes === '74001,74002' && s1.paths === 2 && s1.site === 2 && s1.retouch === 0 && s1.ready && s1.rejectsUnknownCode && s1.arch.site === 2 && s1.arch.rest === 0, JSON.stringify(s1));
      check('пустая папка артикула на сайте (74009) сданной не считается; в подсказке у «САЙТ N» — какие артикулы и из каких папок посчитаны',
        !/74009/.test(s1.codes) && /артикулы: 74001, 74002/.test(s1.tip) && /02\.10\.26\/Y\/1\/2026-11-06_SV_КАТ/.test(s1.tip), s1.tip);
      DIRS.add(K + '/03_РЕТУШЬ/2026-10-01_SV_НЕТ_В_ИСХОДНИКАХ');
      DIRS.add(K + '/03_РЕТУШЬ/Без даты');
      const rn = await page.evaluate(async () => {
        await cpScanStages(); await cpCountStageArts();
        const was = CP.stageFilter;
        CP.stageFilter = 'retouch'; cpRenderShoots();
        const names = [...document.querySelectorAll('#cpShelfList .cp-shoot')].map(row => row.dataset.name);
        const row = document.querySelector('#cpShelfList .cp-shoot[data-name="2026-11-06_SV_КАТ"]');
        CP.stageFilter = was; cpRenderShoots();
        return { names, leg: row && row.textContent };
      });
      DIRS.delete(K + '/03_РЕТУШЬ/2026-10-01_SV_НЕТ_В_ИСХОДНИКАХ');
      DIRS.delete(K + '/03_РЕТУШЬ/Без даты');
      check('в ретуши видны сданная съёмка и папка без пары в исходниках',
        rn.names.includes('2026-10-01_SV_НЕТ_В_ИСХОДНИКАХ') && rn.names.includes('Без даты') && /03_РЕТУШЬ: всё сдано/.test(rn.leg || ''), JSON.stringify(rn));
      /* старые даты второй раз с Диска не читаются — взяты из запомненного (списки их папок «не отдаются») */
      LIST_FAIL = /04_САЙТ\/0[23]\.10\.26\//;
      const s2 = await siteNow();
      LIST_FAIL = null;
      await page.evaluate(() => { CP.siteFreshDates = 2; });
      /* 2.0.108: при каждой сверке перечитываются только две самых свежих даты, остальные — из запомненного */
      check('на витрине нет общей очистки сданных артикулов из ретуши', !await page.locator('#cpShelfList [data-cp-rt-clean]').count());
      ['05.11.26', '06.11.26', '07.11.26'].forEach(x => { DIRS.add(SITE + '/' + x); DIRS.add(SITE + '/' + x + '/' + SH); });
      const fr = await page.evaluate(async () => {
        cpSiteOldReset(); await cpScanStages();
        const orig = window.cpListDirs, seen = [];
        window.cpListDirs = p => { seen.push(p.split('/').pop()); return orig(p); };
        await cpScanStages();
        window.cpListDirs = orig;
        return ['05.11.26', '06.11.26', '07.11.26', '02.10.26'].map(x => seen.includes(x));
      });
      ['05.11.26', '06.11.26', '07.11.26'].forEach(x => { DIRS.delete(SITE + '/' + x + '/' + SH); DIRS.delete(SITE + '/' + x); });
      check('сверка «Сайта»: перечитываются только две самых свежих даты (06.11 и 07.11), остальные — из запомненного', JSON.stringify(fr) === '[false,true,true,false]', JSON.stringify(fr));
      check('старые даты «Сайта» запомнены в браузере: при следующей сверке их папки не перечитываются, картина та же', s2.cached >= 2 && s2.codes === '74001,74002' && s2.site === 2 && s2.ready, JSON.stringify(s2));
      [D1 + '/Y_1/74001_модель/k1.jpg', D2 + '/U_2/74002_1.jpg'].forEach(f => FILES.delete(f));
      [...DIRS].filter(d => d.indexOf(SITE + '/02.10.26') === 0 || d.indexOf(SITE + '/03.10.26') === 0).forEach(d => DIRS.delete(d));
      await page.evaluate(async () => { cpSiteOldReset(); await cpScanStages(); await cpCountStageArts(); });
      /* папка съёмки в ретуши с пометкой « +» в конце имени — та же съёмка */
      const PL = K + '/03_РЕТУШЬ/' + SH + ' +';
      [PL, PL + '/74005_модель'].forEach(d => DIRS.add(d));
      FILES.set(PL + '/74005_модель/k5.jpg', Buffer.from('P'.repeat(30)));
      const pl = await page.evaluate(async () => {
        await cpScanStages(); await cpCountStageArts();
        const d = CP.shoots.find(s => s.name === '2026-11-06_SV_КАТ'), low = d.name.toLowerCase();
        return [((CP.stagePaths.retouch || {})[low] || []).length, Object.keys((CP.stageArts.retouch || {})[low] || {}).sort().join(), ((cpArtPhys(d) || []).find(x => x.key === 'retouch') || {}).n];
      });
      FILES.delete(PL + '/74005_модель/k5.jpg'); [PL + '/74005_модель', PL].forEach(d => DIRS.delete(d));
      await page.evaluate(async () => { await cpScanStages(); await cpCountStageArts(); });
      check('папка съёмки в ретуши с « +» в конце имени читается как та же съёмка: её артикулы в счёте', JSON.stringify(pl) === '[2,"74001,74002,74005",3]', JSON.stringify(pl));
      /* 2.0.105: даты лежат ещё и в папке «готово» — внутри папки сайта и отдельной папкой рядом */
      const G1 = SITE + '/готово/06.10.26/Y/1/' + SH, G2 = K + '/ГОТОВО/05.10.26/U/3/' + SH;
      [SITE + '/готово', SITE + '/готово/06.10.26', SITE + '/готово/06.10.26/Y', SITE + '/готово/06.10.26/Y/1', G1, G1 + '/Y_1', G1 + '/Y_1/74001_модель',
        K + '/ГОТОВО', K + '/ГОТОВО/05.10.26', K + '/ГОТОВО/05.10.26/U', K + '/ГОТОВО/05.10.26/U/3', G2, G2 + '/74002_модель'].forEach(d => DIRS.add(d));
      FILES.set(G1 + '/Y_1/74001_модель/g1.jpg', Buffer.from('G'.repeat(31)));
      FILES.set(G2 + '/74002_модель/g2.jpg', Buffer.from('G'.repeat(32)));
      const gt = await page.evaluate(async (k) => {
        const roles = [cpCatRoleOf('ГОТОВО', {}), cpCatRoleOf('04_ГОТОВО', {}), cpCatRoleOf('ПРОЧЕЕ', {})].join();
        const was = CP.settings.siteMore;
        cpCatMerge(CP.settings);   /* 2.0.113: отдельная «ГОТОВО» в siteMore не попадает */
        const more = (CP.settings.siteMore || []).join();
        cpSiteOldReset(); await cpScanStages(); await cpCountStageArts();
        const d = CP.shoots.find(s => s.name === '2026-11-06_SV_КАТ'), low = d.name.toLowerCase();
        const out = [roles, Object.keys((CP.stageArts.site || {})[low] || {}).sort().join(), ((CP.stagePaths.site || {})[low] || []).length, more];
        if (was) CP.settings.siteMore = was; else delete CP.settings.siteMore;
        return out;
      }, K);
      [G1 + '/Y_1/74001_модель/g1.jpg', G2 + '/74002_модель/g2.jpg'].forEach(f => FILES.delete(f));
      [...DIRS].filter(d => d.indexOf(SITE + '/готово') === 0 || d.indexOf(K + '/ГОТОВО') === 0).forEach(d => DIRS.delete(d));
      await page.evaluate(async () => { cpSiteOldReset(); await cpScanStages(); await cpCountStageArts(); });
      const aft = await page.evaluate(async () => {
        let n = 0; cpAfterStages(() => n++);
        const before = n;
        await cpScanStages();
        for (let i = 0; i < 50 && !n; i++) await new Promise(r => setTimeout(r, 50));
        return [before, n, CP.afterStages.length];
      });
      check('2.0.113: архив читается последним — после того, как прочитаны папки этапов и артикулы на них', JSON.stringify(aft) === '[0,1,0]', JSON.stringify(aft));
      check('папки «ГОТОВО» пропускаются и на уровне каталога, и внутри «Сайта»',
        JSON.stringify(gt) === '["skip,skip,skip","",0,""]', JSON.stringify(gt));
      /* 2.0.114: ретушь не ждёт «Сайт» (Маша, 17.11.2026: «исходники появляются моментально, а ретушь по несколько минут») */
      const S114 = SITE + '/17.11.26/Y/1/' + SH;
      [SITE + '/17.11.26', SITE + '/17.11.26/Y', SITE + '/17.11.26/Y/1', S114, S114 + '/Y_1', S114 + '/Y_1/74001_модель'].forEach(d => DIRS.add(d));
      FILES.set(S114 + '/Y_1/74001_модель/s114.jpg', Buffer.from('S'.repeat(33)));
      LIST_SLOW = { re: /04_САЙТ/, ms: 2500 };
      const wave = await page.evaluate(async () => {
        const low = '2026-11-06_sv_кат', arch = CP.archive;
        cpSiteOldReset();
        CP.stageFor = null; CP.stagePresence = {}; CP.stagePaths = {}; CP.stageArts = {}; CP.stageArtsFor = null; CP.stageReadFor = {};
        const t0 = Date.now();
        let done = false, early = null;
        const p = cpScanStages().then(() => { done = true; });
        const p2 = cpScanStages();   /* вторая сверка, пока идёт первая, — ждёт её, а не идёт параллельно */
        while (!done && Date.now() - t0 < 20000) {
          if (!early && CP.stagePresence.retouch && CP.stagePresence.retouch[low] && CP.stageArtsFor === arch && (CP.stageArts.retouch || {})[low]) {
            early = { ms: Date.now() - t0, siteRead: (CP.stageReadFor || {}).site === arch, arts: Object.keys(CP.stageArts.retouch[low]).sort().join(), left: cpArtsLeft(CP.shoots.find(s => s.name.toLowerCase() === low), 'retouch') };
          }
          await new Promise(r => setTimeout(r, 30));
        }
        await p;
        const siteAfter = [(CP.stageReadFor || {}).site === arch, !!((CP.stagePresence.site || {})[low]), Object.keys((CP.stageArts.site || {})[low] || {}).sort().join(), Object.keys((CP.stageArts.retouch || {})[low] || {}).sort().join(),
          cpArtsLeft(CP.shoots.find(s => s.name.toLowerCase() === low), 'retouch')];
        const p2first = await Promise.race([p2.then(() => 'p2'), new Promise(r => setTimeout(() => r('wait'), 50))]);
        await p2;
        return { early, total: Date.now() - t0, siteAfter, p2first };
      });
      LIST_SLOW = null;
      FILES.delete(S114 + '/Y_1/74001_модель/s114.jpg');
      [...DIRS].filter(d => d.indexOf(SITE + '/17.11.26') === 0).forEach(d => DIRS.delete(d));
      await page.evaluate(async () => { cpSiteOldReset(); await cpScanStages(); });
      check('2.0.114: ретушь со счётом артикулов на витрине, пока «Сайт» ещё читается', !!wave.early && !wave.early.siteRead && wave.early.arts === '74001,74002' && wave.early.left === 2 && wave.early.ms < 2000, JSON.stringify(wave));
      check('2.0.114: потом дочитан «Сайт» — его артикулы влились в счёт (74001 ушёл из ретуши), счёт ретуши остался', JSON.stringify(wave.siteAfter) === '[true,true,"74001","74001,74002",1]', JSON.stringify(wave.siteAfter));
      check('2.0.114: сверка, запрошенная во время другой, ждёт её конца (не наслаивается)', wave.p2first === 'wait', JSON.stringify(wave));
    }
    RID_GEN.delete(KRT + '/U_74002_модель/k2.jpg');
    FILES.delete(KSTATE); PROPS.delete(K + '/01_ИСХОДНИКИ/2026-11-06_SV_КАТ');
    await page.click('[data-cp-p="close"]');
    /* 2.0.115 (Маша, 18.11.2026): буквы ретушёров ⇄ имена папок в 03 — сразу, без «Сверить с Диском»; запуск в каталоге */
    {
      const BN = '2026-11-18_SV_МОДЕЛЬ_БУКВЫ', BS = K + '/01_ИСХОДНИКИ/' + BN, BR = K + '/03_РЕТУШЬ/' + BN, SV = K + '/_ContentPulse';
      [BS, BS + '/1', BS + '/1/75001_модель', BS + '/1/75002_модель', BS + '/1/75003_модель'].forEach(d => DIRS.add(d));
      FILES.set(BS + '/1/75001_модель/a.jpg', Buffer.from('A'.repeat(31)));
      FILES.set(BS + '/1/75002_модель/b.jpg', Buffer.from('B'.repeat(32)));
      FILES.set(BS + '/1/75003_модель/c.jpg', Buffer.from('C'.repeat(33)));
      const mv = (from, to) => {
        for (const d of [...DIRS]) if (d === from || d.indexOf(from + '/') === 0) { DIRS.delete(d); DIRS.add(to + d.slice(from.length)); }
        for (const k of [...FILES.keys()]) if (k.indexOf(from + '/') === 0) { FILES.set(to + k.slice(from.length), FILES.get(k)); FILES.delete(k); }
      };
      const rtNow = () => [...DIRS].filter(d => d.indexOf(BR + '/1/') === 0).map(d => d.slice((BR + '/1/').length)).filter(d => d.indexOf('/') === -1).sort().join();
      const tagsOf = code => page.evaluate(c => ((App.cards.find(x => x.cpArticle === c) || {}).tags || []).join('+'), code);
      const until = async (fn, ms) => { for (let i = 0; i < (ms || 6000) / 50 && !fn(); i++) await page.waitForTimeout(50); };
      const openB = async () => {
        await page.evaluate(([pth, n]) => { CP.mirror = null; cpOpenShoot(pth, n); }, [BS, BN]);
        await page.waitForFunction(n => CP.shoot && CP.shoot.name === n && App.cards.filter(c => c.cpArticle).length >= 3, BN, { timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(200);
        await page.waitForFunction(() => CP.shoot && CP.mirror && !CP.mirrorBusy && !CP.rtPushing, null, { timeout: 15000 }).catch(() => {});
      };
      const was = await page.evaluate(() => { const w = { dict: CP.dict, groups: CP.dictGroups, push: CP.rtPushMs, retry: CP.rtRetryMs };
        window.__rt115 = w; CP.dict = cpParseDict('[Ретушёры: один]\nY\nU\nK'); CP.rtPushMs = 30; CP.rtRetryMs = 1; return !!w; });
      const unit = await page.evaluate(() => [cpLetterOf('y', ['Y', 'U']), cpLetterOf('К', ['K', 'Y', 'U']), cpLetterOf('к', ['K']), cpLetterOf('У', ['Y', 'U']), cpLetterOf('У', ['U']), cpLetterOf('K', ['К']),
        cpLetterOf('X', ['Y', 'U']), JSON.stringify(cpLetterSplit('u_74595_модель', ['Y', 'U'])), JSON.stringify(cpLetterSplit('74595_модель', ['Y', 'U'])), JSON.stringify(cpLetterSplit('D_74595_модель', ['Y', 'U']))]);
      check('2.0.115: буква в имени папки — в любом регистре и раскладке: y → Y, русская К → K, латинская K → русская К из словаря; подходят две буквы словаря (русская У при Y и U) — не угадываем',
        was && JSON.stringify(unit) === JSON.stringify(['Y', 'K', 'K', '', 'U', 'К', '', '{"letter":"U","rest":"74595_модель","raw":"u"}', 'null', 'null']), JSON.stringify(unit));
      await openB();
      /* у карточки уже стоит буква — папка в 03 создаётся сразу с буквой */
      await page.evaluate(() => { const c = App.cards.find(x => x.cpArticle === '75001'); cpCardTag(c, 'U', true); CP.checked = {}; CP.checked[c.id] = true; cpBatchStatus('retouch'); });
      await until(() => FILES.has(BR + '/1/U_75001_модель/a.jpg'));
      check('2.0.115: у карточки стоит буква U — на ретушь её папка уходит сразу с буквой: U_75001_модель (папки без буквы рядом нет)',
        FILES.has(BR + '/1/U_75001_модель/a.jpg') && !DIRS.has(BR + '/1/75001_модель'), rtNow());
      /* отправили без буквы, букву поставили следом — папка переименовывается сразу, сверка не нужна */
      await page.evaluate(() => { const c = App.cards.find(x => x.cpArticle === '75002'); CP.checked = {}; CP.checked[c.id] = true; cpBatchStatus('retouch'); });
      await until(() => FILES.has(BR + '/1/75002_модель/b.jpg'));
      await page.waitForTimeout(400);
      await page.evaluate(() => cpCardTag(App.cards.find(x => x.cpArticle === '75002'), 'Y', true));
      await until(() => DIRS.has(BR + '/1/Y_75002_модель'));
      check('2.0.115: отправили на ретушь без буквы, букву Y поставили следом — папка сразу переименована: Y_75002_модель',
        FILES.has(BR + '/1/Y_75002_модель/b.jpg') && !DIRS.has(BR + '/1/75002_модель') && DIRS.has(BR + '/1/U_75001_модель'), rtNow());
      /* на Диске руками: русская строчная «к» — у карточки тег K, как в словаре; папку программа не трогает */
      mv(BR + '/1/Y_75002_модель', BR + '/1/к_75002_модель');
      await page.evaluate(() => cpRtRefresh());   /* то же делает опрос открытой съёмки раз в полторы минуты */
      check('2.0.115: на Диске папку подписали русской строчной «к_75002_модель» — у карточки тег K (как в словаре), папка осталась как подписали',
        await tagsOf('75002') === 'K' && DIRS.has(BR + '/1/к_75002_модель'), JSON.stringify([await tagsOf('75002'), rtNow()]));
      /* съёмку с сохранённым отбором открыли снова — сверка идёт сама (раньше — только у съёмки, открытой впервые) */
      await page.evaluate(() => cpFlushSave());
      await page.evaluate(() => { cpCloseShoot(); cpShowShelf(); });
      mv(BR + '/1/U_75001_модель', BR + '/1/y_75001_модель');
      await openB();
      check('2.0.115: съёмку с отбором открыли снова — сверка прошла сама: буква из имени папки (y_75001_модель) стала тегом Y',
        await tagsOf('75001') === 'Y' && await page.evaluate(() => !!CP.mirror && Object.keys(CP.rtDirs || {}).sort().join() === '75001,75002'), JSON.stringify([await tagsOf('75001'), rtNow()]));
      /* витрина: счёт артикулов в ретуши — с буквами в любом виде и с приставкой не из словаря */
      DIRS.add(BR + '/1/D_75003_модель'); FILES.set(BR + '/1/D_75003_модель/c.jpg', Buffer.from('C'.repeat(33)));
      await page.evaluate(() => cpFlushSave());
      await page.evaluate(() => { cpCloseShoot(); cpShowShelf(); });
      const cnt = await page.evaluate(async n => { await cpLoadShoots(); await cpScanStages(); return JSON.stringify((CP.stageArts.retouch || {})[n.toLowerCase()]); }, BN);
      check('2.0.115: витрина считает папки «y_75001…» и «к_75002…» с буквой как в словаре, а «D_75003…» (буквы D в словаре нет) — тоже папкой артикула, которую забрали',
        cnt === '{"75001":"Y","75002":"K","75003":"D"}', cnt);
      /* запуск: вкладку открыли заново в каталоге — настройки, словарь и структура читаются из служебной папки каталога,
         а не из папки рядом с ним (там их нет) */
      const keepSvc = ['теги.txt', 'настройки.txt'].map(n => [SV + '/' + n, FILES.get(SV + '/' + n)]);
      DIRS.add(SV);
      FILES.set(SV + '/теги.txt', Buffer.from('[Ретушёры: один]\nY\nU\nK\n'));
      FILES.set(SV + '/настройки.txt', Buffer.from((keepSvc[1][1] ? keepSvc[1][1].toString() : '') + '\n# проверка запуска 2.0.115\n'));
      const hidden = [...FILES.keys()].filter(k => k.indexOf('disk:/_ContentPulse/') === 0).map(k => [k, FILES.get(k)]);
      hidden.forEach(([k]) => FILES.delete(k));
      const lg0 = log.length;
      const tb = await ctx.newPage();
      await tb.goto(base);
      await tb.waitForSelector('.cp-shoot', { timeout: 10000 }).catch(() => {});
      await tb.waitForFunction(() => typeof CP.settingsText === 'string' && CP.dict !== undefined && CP.rules, null, { timeout: 8000 }).catch(() => {});
      const boot = await tb.evaluate(() => ({ sd: CP_CONFIG.serviceDir, st: /проверка запуска 2\.0\.115/.test(CP.settingsText || ''), letters: cpRetoucherTags().join(), rules: (CP.rules || []).length }));
      const svc = log.slice(lg0).filter(l => /^GET \/v1\/disk\/resources .*_ContentPulse$/.test(l));
      await tb.close();
      hidden.forEach(([k, v]) => FILES.set(k, v));
      keepSvc.forEach(([k, v]) => { if (v) FILES.set(k, v); else FILES.delete(k); });
      check('2.0.115: вкладку открыли заново в каталоге — настройки, словарь тегов и структура прочитаны из служебной папки каталога (первой читается она)',
        boot.sd === SV && boot.st && boot.letters === 'Y,U,K' && boot.rules > 0 && svc.length > 0 && svc[0].endsWith(SV), JSON.stringify([boot, svc.slice(0, 3)]));
      /* 2.0.116: структура папок (бренд/артикул) — в 04 и на сайте (Маша, 18.11.2026) */
      const struct = await page.evaluate(() => {
        const sh = { path: 'disk:/КАТАЛОГ/01_ИСХОДНИКИ/2026-11-10_N_ПРЕДМЕТКА', name: '2026-11-10_N_ПРЕДМЕТКА' };
        const data = { photos: [{ id: 'q1', disk: sh.path + '/zarina/77110_сумка/a.jpg' }, { id: 'q2', disk: sh.path + '/zarina/77110_сумка/b.jpg' }, { id: 'q3', disk: sh.path + '/befree/77111_сумка/c.jpg' }] };
        const one = { id: 'k1', title: '77110', mode: 'auto', pids: ['q1', 'q2'] }, two = { id: 'k2', title: 'микс', mode: 'auto', pids: ['q1', 'q3'] };
        return [cpRvDirFor(one, 0, data, sh), cpRvDirFor(two, 1, data, sh), cpRvDirFor({ id: 'k3', title: '77112', cpArticleDir: 'befree/77112_сумка' }, 2, data, sh),
          cpSiteShootDir('disk:/КАТАЛОГ/05_САЙТ/18.11.2026/' + sh.name + '/zarina/77110_сумка', sh.name)];
      });
      const lett = await page.evaluate(() => [cpRvLettered('maxmara_оптика/75327_оптика', 'U'), cpRvLettered('maxmara_оптика/Y_75327_оптика', 'U'), cpRvLettered('1/75321', 'U'), cpRvLettered('1/u_75321', 'U')]);
      check('2.0.117: папка артикула в 04 и на сайте — с буквой сдавшего: maxmara_оптика/U_75327_оптика; прежняя буква (Y_, u_) заменяется, а не дописывается',
        JSON.stringify(lett) === JSON.stringify(['maxmara_оптика/U_75327_оптика', 'maxmara_оптика/U_75327_оптика', '1/U_75321', '1/U_75321']), JSON.stringify(lett));
      check('2.0.116: карточка, собранная руками, — в 04 и на сайт папкой своего артикула со структурой: zarina/77110_сумка; кадры из двух артикулов — по названию; папка съёмки на сайте находится по папке карточки',
        JSON.stringify(struct) === JSON.stringify(['zarina/77110_сумка', '02 микс', 'befree/77112_сумка', 'disk:/КАТАЛОГ/05_САЙТ/18.11.2026/2026-11-10_N_ПРЕДМЕТКА']), JSON.stringify(struct));
      /* убрать за собой */
      for (const d of [...DIRS]) if (d === BS || d.indexOf(BS + '/') === 0 || d === BR || d.indexOf(BR + '/') === 0) DIRS.delete(d);
      for (const k of [...FILES.keys()]) if (k.indexOf(BS + '/') === 0 || k.indexOf(BR + '/') === 0) FILES.delete(k);
      PROPS.delete(BS);
      await page.evaluate(async () => { const w = window.__rt115; CP.dict = w.dict; CP.dictGroups = w.groups; CP.rtPushMs = w.push; CP.rtRetryMs = w.retry; CP.rtDirs = null; CP.stageRecent = {}; await cpLoadShoots(); await cpScanStages(); });
    }
    /* 02_ОТБОР (Маша, 09.11): «только отбор» или «все файлы съёмки», с видео / без видео */
    {
      const CLIP = K + '/01_ИСХОДНИКИ/2026-11-06_SV_КАТ/clip.mov';
      FILES.set(CLIP, Buffer.from('V'.repeat(70)));
      await page.click('[data-cp-stage="approval"]');
      await page.click('#cpShelfList .cp-shoot[data-name="2026-11-06_SV_КАТ"]');
      await page.waitForFunction(() => CP.sel && !CP.sel.loading && !!document.querySelector('#cpPanel [data-cp-stdl]'));
      check('панель «Отбор» не подтягивает видео из исходников', /Здесь файлов: 1/.test(await page.textContent('#cpPanel')) && !await page.locator('#cpPanel [data-cp-smedia="video"]').count());
      const zb = new Set(ZIPS.keys());
      await page.click('#cpPanel [data-cp-stdl]');
      for (let i = 0; i < 80 && ![...ZIPS.keys()].some(k => !zb.has(k)); i++) await page.waitForTimeout(100);
      const zv = [...ZIPS.entries()].filter(([k]) => !zb.has(k)).flatMap(([, v]) => v);
      check('скачивание из 02 берёт только файлы папки 02', zv.length === 1 && /\/k1\.jpg$/.test(zv[0]), JSON.stringify(zv));
      FILES.delete(CLIP);
      await page.click('[data-cp-p="close"]');
      await page.click('[data-cp-stage="retouch"]');
    }
    /* удалили папку съёмки из этапа на Диске — при следующей сверке (сама, раз в 45 с) съёмка из фильтра пропадает */
    DIRS.delete(K + '/02_ОТБОР/2026-11-06_SV_КАТ'); FILES.delete(K + '/02_ОТБОР/2026-11-06_SV_КАТ/k1.jpg');
    await page.evaluate(() => cpScanStages());
    await page.waitForFunction(() => /02_ОТБОР\s*0/.test(document.getElementById('cpStages').textContent), null, { timeout: 5000 }).catch(() => {});
    check('удалили папку съёмки из 02_ОТБОР на Диске — из фильтра пропала (по папкам, не по отметкам программы)', /02_ОТБОР\s*0/.test(await page.textContent('#cpStages')), await page.textContent('#cpStages'));
    await page.click('[data-cp-stage=""]');
    await page.click('#cpGear');
    check('каталог: в шестерёнке — папки и что они значат, отдельные поля этапов скрыты', await page.evaluate(() =>
      document.querySelectorAll('#cpCatBox [data-cp-cat]').length === 6 && document.querySelector('[data-cp-cat="ПРОЧЕЕ"]').value === 'не показывать'
      && document.querySelector('[data-cp-cat="00_АРХИВ"]').value === 'не показывать' && getComputedStyle(document.getElementById('cpRetouchInput')).display === 'none' || !document.getElementById('cpRetouchInput').offsetParent));
    const miss = await page.textContent('#cpCatMissing');
    check('каталог: «нет 04_ОТРЕТУШИРОВАНО; 04_САЙТ → 05_САЙТ» — на витрине, сама ничего не делает', /нет: 04_ОТРЕТУШИРОВАНО/.test(miss) && /04_САЙТ → 05_САЙТ/.test(miss) && !DIRS.has(K + '/04_ОТРЕТУШИРОВАНО') && DIRS.has(K + '/04_САЙТ'), miss);
    page.once('dialog', d => d.accept());
    await page.click('#cpCatBox [data-cp-cat-make]');
    await page.waitForFunction(() => document.querySelector('[data-cp-stage="review"]') && !document.getElementById('cpCatMissing'), null, { timeout: 10000 }).catch(() => {});
    check('«Исправить папки»: 04_ОТРЕТУШИРОВАНО создана, 04_САЙТ → 05_САЙТ со всем, что внутри; фильтры по новым именам',
      DIRS.has(K + '/04_ОТРЕТУШИРОВАНО') && DIRS.has(K + '/05_САЙТ') && !DIRS.has(K + '/04_САЙТ') && FILES.has(K + '/05_САЙТ/01.11/s.jpg')
      && /04_ОТРЕТУШИРОВАНО/.test(await page.textContent('#cpStages')) && /05_САЙТ/.test(await page.textContent('#cpStages'))
      && await page.evaluate(k => CP.settings.site === k + '/05_САЙТ' && CP.settings.retouched === k + '/04_ОТРЕТУШИРОВАНО', K), JSON.stringify([MOVED.slice(-2), await page.textContent('#cpStages')]));
    /* 00_АРХИВ включили как исходники: строка в настройках, его съёмки на витрине */
    await page.selectOption('[data-cp-cat="00_АРХИВ"]', 'исходники');
    await page.waitForFunction(() => CP.shoots && CP.shoots.some(s => s.name === '2026-11-01_SV_ПРЕДМЕТКА') && CP.shoots.some(s => s.name === '2026-11-06_SV_КАТ'), null, { timeout: 10000 }).catch(() => {});
    const setTxt = (FILES.get(K + '/_ContentPulse/настройки.txt') || '').toString();
    check('00_АРХИВ = «исходники»: строка в настройках, его съёмки на витрине', /^этап 00_АРХИВ = исходники$/m.test(setTxt)
      && await page.evaluate(() => CP.shoots.some(s => s.name === '2026-11-01_SV_ПРЕДМЕТКА')), setTxt.slice(-120));
    await page.selectOption('[data-cp-cat="00_АРХИВ"]', 'архив');
    await page.waitForFunction(() => CP.shoots && !CP.shoots.some(s => s.name === '2026-11-01_SV_ПРЕДМЕТКА'), null, { timeout: 10000 }).catch(() => {});
    check('снова «архив» — съёмок архива среди исходников нет', await page.evaluate(() => !CP.shoots.some(s => s.name === '2026-11-01_SV_ПРЕДМЕТКА')));
    /* «Сайт» (Маша, 09.11): плитки дат — «важна дата и что в эту дату сдано»; «скачано» — по папке артикула,
       по умолчанию качается всё за дату, галочкой — пропустить уже скачанное */
    {
      const today = await page.evaluate(() => cpToday());
      const S5 = K + '/05_САЙТ', A = '2026-11-06_SV_КАТ', B = '2026-11-07_SV_КАТ2', D2 = S5 + '/2026-10-20';
      [K + '/01_ИСХОДНИКИ/' + B, S5 + '/' + today, S5 + '/' + today + '/' + A, S5 + '/' + today + '/' + A + '/74001', D2, D2 + '/' + B, D2 + '/' + B + '/75001', D2 + '/' + B + '/75002'].forEach(d => DIRS.add(d));
      FILES.set(K + '/01_ИСХОДНИКИ/' + B + '/b1.jpg', Buffer.from('B'.repeat(40)));
      FILES.set(S5 + '/' + today + '/' + A + '/74001/k1.jpg', Buffer.from('R'.repeat(50)));
      FILES.set(D2 + '/' + B + '/75001/b1.jpg', Buffer.from('R'.repeat(45)));
      FILES.set(D2 + '/' + B + '/75002/b2.jpg', Buffer.from('R'.repeat(46)));
      if (await page.isVisible('#cpArchiveInput')) await page.keyboard.press('Escape');
      await page.click('#cpShelfRefresh');
      await page.waitForFunction(b => CP.shoots && CP.shoots.some(s => s.name === b), B, { timeout: 10000 }).catch(() => {});
      await page.click('[data-cp-stage="site"]');
      const tiles = () => page.evaluate(() => [...document.querySelectorAll('#cpShelfList [data-cp-date]')].map(b => b.getAttribute('data-cp-date').split('/').pop()));
      const chips = () => page.evaluate(() => [...document.querySelectorAll('[data-cp-site-sub]')].map(b => b.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
      const tileTxt = d => page.evaluate(d => { const b = [...document.querySelectorAll('#cpShelfList [data-cp-date]')].find(x => x.getAttribute('data-cp-date').endsWith('/' + d)); return b ? b.textContent : ''; }, d);
      await page.waitForFunction(() => document.querySelectorAll('#cpShelfList [data-cp-date]').length >= 3 && !/читаю/.test(document.getElementById('cpShelfList').textContent), null, { timeout: 10000 }).catch(() => {});
      const t0 = await tiles(), c0 = await chips();
      check('«Сайт»: плитки дат, свежие сверху (сегодня, 01.11, 2026-10-20); чипы «Все даты 3 · Не скачано 3 · Ближайшие даты 1»', JSON.stringify(t0) === JSON.stringify([today, '01.11', '2026-10-20'])
        && /Все даты 3/.test(c0) && /Не скачано 3/.test(c0) && /Ближайшие даты \(7 дней\) 1/.test(c0), JSON.stringify([t0, c0]));
      const tt = await tileTxt('2026-10-20');
      check('в плитке даты — съёмки, артикулы, «не скачано 2 из 2»', /20\.10\.2026/.test(tt) && tt.indexOf(B) !== -1 && /артикулов 2/.test(tt) && /не скачано 2 из 2/.test(tt), tt);
      check('на вкладке «05_САЙТ» — число дат', /05_САЙТ\s*3/.test(await page.textContent('#cpStages')), await page.textContent('#cpStages'));
      await page.screenshot({ path: path.join(ROOT, 'tests', 'shot-site.png') });
      await page.click('[data-cp-site-sub="recent"]');
      check('«Ближайшие даты» — только то, что пришло за 7 дней', JSON.stringify(await tiles()) === JSON.stringify([today]), JSON.stringify(await tiles()));
      await page.click('[data-cp-site-sub=""]');
      /* выбрали дату — справа съёмка → артикулы, «не скачано»; «Скачать всё за 20.10.2026» */
      await page.click('#cpShelfList [data-cp-date$="/2026-10-20"]');
      await page.waitForFunction(() => /75002/.test((document.getElementById('cpPanel') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
      const p1 = await page.textContent('#cpPanel');
      check('панель даты: съёмка → артикулы 75001, 75002 «не скачано», кнопка «Скачать всё за 20.10.2026 · 2»', p1.indexOf(B) !== -1 && /75001/.test(p1) && /75002/.test(p1) && /не скачано/.test(p1)
        && /Скачать всё за 20\.10\.2026 · 2/.test(p1) && !/пропустить уже скачанное/.test(p1), p1.slice(0, 500));
      const zb = new Set(ZIPS.keys());
      await page.click('[data-cp-site-dl]');
      for (let i = 0; i < 80 && !((PROPS.get(D2 + '/' + B + '/75002') || {}).cp_dl); i++) await page.waitForTimeout(100);
      const z1 = [...ZIPS.entries()].filter(([k]) => !zb.has(k)).flatMap(([, v]) => v);
      check('скачали дату: в архиве съёмка/артикул/файл; метка «скачано» на каждой папке артикула на Диске (кто)', z1.length === 2 && z1.some(n => n.endsWith('/' + B + '/75001/b1.jpg'))
        && (PROPS.get(D2 + '/' + B + '/75001') || {}).cp_dl_by === 'Маша' && !!(PROPS.get(D2 + '/' + B + '/75002') || {}).cp_dl, JSON.stringify([z1, PROPS.get(D2 + '/' + B + '/75001')]));
      await page.waitForFunction(() => /всё скачано/.test(([...document.querySelectorAll('#cpShelfList [data-cp-date]')].find(x => x.getAttribute('data-cp-date').endsWith('/2026-10-20')) || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
      check('плитка даты — «всё скачано · когда · кто», в панели у артикулов «скачано»', /всё скачано[^]*Маша/.test(await tileTxt('2026-10-20')) && /скачано \d/.test(await page.textContent('#cpPanel')), await tileTxt('2026-10-20'));
      /* в ту же дату приехал новый артикул — он «не скачано»; с галочкой качается только он */
      DIRS.add(D2 + '/' + B + '/75003'); FILES.set(D2 + '/' + B + '/75003/b3.jpg', Buffer.from('R'.repeat(47)));
      await page.click('#cpShelfRefresh');
      await page.click('[data-cp-stage="site"]').catch(() => {});
      await page.waitForFunction(() => /не скачано 1 из 3/.test(([...document.querySelectorAll('#cpShelfList [data-cp-date]')].find(x => x.getAttribute('data-cp-date').endsWith('/2026-10-20')) || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
      check('новый артикул в той же дате — «не скачано 1 из 3» (метки читаются с Диска)', /не скачано 1 из 3/.test(await tileTxt('2026-10-20')), await tileTxt('2026-10-20'));
      await page.click('#cpShelfList [data-cp-date$="/2026-10-20"]');
      await page.waitForFunction(() => /75003/.test((document.getElementById('cpPanel') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
      check('по умолчанию качается всё за дату (3), галочка «пропустить уже скачанное (2)»', /Скачать всё за 20\.10\.2026 · 3/.test(await page.textContent('#cpPanel')) && /пропустить уже скачанное \(2\)/.test(await page.textContent('#cpPanel')), await page.textContent('#cpPanel'));
      await page.check('[data-cp-site-skip]');
      check('галочка — «Скачать нескачанное · 1»', /Скачать нескачанное · 1/.test(await page.textContent('[data-cp-site-dl]')), await page.textContent('[data-cp-site-dl]'));
      const zb2 = new Set(ZIPS.keys());
      await page.click('[data-cp-site-dl]');
      for (let i = 0; i < 80 && !((PROPS.get(D2 + '/' + B + '/75003') || {}).cp_dl); i++) await page.waitForTimeout(100);
      const z2 = [...ZIPS.entries()].filter(([k]) => !zb2.has(k)).flatMap(([, v]) => v);
      check('скачалось только новое: 75003', z2.length === 1 && z2[0].endsWith('/75003/b3.jpg'), JSON.stringify(z2));
      await page.click('[data-cp-p="close"]').catch(() => {});
      await page.click('[data-cp-site-sub="new"]');
      check('«Не скачано» — дат, где всё скачано, нет', JSON.stringify(await tiles()) === JSON.stringify([today, '01.11']), JSON.stringify([await tiles(), await chips()]));
      await page.click('[data-cp-site-sub=""]');
      await page.click('[data-cp-stage=""]');
      /* 2.0.107: перенос в архив оборвался (до 2.0.106) — часть в архиве, часть в исходниках: «Доперенести в архив» */
      if (!global.__split107) {
        global.__split107 = true;
        const SN = '2026-11-05_SV_РАЗОРВАНА', SRC = K + '/01_ИСХОДНИКИ/' + SN, DST = K + '/00_АРХИВ/' + SN;
        [SRC, SRC + '/1', SRC + '/2', DST, DST + '/1'].forEach(x => DIRS.add(x));
        FILES.set(DST + '/1/a.jpg', Buffer.from('A1')); FILES.set(SRC + '/1/a.jpg', Buffer.from('A1'));      /* та же копия — лишняя */
        FILES.set(SRC + '/1/b.jpg', Buffer.from('B1'));                                                       /* не доехал */
        FILES.set(SRC + '/2/c.jpg', Buffer.from('C1'));                                                       /* папка не доехала */
        FILES.set(DST + '/1/d.jpg', Buffer.from('D1')); FILES.set(SRC + '/1/d.jpg', Buffer.from('D2'));      /* разные — не трогаем */
        await page.evaluate(() => cpLoadShoots());
        await page.waitForFunction(n => !![...document.querySelectorAll('#cpShelfList .cp-shoot')].find(b => b.dataset.name === n && /перенос в архив не закончен/.test(b.textContent)), SN, { timeout: 8000 }).catch(() => {});
        const badge = await page.evaluate(n => !![...document.querySelectorAll('#cpShelfList .cp-shoot')].find(b => b.dataset.name === n && /перенос в архив не закончен/.test(b.textContent)), SN);
        await page.evaluate(n => { const d = CP.shoots.find(s => s.name === n); cpSelectShoot(d.path, d.name, d.modified); }, SN);
        await page.waitForSelector('#cpPanel [data-cp-arch-finish]', { timeout: 8000 }).catch(() => {});
        const noGo = await page.evaluate(() => !document.querySelector('#cpPanel [data-cp-arch-go]'));
        page.once('dialog', d => d.accept());
        await page.evaluate(() => document.querySelector('#cpPanel [data-cp-arch-finish]').click());
        for (let i = 0; i < 60 && !FILES.has(DST + '/2/c.jpg'); i++) await page.waitForTimeout(100);
        await page.waitForFunction(() => /Доперенесено в архив/.test(document.getElementById('cbToast').textContent), null, { timeout: 8000 }).catch(() => {});
        const toast = await page.evaluate(() => document.getElementById('cbToast').textContent);
        check('разорванная съёмка (часть в архиве, часть в исходниках): на витрине «перенос в архив не закончен», вместо «В архив» — «Доперенести в архив»', badge && noGo);
        check('«Доперенести»: недоехавшее — в архив, та же копия — в Корзину, разные файлы с одним именем не тронуты и названы',
          FILES.get(DST + '/1/b.jpg') + '' === 'B1' && FILES.get(DST + '/2/c.jpg') + '' === 'C1' && !FILES.has(SRC + '/1/a.jpg') && TRASHED.includes(SRC + '/1/a.jpg')
          && FILES.get(DST + '/1/d.jpg') + '' === 'D1' && FILES.get(SRC + '/1/d.jpg') + '' === 'D2' && /Доперенесено в архив: 2, лишних копий в Корзину: 1/.test(toast) && /d\.jpg/.test(toast), toast);
        FILES.delete(SRC + '/1/d.jpg');
        page.once('dialog', d => d.accept());
        await page.evaluate(n => { const d = CP.shoots.find(s => s.name === n); if (d) { cpSelectShoot(d.path, d.name, d.modified); } }, SN);
        await page.waitForSelector('#cpPanel [data-cp-arch-finish]', { timeout: 8000 }).catch(() => {});
        await page.evaluate(() => { const b = document.querySelector('#cpPanel [data-cp-arch-finish]'); if (b) b.click(); });
        for (let i = 0; i < 60 && DIRS.has(SRC); i++) await page.waitForTimeout(100);
        check('в исходниках не осталось файлов — пустая папка съёмки уходит в Корзину', !DIRS.has(SRC) && TRASHED.includes(SRC), TRASHED.slice(-3).join(', '));
        for (const k of [...FILES.keys()]) if (k.indexOf(DST + '/') === 0 || k.indexOf(SRC + '/') === 0) FILES.delete(k);
        for (const d of [...DIRS]) if (d === DST || d.indexOf(DST + '/') === 0 || d === SRC || d.indexOf(SRC + '/') === 0) DIRS.delete(d);
        await page.evaluate(() => { CP.archShoots = null; return cpLoadShoots(); });
      }
      if (!(await page.isVisible('#cpArchiveInput'))) await page.click('#cpGear');
    }
    /* разбор кода 09.11, пункт 3: в каталоге нет папки этапа — предупреждение и ничего, без старых путей */
    {
      const r = await page.evaluate(() => {
        var keep = Object.assign({}, CP.settings), out = {}, t = document.getElementById('cbToast');
        delete CP.settings.retouched; delete CP.settings.retouch; delete CP.settings.approve;
        var d = CP.shoots[0];
        t.textContent = ''; cpAcceptOpen(d.path, d.name);
        out.accept = t.textContent; out.acceptOpen = !!document.querySelector('#cpAccept.cp-open');
        t.textContent = ''; cpRvApprove([]); out.approve = t.textContent;
        t.textContent = ''; cpDoAction('retouch', ['нет-такого'], null); out.retouch = t.textContent;
        t.textContent = ''; cpDoAction('approval', ['нет-такого'], null); out.approval = t.textContent;
        try { cpRetouchBase(d.path, d.name); out.base = 'нет ошибки'; } catch (e) { out.base = e.message; }
        CP.settings = keep;
        out.siteOk = cpCatStageMissing('site') === false;
        return out;
      });
      check('каталог без 04: «Сдать» не открывает старую приёмку — предупреждение', /04_ОТРЕТУШИРОВАНО/.test(r.accept) && !r.acceptOpen && /Исправить папки/.test(r.accept), JSON.stringify(r));
      check('каталог без 04: «Согласовать ретушь» не копирует в старый «Сайт/дата/буква_номер»', /04_ОТРЕТУШИРОВАНО/.test(r.approve), r.approve);
      check('каталог без 03 и 02: «На ретушь» и «На согласование» — предупреждение до статуса', /03_РЕТУШЬ/.test(r.retouch) && /02_ОТБОР/.test(r.approval) && !/Нет кадров/.test(r.retouch + r.approval), JSON.stringify(r));
      check('каталог без 03: путь ретуши — ошибка, а не <съёмка>/Ретушь в исходниках', /нет папки ретуши/.test(r.base) && r.siteOk, r.base);
    }
    /* 00_АРХИВ (Маша, 09.11): «готова к архиву», «В архив» переносит съёмку целиком, фильтр архива — по клику */
    {
      await page.evaluate(() => { CP.stageFilter = ''; CP.archShoots = null; return cpLoadShoots(); });
      await page.waitForFunction(() => CP.settings && CP.settings.archive && CP.shoots && CP.shoots.some(s => s.name === '2026-11-06_SV_КАТ'), null, { timeout: 8000 }).catch(() => {});
      const a0 = await page.evaluate(() => ({ arch: CP.settings.archive, chip: !!document.querySelector('#cpStages [data-cp-stage="archive"]'), loaded: !!CP.archShoots }));
      check('каталог: 00_АРХИВ — роль «архив», фильтр последним, при запуске не читается', a0.arch === 'disk:/КАТАЛОГ/00_АРХИВ' && a0.chip && !a0.loaded, JSON.stringify(a0));
      await page.evaluate(() => document.querySelector('#cpStages [data-cp-stage="archive"]').click());
      await page.waitForFunction(() => [...document.querySelectorAll('#cpShelfList .cp-shoot')].some(b => b.dataset.name === '2026-11-01_SV_ПРЕДМЕТКА'), null, { timeout: 8000 }).catch(() => {});
      check('фильтр 00_АРХИВ по клику — съёмки архива', await page.evaluate(() => [...document.querySelectorAll('#cpShelfList .cp-shoot')].map(b => b.dataset.name).join() === '2026-11-01_SV_ПРЕДМЕТКА'),
        await page.textContent('#cpShelfList'));
      await page.evaluate(() => document.querySelector('#cpStages [data-cp-stage=""]').click());
      const SR = await page.evaluate(() => CP.settings.site);
      const AN = '2026-11-06_SV_КАТ', AP = K + '/02_ОТБОР/' + AN, AS = SR + '/02.11.26/Y/1/' + AN, AB = K + '/00_АРХИВ/_БРАК/' + AN;
      const source = K + '/01_ИСХОДНИКИ/' + AN, retouch = K + '/03_РЕТУШЬ/' + AN;
      [AP, AP + '/74001', SR + '/02.11.26', SR + '/02.11.26/Y', SR + '/02.11.26/Y/1', AS, AS + '/Y_1', K + '/00_АРХИВ/_БРАК', AB,
        source + '/74001_модель', source + '/74002_модель', source + '/74009_модель', AB + '/74009_модель'].forEach(x => DIRS.add(x));
      FILES.set(AP + '/74001/k1.jpg', Buffer.from('a1'));
      FILES.set(AS + '/Y_1/74001_1.jpg', Buffer.from('s1'));
      FILES.set(AS + '/Y_1/74002_1.jpg', Buffer.from('s2'));
      FILES.set(AB + '/74009_модель/k9.jpg', Buffer.from('b1'));
      FILES.set(source + '/74001_модель/k1.jpg', Buffer.from('a1'));
      FILES.set(source + '/74002_модель/k2.jpg', Buffer.from('a2'));
      FILES.set(source + '/74009_модель/k9.jpg', Buffer.from('b1'));
      await page.evaluate(() => {
        CP.rules = (CP.rules || []).concat([{ name: 'Каталог', match: ['_СВ_КАТ', '_SV_КАТ'], roles: ['артикул'], codeRe: /^(\d{5})(?!\d)/ }]);
      });
      FILES.set(source + '/_contentpulse.json', Buffer.from(JSON.stringify({ app: 'cardboard', version: 3, name: AN,
        nextId: 1, photos: [], cards: [], containers: [], templates: [], meta: { cp: {} } })));
      /* Состав съёмки берём с Диска. Брак положен вручную. */
      const rtWas = [...DIRS].filter(x => x.indexOf(K + '/03_РЕТУШЬ/' + AN) === 0).length;
      await page.evaluate(async () => { cpSiteOldReset(); await cpScanStages(); });
      await page.evaluate(() => { var d = CP.shoots.find(s => s.name === '2026-11-06_SV_КАТ'); cpSelectShoot(d.path, d.name, d.modified); });
      await page.waitForSelector('#cpPanel [data-cp-arch-go]', { timeout: 15000 }).catch(async error => {
        console.log('Готовность к архиву:', await page.evaluate(async () => {
          const d = CP.shoots.find(x => x.name === '2026-11-06_SV_КАТ');
          return { type: cpShootType(d.name), stages: cpArchStagePaths('site', d.name), result: await cpArchVerify(d, true), candidate: d.cpArchCheck };
        }));
        throw error;
      });
      check('все артикулы на сайте или в браке — «Можно в архив»', /Можно в архив/.test(await page.locator('#cpShelfList .cp-shoot[data-name="' + AN + '"]').textContent()));
      let dlg = '';
      page.once('dialog', d => { dlg = d.message(); d.accept(); });
      await page.evaluate(() => document.querySelector('#cpPanel [data-cp-arch-go]').click());
      for (let i = 0; i < 60 && !DIRS.has(K + '/00_АРХИВ/2026-11-06_SV_КАТ'); i++) await page.waitForTimeout(100);
      await page.waitForFunction(() => CP.shoots && !CP.shoots.some(s => s.name === '2026-11-06_SV_КАТ'), null, { timeout: 8000 }).catch(() => {});
      check('«В архив»: съёмка целиком в 00_АРХИВ (с отбором), из исходников ушла, с витрины тоже',
        DIRS.has(K + '/00_АРХИВ/2026-11-06_SV_КАТ') && FILES.has(K + '/00_АРХИВ/2026-11-06_SV_КАТ/k1.jpg') && !DIRS.has(K + '/01_ИСХОДНИКИ/2026-11-06_SV_КАТ')
        && /На сайте: 2 · В браке: 1/.test(dlg) && await page.evaluate(() => !CP.shoots.some(s => s.name === '2026-11-06_SV_КАТ')), dlg);
      const archiveDir = K + '/00_АРХИВ/' + AN;
      for (let i = 0; i < 60 && !FILES.has(archiveDir + '/Брак/74009_модель/k9.jpg'); i++) await page.waitForTimeout(100);
      check('архив сохраняет исходники, готовое и брак; ретушь ждёт отдельной команды',
        FILES.has(archiveDir + '/Готово/02.11.26_Y_1/Y_1/74001_1.jpg') && FILES.has(AS + '/Y_1/74001_1.jpg')
        && FILES.has(archiveDir + '/Брак/74009_модель/k9.jpg') && !DIRS.has(AB) && DIRS.has(AP) && rtWas > 0 && DIRS.has(retouch));
      await page.evaluate(async () => { await cpScanStages(); document.querySelector('#cpStages [data-cp-stage="archive"]').click(); });
      await page.locator('#cpShelfList .cp-shoot[data-name="' + AN + '"]').click();
      await page.locator('#cpPanel [data-cp-rt-clean]').click();
      await page.waitForFunction(() => !_cpArchivingRetouch);
      check('после закрытия исходников ручная архивация 03 сохраняет архив и сайт',
        !DIRS.has(retouch) && !TRASHED.includes(retouch) && DIRS.has(K + '/03_РЕТУШЬ/Готово/' + AN)
        && DIRS.has(archiveDir) && FILES.has(AS + '/Y_1/74001_1.jpg'), MOVED.slice(-2).join());
      await page.evaluate(() => { CP.stageFilter = ''; cpRenderShoots(); });
      /* 2.0.107: перенос в архив оборвался (до 2.0.106) — часть в архиве, часть в исходниках: «Доперенести в архив» */
      if (!global.__split107) {
        global.__split107 = true;
        const SN = '2026-11-05_SV_РАЗОРВАНА', SRC = K + '/01_ИСХОДНИКИ/' + SN, DST = K + '/00_АРХИВ/' + SN;
        [SRC, SRC + '/1', SRC + '/2', DST, DST + '/1'].forEach(x => DIRS.add(x));
        FILES.set(DST + '/1/a.jpg', Buffer.from('A1')); FILES.set(SRC + '/1/a.jpg', Buffer.from('A1'));      /* та же копия — лишняя */
        FILES.set(SRC + '/1/b.jpg', Buffer.from('B1'));                                                       /* не доехал */
        FILES.set(SRC + '/2/c.jpg', Buffer.from('C1'));                                                       /* папка не доехала */
        FILES.set(DST + '/1/d.jpg', Buffer.from('D1')); FILES.set(SRC + '/1/d.jpg', Buffer.from('D2'));      /* разные — не трогаем */
        await page.evaluate(() => cpLoadShoots());
        await page.waitForFunction(n => !![...document.querySelectorAll('#cpShelfList .cp-shoot')].find(b => b.dataset.name === n && /перенос в архив не закончен/.test(b.textContent)), SN, { timeout: 8000 }).catch(() => {});
        const badge = await page.evaluate(n => !![...document.querySelectorAll('#cpShelfList .cp-shoot')].find(b => b.dataset.name === n && /перенос в архив не закончен/.test(b.textContent)), SN);
        await page.evaluate(n => { const d = CP.shoots.find(s => s.name === n); cpSelectShoot(d.path, d.name, d.modified); }, SN);
        await page.waitForSelector('#cpPanel [data-cp-arch-finish]', { timeout: 8000 }).catch(() => {});
        const noGo = await page.evaluate(() => !document.querySelector('#cpPanel [data-cp-arch-go]'));
        page.once('dialog', d => d.accept());
        await page.evaluate(() => document.querySelector('#cpPanel [data-cp-arch-finish]').click());
        for (let i = 0; i < 60 && !FILES.has(DST + '/2/c.jpg'); i++) await page.waitForTimeout(100);
        await page.waitForFunction(() => /Доперенесено в архив/.test(document.getElementById('cbToast').textContent), null, { timeout: 8000 }).catch(() => {});
        const toast = await page.evaluate(() => document.getElementById('cbToast').textContent);
        check('разорванная съёмка (часть в архиве, часть в исходниках): на витрине «перенос в архив не закончен», вместо «В архив» — «Доперенести в архив»', badge && noGo);
        check('«Доперенести»: недоехавшее — в архив, та же копия — в Корзину, разные файлы с одним именем не тронуты и названы',
          FILES.get(DST + '/1/b.jpg') + '' === 'B1' && FILES.get(DST + '/2/c.jpg') + '' === 'C1' && !FILES.has(SRC + '/1/a.jpg') && TRASHED.includes(SRC + '/1/a.jpg')
          && FILES.get(DST + '/1/d.jpg') + '' === 'D1' && FILES.get(SRC + '/1/d.jpg') + '' === 'D2' && /Доперенесено в архив: 2, лишних копий в Корзину: 1/.test(toast) && /d\.jpg/.test(toast), toast);
        FILES.delete(SRC + '/1/d.jpg');
        page.once('dialog', d => d.accept());
        await page.evaluate(n => { const d = CP.shoots.find(s => s.name === n); if (d) { cpSelectShoot(d.path, d.name, d.modified); } }, SN);
        await page.waitForSelector('#cpPanel [data-cp-arch-finish]', { timeout: 8000 }).catch(() => {});
        await page.evaluate(() => { const b = document.querySelector('#cpPanel [data-cp-arch-finish]'); if (b) b.click(); });
        for (let i = 0; i < 60 && DIRS.has(SRC); i++) await page.waitForTimeout(100);
        check('в исходниках не осталось файлов — пустая папка съёмки уходит в Корзину', !DIRS.has(SRC) && TRASHED.includes(SRC), TRASHED.slice(-3).join(', '));
        for (const k of [...FILES.keys()]) if (k.indexOf(DST + '/') === 0 || k.indexOf(SRC + '/') === 0) FILES.delete(k);
        for (const d of [...DIRS]) if (d === DST || d.indexOf(DST + '/') === 0 || d === SRC || d.indexOf(SRC + '/') === 0) DIRS.delete(d);
        await page.evaluate(() => { CP.archShoots = null; return cpLoadShoots(); });
      }
      if (!(await page.isVisible('#cpArchiveInput'))) await page.click('#cpGear');
    }
    /* несколько папок (Маша, 09.11): соседний каталог находится сам, переключение — в один клик; добавить руками — общий список */
    {
      ['disk:/ИМИДЖ', 'disk:/ИМИДЖ/01_ИСХОДНИКИ', 'disk:/ИМИДЖ/01_ИСХОДНИКИ/2026-11-08_IMG_ЗОЛОТО', 'disk:/Отделы', 'disk:/Отделы/ПРЕДМЕТКА_ИМИДЖ', 'disk:/Отделы/ПРЕДМЕТКА_ИМИДЖ/01_ИСХОДНИКИ'].forEach(d => DIRS.add(d));
      FILES.set('disk:/ИМИДЖ/01_ИСХОДНИКИ/2026-11-08_IMG_ЗОЛОТО/g1.jpg', Buffer.from('G'.repeat(40)));
      await page.evaluate(() => { CP.catsFound = null; return cpLoadShoots(); });
      await page.waitForFunction(() => !!document.querySelector('#cpCats option[value="disk:/ИМИДЖ"]'), null, { timeout: 8000 }).catch(() => {});
      check('переключатель папок: соседний каталог ИМИДЖ найден сам (рядом, внутри этапы), «Архив» — нет', await page.evaluate(() =>
        !!document.querySelector('#cpCats option[value="disk:/ИМИДЖ"]') && !document.querySelector('#cpCats option[value="disk:/Архив"]')
        && document.querySelector('#cpCats select').value === 'disk:/КАТАЛОГ'), await page.evaluate(() => (document.getElementById('cpCats') || {}).innerHTML || ''));
      const pickCat = async v => { await page.waitForFunction(x => !!document.querySelector('#cpCats option[value="' + x + '"]'), v, { timeout: 8000 }).catch(() => {});
        await page.evaluate(x => { const sel = document.querySelector('#cpCats select'); sel.value = x; sel.dispatchEvent(new Event('change', { bubbles: true })); }, v); };
      await pickCat('disk:/ИМИДЖ');
      await page.waitForFunction(() => CP.archive === 'disk:/ИМИДЖ' && CP.shoots && CP.shoots.some(s => s.name === '2026-11-08_IMG_ЗОЛОТО'), null, { timeout: 10000 }).catch(() => {});
      check('выбрали ИМИДЖ — его съёмки и его служебная папка', await page.evaluate(() => CP.archive === 'disk:/ИМИДЖ' && CP.shoots.some(s => s.name === '2026-11-08_IMG_ЗОЛОТО')
        && CP_CONFIG.serviceDir === 'disk:/ИМИДЖ/_ContentPulse'), await page.evaluate(() => JSON.stringify([CP.archive, CP_CONFIG.serviceDir])));
      await page.waitForFunction(() => !!document.querySelector('#cpCats option[value="disk:/КАТАЛОГ"]'), null, { timeout: 8000 }).catch(() => {});
      await pickCat('disk:/КАТАЛОГ');
      await page.waitForFunction(() => CP.archive === 'disk:/КАТАЛОГ' && CP.catalogList, null, { timeout: 10000 }).catch(() => {});
      await page.waitForFunction(() => !!document.querySelector('#cpCats option[value="+"]'), null, { timeout: 8000 }).catch(() => {});
      page.once('dialog', d => d.accept('disk:/Отделы/ПРЕДМЕТКА_ИМИДЖ'));
      await pickCat('+');
      for (let i = 0; i < 60 && !/ещё папки = disk:\/Отделы\/ПРЕДМЕТКА_ИМИДЖ/.test((FILES.get('disk:/КАТАЛОГ/_ContentPulse/настройки.txt') || '').toString()); i++) await page.waitForTimeout(100);
      for (let i = 0; i < 40 && !FILES.has('disk:/Отделы/ПРЕДМЕТКА_ИМИДЖ/_ContentPulse/настройки.txt'); i++) await page.waitForTimeout(100);
      check('«+ Добавить папку»: в настройках обеих папок «ещё папки», в переключателе — новая', /ещё папки = disk:\/Отделы\/ПРЕДМЕТКА_ИМИДЖ/.test((FILES.get('disk:/КАТАЛОГ/_ContentPulse/настройки.txt') || '').toString())
        && /ещё папки = disk:\/КАТАЛОГ/.test((FILES.get('disk:/Отделы/ПРЕДМЕТКА_ИМИДЖ/_ContentPulse/настройки.txt') || '').toString())
        && await page.evaluate(() => !!document.querySelector('#cpCats option[value="disk:/Отделы/ПРЕДМЕТКА_ИМИДЖ"]')), (FILES.get('disk:/КАТАЛОГ/_ContentPulse/настройки.txt') || '').toString().slice(-160));
      /* 2.0.107: перенос в архив оборвался (до 2.0.106) — часть в архиве, часть в исходниках: «Доперенести в архив» */
      if (!global.__split107) {
        global.__split107 = true;
        const SN = '2026-11-05_SV_РАЗОРВАНА', SRC = K + '/01_ИСХОДНИКИ/' + SN, DST = K + '/00_АРХИВ/' + SN;
        [SRC, SRC + '/1', SRC + '/2', DST, DST + '/1'].forEach(x => DIRS.add(x));
        FILES.set(DST + '/1/a.jpg', Buffer.from('A1')); FILES.set(SRC + '/1/a.jpg', Buffer.from('A1'));      /* та же копия — лишняя */
        FILES.set(SRC + '/1/b.jpg', Buffer.from('B1'));                                                       /* не доехал */
        FILES.set(SRC + '/2/c.jpg', Buffer.from('C1'));                                                       /* папка не доехала */
        FILES.set(DST + '/1/d.jpg', Buffer.from('D1')); FILES.set(SRC + '/1/d.jpg', Buffer.from('D2'));      /* разные — не трогаем */
        await page.evaluate(() => cpLoadShoots());
        await page.waitForFunction(n => !![...document.querySelectorAll('#cpShelfList .cp-shoot')].find(b => b.dataset.name === n && /перенос в архив не закончен/.test(b.textContent)), SN, { timeout: 8000 }).catch(() => {});
        const badge = await page.evaluate(n => !![...document.querySelectorAll('#cpShelfList .cp-shoot')].find(b => b.dataset.name === n && /перенос в архив не закончен/.test(b.textContent)), SN);
        await page.evaluate(n => { const d = CP.shoots.find(s => s.name === n); cpSelectShoot(d.path, d.name, d.modified); }, SN);
        await page.waitForSelector('#cpPanel [data-cp-arch-finish]', { timeout: 8000 }).catch(() => {});
        const noGo = await page.evaluate(() => !document.querySelector('#cpPanel [data-cp-arch-go]'));
        page.once('dialog', d => d.accept());
        await page.evaluate(() => document.querySelector('#cpPanel [data-cp-arch-finish]').click());
        for (let i = 0; i < 60 && !FILES.has(DST + '/2/c.jpg'); i++) await page.waitForTimeout(100);
        await page.waitForFunction(() => /Доперенесено в архив/.test(document.getElementById('cbToast').textContent), null, { timeout: 8000 }).catch(() => {});
        const toast = await page.evaluate(() => document.getElementById('cbToast').textContent);
        check('разорванная съёмка (часть в архиве, часть в исходниках): на витрине «перенос в архив не закончен», вместо «В архив» — «Доперенести в архив»', badge && noGo);
        check('«Доперенести»: недоехавшее — в архив, та же копия — в Корзину, разные файлы с одним именем не тронуты и названы',
          FILES.get(DST + '/1/b.jpg') + '' === 'B1' && FILES.get(DST + '/2/c.jpg') + '' === 'C1' && !FILES.has(SRC + '/1/a.jpg') && TRASHED.includes(SRC + '/1/a.jpg')
          && FILES.get(DST + '/1/d.jpg') + '' === 'D1' && FILES.get(SRC + '/1/d.jpg') + '' === 'D2' && /Доперенесено в архив: 2, лишних копий в Корзину: 1/.test(toast) && /d\.jpg/.test(toast), toast);
        FILES.delete(SRC + '/1/d.jpg');
        page.once('dialog', d => d.accept());
        await page.evaluate(n => { const d = CP.shoots.find(s => s.name === n); if (d) { cpSelectShoot(d.path, d.name, d.modified); } }, SN);
        await page.waitForSelector('#cpPanel [data-cp-arch-finish]', { timeout: 8000 }).catch(() => {});
        await page.evaluate(() => { const b = document.querySelector('#cpPanel [data-cp-arch-finish]'); if (b) b.click(); });
        for (let i = 0; i < 60 && DIRS.has(SRC); i++) await page.waitForTimeout(100);
        check('в исходниках не осталось файлов — пустая папка съёмки уходит в Корзину', !DIRS.has(SRC) && TRASHED.includes(SRC), TRASHED.slice(-3).join(', '));
        for (const k of [...FILES.keys()]) if (k.indexOf(DST + '/') === 0 || k.indexOf(SRC + '/') === 0) FILES.delete(k);
        for (const d of [...DIRS]) if (d === DST || d.indexOf(DST + '/') === 0 || d === SRC || d.indexOf(SRC + '/') === 0) DIRS.delete(d);
        await page.evaluate(() => { CP.archShoots = null; return cpLoadShoots(); });
      }
      if (!(await page.isVisible('#cpArchiveInput'))) await page.click('#cpGear');
    }
    await page.screenshot({ path: path.join(ROOT, 'tests', 'shot-catalog.png') });
    await page.fill('#cpArchiveInput', 'Архив');
    await page.click('#cpArchiveApply');
    await page.waitForFunction(() => CP_CONFIG.serviceDir === 'disk:/_ContentPulse' && !CP.catalogList, null, { timeout: 8000 }).catch(() => {});
    check('обычный архив снова — не каталог', await page.evaluate(() => CP_CONFIG.serviceDir === 'disk:/_ContentPulse' && !document.getElementById('cpSettings').classList.contains('cp-cat')));
    await page.keyboard.press('Escape');
  }

  /* загрузка в исходники (Маша, 09.11): папкой, как на Диск; «…_2» — часть той же съёмки; сначала кадры, потом видео */
  {
    await page.evaluate(() => { CP.stageFilter = ''; CP.srcVia = 'disk'; cpRenderShoots(); });
    check('исходники: сверху полоска «Загрузить съёмку»', /Загрузить съёмку/.test(await page.textContent('#cpSrcDrop').catch(() => '')));
    /* перетащили отдельный файл — окно открылось, файл без папки съёмки не загрузится */
    await page.evaluate(() => {
      const dt = new DataTransfer(); dt.items.add(new File(['x'], 'x.jpg', { type: 'image/jpeg' }));
      document.getElementById('cpSrcDrop').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => /без папки съёмки не загрузятся \(1\)/.test((document.getElementById('cpSrcUp') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    check('перетащили файл без папки — окно «Загрузить в Архив», «без папки съёмки не загрузятся (1)», в галерею не попал', /Загрузить в Архив/.test(await page.textContent('#cpSrcUp'))
      && /без папки съёмки не загрузятся \(1\)/.test(await page.textContent('#cpSrcUp')) && await page.evaluate(() => !App.photos.some(p => p.name === 'x.jpg')), await page.textContent('#cpSrcUp'));
    /* новая съёмка папкой: кадры, потом видео */
    const NEW = '2026-11-09_SV_НОВАЯ', up0 = UPLOADS.length;
    await page.evaluate(n => {
      CP.srcUp.files = []; CP.srcUp.plan = null;
      cpSrcAdd([[n + '/видео/v.mp4', 'V'.repeat(90)], [n + '/1/a.jpg', 'A'.repeat(30)], [n + '/1/74001/b.jpg', 'B'.repeat(31)], [n + '/.DS_Store', 'x']]
        .map(x => ({ file: new File([x[1]], x[0].split('/').pop()), rel: x[0] })));
    }, NEW);
    await page.waitForFunction(() => /кадров 2/.test((document.getElementById('cpSrcUp') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    const pl = await page.textContent('#cpSrcUp');
    await page.screenshot({ path: path.join(ROOT, 'tests', 'shot-srcup.png') });
    check('новая папка — «новая съёмка», кадров 2, видео 1 (после кадров), мусор не считается', /новая съёмка/.test(pl) && /кадров 2/.test(pl) && /видео 1 · .*после кадров/.test(pl) && /Файлов: 3/.test(pl), pl);
    await page.click('[data-cp-su="go"]');
    await page.waitForFunction(() => /Загружено файлов: 3/.test((document.getElementById('cpSrcUp') || {}).textContent || ''), null, { timeout: 10000 }).catch(() => {});
    const order = UPLOADS.slice(up0);
    check('залито в Архив/<съёмка>/… со структурой, видео — последним', FILES.has('disk:/Архив/' + NEW + '/1/74001/b.jpg') && FILES.has('disk:/Архив/' + NEW + '/видео/v.mp4')
      && order.length === 3 && /v\.mp4$/.test(order[2]) && !order.some(p => /DS_Store/.test(p)), JSON.stringify(order));
    await page.waitForFunction(n => CP.shoots && CP.shoots.some(s => s.name === n), NEW, { timeout: 8000 }).catch(() => {});
    check('новая съёмка сразу на витрине', await page.evaluate(n => CP.shoots.some(s => s.name === n), NEW));
    await page.click('[data-cp-su="close"]');
    /* «LM-1043_2» — часть LM-1043: добавляется в её папки; тот же файл — пропуск, то же имя с другим размером — рядом «_2» */
    const bBefore = FILES.get('disk:/Архив/LM-1043/b.jpg').toString();
    await page.evaluate(() => {
      cpSrcOpen(null);
      cpSrcAdd([['LM-1043_2/part2/e.jpg', 'E'.repeat(20)], ['LM-1043_2/a.jpg', 'A'.repeat(100)], ['LM-1043_2/b.jpg', 'Q'.repeat(77)]]
        .map(x => ({ file: new File([x[1]], x[0].split('/').pop()), rel: x[0] })));
    });
    await page.waitForFunction(() => /часть съёмки/.test((document.getElementById('cpSrcUp') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    const pp = await page.textContent('#cpSrcUp');
    check('«LM-1043_2» — часть съёмки LM-1043: тот же файл — пропуск, другой с тем же именем — рядом «_2»', /LM-1043/.test(pp) && /часть съёмки \(из «LM-1043_2»\)/.test(pp)
      && /пропущу: 1/.test(pp) && /рядом с «_2»: 1/.test(pp) && /Файлов: 2/.test(pp), pp);
    await page.click('[data-cp-su="go"]');
    await page.waitForFunction(() => /Загружено файлов: 2/.test((document.getElementById('cpSrcUp') || {}).textContent || ''), null, { timeout: 10000 }).catch(() => {});
    check('догружено в LM-1043 по структуре: part2/e.jpg, b_2.jpg; исходник b.jpg не тронут', FILES.has('disk:/Архив/LM-1043/part2/e.jpg') && FILES.has('disk:/Архив/LM-1043/b_2.jpg')
      && FILES.get('disk:/Архив/LM-1043/b.jpg').toString() === bBefore && !FILES.has('disk:/Архив/LM-1043_2/a.jpg'), JSON.stringify(UPLOADS.slice(-3)));
    await page.click('[data-cp-su="close"]');
    /* «Догрузить» в панели съёмки: папка «видео» — в эту съёмку, как есть */
    await page.click('#cpShelfList .cp-shoot[data-name="LM-2001"]');
    await page.waitForSelector('#cpPanel [data-cp-srcup]', { timeout: 8000 }).catch(() => {});
    await page.click('#cpPanel [data-cp-srcup]');
    await page.evaluate(() => cpSrcAdd([{ file: new File(['C'.repeat(55)], 'clip2.mov'), rel: 'видео/clip2.mov' }]));
    await page.waitForFunction(() => /догрузка/.test((document.getElementById('cpSrcUp') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    check('«Догрузить» в панели съёмки: окно «Догрузить в съёмку · LM-2001», видео 1', /Догрузить в съёмку · LM-2001/.test(await page.textContent('#cpSrcUp')) && /видео 1/.test(await page.textContent('#cpSrcUp')), await page.textContent('#cpSrcUp'));
    await page.click('[data-cp-su="go"]');
    for (let i = 0; i < 60 && !FILES.has('disk:/Архив/LM-2001/видео/clip2.mov'); i++) await page.waitForTimeout(100);
    check('догружено: LM-2001/видео/clip2.mov', FILES.has('disk:/Архив/LM-2001/видео/clip2.mov'));
    await page.click('[data-cp-su="close"]');
    await page.click('[data-cp-p="close"]').catch(() => {});
  }

  /* загрузка через Облако (Маша, 09.11: Облако 38 МБ/с против 8 у Диска): в бакет в 4 потока (большие — кусками),
     Диск забирает сам по ссылке; «всё в Облаке» — компьютер можно выключать; витрина доследит */
  {
    await page.evaluate(() => { CP.srcVia = ''; });
    const CS = '2026-11-09_SV_ОБЛАКО', put0 = SPEED_PUTS.length;
    CLOUD_FETCH_FAIL.add('disk:/Архив/' + CS + '/1/b.jpg');   /* первый раз Диск не забрал — попросит ещё раз */
    await page.evaluate(n => {
      cpSrcOpen(null);
      cpSrcAdd([[n + '/видео/big.mp4', 'V'.repeat(250)], [n + '/1/a.jpg', 'A'.repeat(60)], [n + '/1/b.jpg', 'B'.repeat(70)]]
        .map(x => ({ file: new File([x[1]], x[0].split('/').pop()), rel: x[0] })));
    }, CS);
    await page.waitForFunction(() => /кадров 2/.test((document.getElementById('cpSrcUp') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    check('выбора способа нет — сами через Облако; в окне про выключенный компьютер', await page.evaluate(() =>
      !document.querySelector('#cpSrcUp [data-cp-su^="via"]') && CP.srcUp.via === 'cloud' && /компьютер можно выключать/.test(document.getElementById('cpSrcUp').textContent)));
    await page.click('[data-cp-su="go"]');
    await page.waitForFunction(() => /Всё в Облаке: файлов 3/.test((document.getElementById('cpSrcUp') || {}).textContent || ''), null, { timeout: 10000 }).catch(() => {});
    const puts = SPEED_PUTS.slice(put0);
    check('«Всё в Облаке»: кадры, потом видео (большое — кусками)', /Всё в Облаке: файлов 3[^]*[Кк]омпьютер можно выключать/.test(await page.textContent('#cpSrcUp'))
      && puts.length === 5 && /#\d$/.test(puts[2]) && /#\d$/.test(puts[4]) && !/#/.test(puts[0]) && !/#/.test(puts[1]), JSON.stringify(puts));
    await page.waitForFunction(() => /Загрузка завершена:/.test((document.getElementById('cpSrcUp') || {}).textContent || ''), null, { timeout: 20000 }).catch(() => {});
    for (let i = 0; i < 30 && !REMOVED.some(p => /_в_пути\/.+\.json$/.test(p)); i++) await page.waitForTimeout(100);
    check('Диск забрал всё сам (видео собрано из кусков), не забранный с первого раза — попросил ещё раз; «в пути» удалено',
      String(FILES.get('disk:/Архив/' + CS + '/видео/big.mp4') || '') === 'V'.repeat(250) && String(FILES.get('disk:/Архив/' + CS + '/1/b.jpg') || '') === 'B'.repeat(70)
      && CLOUD_FETCH.filter(p => /\/1\/b\.jpg$/.test(p)).length === 2 && /Загрузка завершена: 3 из 3/.test(await page.textContent('#cpSrcUp'))
      && REMOVED.some(p => /_в_пути\/.+\.json$/.test(p)), JSON.stringify([CLOUD_FETCH, REMOVED, await page.textContent('#cpSrcUp')]));
    await page.click('[data-cp-su="close"]');
    /* 2.0.100: кусок не взялся и с четырёх попыток — файл догружается отдельным проходом в конце, без сообщения */
    {
      const CS2 = '2026-11-10_SV_ПОВТОР';
      CLOUD_PUT_FAIL = { re: /^BBBB/, n: 5 };
      await page.evaluate(n => {
        CP.upRetryMs = 10; CP.upRedoWaitMs = 30;
        cpSrcOpen(null);
        cpSrcAdd([[n + '/1/a.jpg', 'A'.repeat(61)], [n + '/1/b.jpg', 'B'.repeat(71)]].map(x => ({ file: new File([x[1]], x[0].split('/').pop()), rel: x[0] })));
      }, CS2);
      await page.waitForFunction(() => /кадров 2/.test((document.getElementById('cpSrcUp') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
      await page.click('[data-cp-su="go"]');
      await page.waitForFunction(() => /Всё в Облаке: файлов \d/.test((document.getElementById('cpSrcUp') || {}).textContent || ''), null, { timeout: 15000 }).catch(() => {});
      const txt2 = await page.textContent('#cpSrcUp');
      await page.waitForFunction(() => /Загрузка завершена:/.test((document.getElementById('cpSrcUp') || {}).textContent || ''), null, { timeout: 20000 }).catch(() => {});
      check('загрузка в Облако: файл не взялся пять раз подряд — догружен отдельным проходом, «не загрузилось» не пишется, файл на Диске',
        /Всё в Облаке: файлов 2/.test(txt2) && !/не загрузилось/.test(txt2) && CLOUD_PUT_FAIL.n === 0 && String(FILES.get('disk:/Архив/' + CS2 + '/1/b.jpg') || '') === 'B'.repeat(71), txt2.slice(0, 400));
      CLOUD_PUT_FAIL = null;
      await page.evaluate(() => { CP.upRetryMs = 1500; CP.upRedoWaitMs = 5000; });
      await page.click('[data-cp-su="close"]');
      /* «не удалось», а файл на Диске лежит — отметка снимается сама; просьбы Диску — с паузами и до 12 раз */
      const SD0 = await page.evaluate(() => CP_CONFIG.serviceDir), MAN2 = SD0 + '/_в_пути/test2.json';
      DIRS.add(SD0 + '/_в_пути');
      FILES.set(MAN2, Buffer.from(JSON.stringify({ ts: new Date().toISOString(), items: [{ path: 'disk:/Архив/' + CS2 + '/1/a.jpg', key: 'exports/x/0', size: 61, op: '', st: 'lost', tries: 3 }] })));
      const rm0 = REMOVED.length;
      await page.evaluate(() => cpTransitScan());
      for (let i = 0; i < 40 && !REMOVED.slice(rm0).some(p => /test2\.json$/.test(p)); i++) await page.waitForTimeout(100);
      check('«не доехало до Диска», а файл на Диске есть — отметка снимается сама при сверке', REMOVED.slice(rm0).some(p => /test2\.json$/.test(p))
        && await page.evaluate(n => !Object.keys(CP.transit).some(k => k.indexOf(n) !== -1 && CP.transit[k].lost.length), CS2), JSON.stringify(REMOVED.slice(rm0)));
      const sp = await page.evaluate(async () => {
        const meta = CPDisk.meta, up = CPDisk.proxyCloudUp, asked = [];
        CPDisk.meta = () => Promise.reject({ status: 404 });
        CPDisk.proxyCloudUp = (b) => { asked.push(b.items.map(x => x.path).join()); return Promise.resolve({ results: b.items.map(() => ({ status: 'failed' })) }); };
        const now = Date.now();
        const early = [{ path: 'disk:/a', key: 'k', size: 1, op: '', st: 'retry', tries: 2, at: now }];
        const due = [{ path: 'disk:/b', key: 'k', size: 1, op: '', st: 'retry', tries: 2, at: now - 60000 }];
        const last = [{ path: 'disk:/c', key: 'k', size: 1, op: '', st: 'retry', tries: 12, at: now - 600000 }];
        const old = [{ path: 'disk:/d', key: 'k', size: 1, op: '', st: 'retry', tries: 1 }];
        const r = [await cpTransitCheck(early), await cpTransitCheck(due), await cpTransitCheck(last), await cpTransitCheck(old, new Date(now - 3 * 86400000).toISOString())];
        CPDisk.meta = meta; CPDisk.proxyCloudUp = up;
        return { left: r, st: [early[0].st, due[0].st + ':' + due[0].tries, last[0].st, old[0].st], asked };
      });
      check('Диск просим забрать файл не три раза подряд, а до 12 раз с растущей паузой; «не удалось» — только после этого или когда копии в Облаке уже нет',
        JSON.stringify(sp.left) === '[1,1,0,0]' && JSON.stringify(sp.st) === '["retry","retry:3","lost","lost"]' && JSON.stringify(sp.asked) === '["disk:/b"]', JSON.stringify(sp));
    }
    /* компьютер выключили, пока Диск забирал: при открытии витрина сверяет «в пути» и доводит до конца */
    const SD = await page.evaluate(() => CP_CONFIG.serviceDir), MAN = SD + '/_в_пути/test.json', KEY = 'exports/in_test/0', LATE = 'disk:/Архив/' + CS + '/1/late.jpg';
    SPEED_OBJ.set(KEY, Buffer.from('L'.repeat(33)));
    DIRS.add(SD + '/_в_пути');
    /* время записи — «час назад»: старше CP.transitKeepMs (2,5 суток) запись уже считается потерянной */
    FILES.set(MAN, Buffer.from(JSON.stringify({ ts: new Date(Date.now() - 3600000).toISOString(), items: [{ path: LATE, key: KEY, size: 33, op: '', st: 'retry', tries: 1 }] })));
    await page.evaluate(() => cpTransitScan());
    await page.waitForFunction(() => /На Диске: 0 из 1/.test(document.getElementById('cpShelfList').textContent), null, { timeout: 5000 }).catch(() => {});
    check('витрина: «На Диске: 0 из 1» у съёмки; Диск снова попросили забрать', /На Диске: 0 из 1/.test(await page.textContent('#cpShelfList')) && CLOUD_FETCH.includes(LATE), JSON.stringify(CLOUD_FETCH.slice(-2)));
    await page.waitForTimeout(500);
    await page.evaluate(() => cpTransitScan());
    for (let i = 0; i < 30 && FILES.has(MAN); i++) await page.waitForTimeout(100);
    check('следующая сверка: загрузка завершена, запись «в пути» удалена', !FILES.has(MAN) && String(FILES.get(LATE) || '') === 'L'.repeat(33) && /Загрузка завершена: 1 из 1/.test(await page.textContent('#cpShelfList')),
      JSON.stringify([FILES.has(MAN), await page.textContent('#cpShelfList')]));
    {
      const GOOD = 'disk:/Архив/' + CS + '/1/a.jpg', PENDING = 'disk:/Архив/' + CS + '/1/ещё.jpg';
      const op = 'old-pending', href = API + '/operations/' + op, before = CLOUD_FETCH.length;
      OPS.set(op, 'in-progress');
      FILES.set(PENDING, Buffer.from('Z'.repeat(10)));
      FILES.set(MAN, Buffer.from(JSON.stringify({ ts: new Date().toISOString(), items: [
        { path: GOOD, size: 60, op: href, st: 'going', tries: 1 },
        { path: PENDING, size: 33, op: href, st: 'going', tries: 1 },
      ] })));
      const tile = page.locator('#cpShelfList .cp-shoot[data-name="' + CS + '"]');
      await page.evaluate(() => cpTransitScan());
      check('витрина считает полный файл при «in-progress» и показывает путь ещё не подтверждённого файла',
        (await tile.textContent()).includes('На Диске: 1 из 2 · ждём подтверждения: 1/ещё.jpg') && FILES.has(MAN));
      FILES.set(PENDING, Buffer.from('Z'.repeat(33)));
      await page.evaluate(() => cpTransitScan());
      check('при прежнем «in-progress» оба файла подтверждены по размеру, повторной загрузки нет',
        (await tile.textContent()).includes('Загрузка завершена: 2 из 2') && !FILES.has(MAN) && OPS.get(op) === 'in-progress' && CLOUD_FETCH.length === before);
    }
    /* разбор 10.11: файл, который Диск так и не забрал («не удалось»), не забывается */
    {
      const MAN2 = SD + '/_в_пути/lost.json', LOSTF = 'disk:/Архив/' + CS + '/1/lost.jpg';
      FILES.set(MAN2, Buffer.from(JSON.stringify({ ts: new Date(Date.now() - 3600000).toISOString(), items: [{ path: LOSTF, key: 'exports/in_test/9', size: 44, op: '', st: 'lost', tries: 3 }] })));
      await page.evaluate(() => cpTransitScan());
      await page.waitForFunction(() => /не доехало до Диска: 1/.test(document.getElementById('cpShelfList').textContent), null, { timeout: 5000 }).catch(() => {});
      check('файл не доехал до Диска — запись «в пути» остаётся, у съёмки на витрине «не доехало: 1» с именем файла', FILES.has(MAN2) && /не доехало до Диска: 1.*lost\.jpg/.test(await page.textContent('#cpShelfList')),
        JSON.stringify([FILES.has(MAN2), (await page.textContent('#cpShelfList')).slice(0, 300)]));
      /* 2.0.101: длинное имя файла не вылезает за край плитки съёмки — строка переносится, «убрать отметку» внутри плитки */
      const fit = await page.evaluate(() => {
        const el = document.querySelector('#cpShelfList .cp-transit-lost'), row = el.closest('.cp-shoot'), a = el.querySelector('[data-cp-transit-clear]');
        const names = Array.from({ length: 3 }, (x, k) => 'ОченьДлинноеИмяФайлаКотороеНеВлезаетВОднуСтроку_' + k + '.jpg').join(', ');
        el.firstChild.textContent = 'не доехало до Диска: 3 — загрузите ещё раз: ' + names;
        const r = row.getBoundingClientRect(), e = el.getBoundingClientRect(), l = a.getBoundingClientRect();
        return { in: e.right <= r.right + 1 && l.right <= r.right + 1 && l.bottom <= r.bottom + 1, lines: Math.round(e.height / parseFloat(getComputedStyle(el).lineHeight)), ws: getComputedStyle(el).whiteSpace };
      });
      check('строка «не доехало до Диска» с длинными именами переносится и не вылезает за плитку съёмки, «убрать отметку» — внутри плитки', fit.in && fit.lines >= 2 && fit.ws === 'normal', JSON.stringify(fit));
      await page.evaluate(() => cpRenderShoots());
      page.once('dialog', d => d.accept());
      await page.evaluate(() => document.querySelector('[data-cp-transit-clear]').click());
      for (let i = 0; i < 30 && FILES.has(MAN2); i++) await page.waitForTimeout(100);
      await page.waitForTimeout(300);
      check('«убрать отметку» — запись «в пути» удалена, метки на витрине нет', !FILES.has(MAN2) && !/не доехало/.test(await page.textContent('#cpShelfList')));
    }
    /* Облако не взялось — сами грузим напрямую на Диск, без вопросов */
    CLOUD_START_FAIL = true;
    await page.evaluate(() => { CP.srcVia = ''; cpSrcOpen(null); cpSrcAdd([{ file: new File(['F'.repeat(40)], 'f.jpg'), rel: '2026-11-09_SV_ЗАПАС/f.jpg' }]); });
    await page.waitForFunction(() => /кадров 1/.test((document.getElementById('cpSrcUp') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    await page.click('[data-cp-su="go"]');
    await page.waitForFunction(() => /Загружено файлов: 1/.test((document.getElementById('cpSrcUp') || {}).textContent || ''), null, { timeout: 10000 }).catch(() => {});
    check('Облако недоступно — загрузилось напрямую на Диск', UPLOADS.includes('disk:/Архив/2026-11-09_SV_ЗАПАС/f.jpg') && /Загружено файлов: 1/.test(await page.textContent('#cpSrcUp')), await page.textContent('#cpSrcUp'));
    CLOUD_START_FAIL = false;
    await page.click('[data-cp-su="close"]');
    await page.evaluate(() => { CP.srcVia = 'disk'; });
  }

  /* проверка скорости (Маша, 09.11): по очереди Диск 1 и 4 потока, Облако 4 и 8; итог — сколько займут 15 ГБ */
  {
    await page.evaluate(() => { CP.speedMs = 1200; CP.speedChunk = 256 * 1024; });
    await page.click('#cpGear');
    await page.click('#cpSpeed');
    check('шестерёнка → «Проверить скорость загрузки»: окно с четырьмя проверками', /Диск, 1 поток[^]*Диск, 4 потока[^]*Облако, 4 потока[^]*Облако, 8 потоков/.test(await page.textContent('#cpSpeedBox')));
    const tr0 = TRASHED.length;
    await page.click('[data-cp-sp="go"]');
    await page.waitForFunction(() => !!document.querySelector('#cpSpeedBox .cp-speed-note'), null, { timeout: 20000 }).catch(() => {});
    const rows = await page.evaluate(() => [...document.querySelector('#cpSpeedBox .cp-speed').rows].slice(1).map(tr => [...tr.cells].map(td => td.textContent.trim())));
    check('по очереди все четыре: МБ/с, Мбит/с, «15 ГБ займут ≈ N мин»; вывод', rows.length === 4 && rows.every(r => r.length === 4 && +r[1] > 0 && /≈ \d+ мин/.test(r[3]))
      && /Облако|Диск/.test(await page.textContent('#cpSpeedBox .cp-speed-note')), JSON.stringify(rows) + ' ' + await page.textContent('#cpSpeedBox'));
    for (let i = 0; i < 30 && !TRASHED.slice(tr0).some(p => /_проверка_скорости_/.test(p)); i++) await page.waitForTimeout(100);
    check('пробные файлы: на Диске — во временной папке, потом в Корзину; в Облаке — по подписанным ссылкам', UPLOADS.some(p => /_проверка_скорости_\d+\/\d+\.bin$/.test(p))
      && TRASHED.slice(tr0).some(p => /_проверка_скорости_/.test(p)) && SPEED_PUTS.length > 0, JSON.stringify([TRASHED.slice(tr0), SPEED_PUTS.length]));
    /* «давай такой же тест на скачивание» */
    const dlBefore = SPEED_GETS.length;
    await page.click('[data-cp-sp="dl"]');
    await page.waitForFunction(() => document.querySelectorAll('#cpSpeedBox .cp-speed-note').length >= 2, null, { timeout: 25000 }).catch(() => {});
    const drows = await page.evaluate(() => [...document.querySelectorAll('#cpSpeedBox .cp-speed')][1] ? [...[...document.querySelectorAll('#cpSpeedBox .cp-speed')][1].rows].slice(1).map(tr => [...tr.cells].map(td => td.textContent.trim())) : []);
    check('скачивание: по очереди из Облака 1, 4 и 8 потоков; «15 ГБ скачаются за ≈ N мин»; вывод', drows.length === 3 && drows.every(r => r.length === 4 && +r[1] > 0 && /≈ \d+ мин/.test(r[3]))
      && SPEED_GETS.length > dlBefore, JSON.stringify(drows) + ' ' + (await page.textContent('#cpSpeedBox')).slice(0, 800));
    await page.click('[data-cp-sp="close"]');
  }

  /* вышла новая версия: плашка «Обновить» — страница с ?v=<версия>, мимо кэша Safari */
  {
    const real = await page.evaluate(() => CP_VERSION);
    const got = await page.evaluate(() => { CP_VERSION = '2.0.1'; return cpCheckUpdate(); });
    const txt = await page.textContent('#cpUpdate').catch(() => '');
    check('новая версия на сервере — плашка «Вышла версия … Обновить»', got === real && /Вышла версия/.test(txt) && txt.indexOf(real) !== -1, txt);
    await page.click('[data-cp-upd="later"]');
    await page.evaluate(v => { CP_VERSION = v; }, real);
    check('та же версия — плашки нет', await page.evaluate(() => cpCheckUpdate().then(v => v === null && !document.getElementById('cpUpdate'))));
  }

  check('загрузки архивов уходят без Referer', DOWNLOADS_REFERER.length === 0, DOWNLOADS_REFERER.join(' | '));
  check('без ошибок JS на странице', errors.length === 0, errors.join(' | '));
  await page.screenshot({ path: path.join(ROOT, 'tests', 'shot-shoot.png') });
  await page.evaluate(() => cpShowShelf());
  await page.waitForSelector('.cp-shoot');
  await page.screenshot({ path: path.join(ROOT, 'tests', 'shot-shelf.png') });

  /* ---------- разбор кода 10.11.2026 (аудит 2.0.84) ---------- */
  {
    const t = await ctx.newPage();
    const terr = [];
    t.on('pageerror', e => terr.push(e.message));
    await t.goto(base);
    await t.waitForSelector('.cp-shoot', { timeout: 8000 });
    /* A2: при склейке версий пропадала запись о копии в _БРАК (поле brak не было в списке склейки) */
    const mg = await t.evaluate(() => {
      const mk = (cp) => ({ cards: [], containers: [], templates: [], photos: [], nextId: 5, meta: { cp } });
      const b = mk({ status: {}, brak: {}, events: [], note: 'было' });
      const l = mk({ status: { p1: { s: 'reshoot' } }, brak: { p1: 'disk:/К/00_АРХИВ/_БРАК/с/1/a.jpg' }, novoe: { x1: 1 }, events: [], note: 'стало' });
      const r = mk({ status: {}, brak: { p9: 'disk:/К/00_АРХИВ/_БРАК/с/1/z.jpg' }, likes: { p2: { by: 'B' } }, novoe: { x2: 2 }, events: [], note: 'было' });
      const m = cpMerge3(b, l, r).meta.cp;
      return { brak: m.brak, likes: m.likes, novoe: m.novoe, note: m.note, st: m.status, q: m.q, rv: m.rv };
    });
    check('склейка: запись о браке не теряется, чужая тоже остаётся', !!(mg.brak && mg.brak.p1 && mg.brak.p9) && !!(mg.likes && mg.likes.p2) && !!mg.st.p1, JSON.stringify(mg.brak));
    check('склейка: любое новое поле отметок склеивается по записям, простое значение — наше, если меняли', !!(mg.novoe && mg.novoe.x1 === 1 && mg.novoe.x2 === 2) && mg.note === 'стало' && !!mg.q && !!mg.rv, JSON.stringify([mg.novoe, mg.note]));
    /* номера, которые не совпадают у двух людей: шаблоны */
    const tid = await t.evaluate(() => {
      cbTeOpen(null); document.getElementById('cbTplName').value = 'Тест номера шаблона'; document.getElementById('cbTplSave').click();
      const x = App.templates.filter(q => q.name === 'Тест номера шаблона')[0];
      document.getElementById('cbGalModal').classList.remove('cb-open');
      const id = x ? x.id : '';
      App.templates = App.templates.filter(q => q !== x); cbStoreTemplates();
      return [id, CP.idTag];
    });
    check('новый шаблон получает номер с меткой вкладки (у двух людей не совпадёт)', !!tid[0] && tid[0].indexOf('tpl') === 0 && tid[0].slice(-tid[1].length) === tid[1], JSON.stringify(tid));
    /* B6: правка с витрины по открытой съёмке — исходная версия для склейки должна обновиться */
    await t.evaluate(() => cpOpenShoot('disk:/Архив/LM-2001', 'LM-2001'));
    await t.waitForFunction(() => CP.shoot && CP.shoot.path === 'disk:/Архив/LM-2001' && !document.getElementById('cpShelf').classList.contains('cp-open'), null, { timeout: 8000 });
    await t.waitForFunction(() => !App.dirty && !CP.saving, null, { timeout: 8000 }).catch(() => {});
    const bs = await t.evaluate(async () => {
      await cpMutateState({ path: CP.shoot.path, name: CP.shoot.name }, d => { d.meta.cp.folderTags['аудит'] = ['T1']; });
      return [!!(CP.base && CP.base.meta && CP.base.meta.cp && CP.base.meta.cp.folderTags && CP.base.meta.cp.folderTags['аудит']), !!cpMeta().folderTags['аудит'], App.dirty];
    });
    check('правка с витрины по открытой съёмке: исходная версия для склейки — та, что теперь на Диске', bs[0] && bs[1] && !bs[2], JSON.stringify(bs));
    await t.evaluate(async () => { await cpMutateState({ path: CP.shoot.path, name: CP.shoot.name }, d => { delete d.meta.cp.folderTags['аудит']; }); });
    /* A3: папка на новом месте уже есть — приписка к исходному имени, а не «LOOK_12» -> «LOOK_2» */
    const mv = await t.evaluate(() => {
      const calls = [], pm = CPDisk.proxyMove, mt = CPDisk.meta;
      CPDisk.proxyMove = (items) => { calls.push(items[0].path); return Promise.resolve({ results: [{ from: items[0].from, status: calls.length < 3 ? 'exists' : 'done' }] }); };
      CPDisk.meta = () => Promise.resolve({});
      return cpMoveFolder('disk:/К/04/с/LOOK_12', 'disk:/К/05/2026-11-10/с/LOOK_12').then(to => { CPDisk.proxyMove = pm; CPDisk.meta = mt; return { calls, to }; });
    });
    check('«На сайт» повторно: «LOOK_12» -> «LOOK_12_2» -> «LOOK_12_3», а не «LOOK_2»', mv.to === 'disk:/К/05/2026-11-10/с/LOOK_12_3' && mv.calls[1] === 'disk:/К/05/2026-11-10/с/LOOK_12_2', JSON.stringify(mv.calls));
    /* B3: очередь шлёт прослойке пачки; файл без ответа остаётся в очереди */
    const qc = await t.evaluate(async () => {
      const pc = CPDisk.proxyCopy, pm = CPDisk.proxyMove, mt = CPDisk.meta, sizes = [], out = {};
      const items = []; for (let i = 0; i < 130; i++) items.push({ from: 'disk:/a/' + i + '.jpg', path: 'disk:/b/' + i + '.jpg' });
      /* 1) прослойка отвечает про все — три пачки, всё сделано */
      CPDisk.proxyCopy = (ch) => { sizes.push(ch.length); return Promise.resolve({ results: ch.map(x => ({ from: x.from, status: 'done' })) }); };
      let op = { kind: 'copy', items: items.slice(), dirs: ['disk:/b'] };
      out.all = (await cpqRun(op)).ok; out.sizes = sizes.slice(); out.left0 = op.items.length;
      /* 2) прослойка ответила только про первые 20 из пачки — остальные не считаются сделанными */
      CPDisk.proxyCopy = (ch) => Promise.resolve({ results: ch.slice(0, 20).map(x => ({ from: x.from, status: 'done' })) });
      op = { kind: 'copy', items: items.slice(), dirs: [] };
      const r2 = await cpqRun(op); out.partOk = r2.ok; out.left = op.items.length;
      /* 3) одна пачка упала целиком — остальные всё равно ушли */
      let n = 0;
      CPDisk.proxyCopy = (ch) => (++n === 2 ? Promise.reject({ status: 0, message: 'сеть' }) : Promise.resolve({ results: ch.map(x => ({ from: x.from, status: 'exists' })) }));
      op = { kind: 'copy', items: items.slice(), dirs: [] };
      const r3 = await cpqRun(op); out.netOk = r3.ok; out.netLeft = op.items.length;
      /* 4) перенос: пачки по 100, проверка нового места по каждой */
      const ms = [];
      CPDisk.proxyMove = (ch) => { ms.push(ch.length); return Promise.resolve({ results: ch.map(x => ({ from: x.from, status: 'done' })) }); };
      CPDisk.meta = () => Promise.resolve({});
      op = { kind: 'move', items: items.slice() };
      out.mv = (await cpqRun(op)).ok; out.ms = ms;
      CPDisk.proxyCopy = pc; CPDisk.proxyMove = pm; CPDisk.meta = mt;
      return out;
    });
    check('очередь: копии уходят пачками по 50, всё подтверждено — готово', qc.all === true && qc.sizes.join(',') === '50,50,30' && qc.left0 === 0, JSON.stringify(qc.sizes));
    check('очередь: файл, про который прослойка не ответила, остаётся в очереди', qc.partOk === false && qc.left === 130 - 60, 'осталось ' + qc.left);
    check('очередь: пачка, упавшая целиком, остаётся, остальные ушли; перенос — пачками по 100', qc.netOk === false && qc.netLeft === 50 && qc.mv === true && qc.ms.join(',') === '100,30', JSON.stringify([qc.netLeft, qc.ms]));
    /* своё превью (Маша, 10.11): у Яндекса нет превью кадра — берём сам файл через Облако, уменьшаем, кладём в служебную папку */
    {
      const NP = 'disk:/Архив/LM-NOPREV', n1 = NP + '/n1.jpg', n2 = NP + '/n2.jpg';
      DIRS.add(NP); FILES.set(n1, png(60, 40)); FILES.set(n2, Buffer.from('Z'.repeat(90))); NO_PREVIEW.add(n1);
      const openNp = async (pg) => {
        await pg.evaluate(() => cpOpenShoot('disk:/Архив/LM-NOPREV', 'LM-NOPREV'));
        await pg.waitForFunction(() => CP.shoot && CP.shoot.name === 'LM-NOPREV' && App.photos.length === 2 && App.photos.every(p => p.dataUrl), null, { timeout: 10000 }).catch(() => {});
        return pg.evaluate(() => { const p = App.photos.find(x => /n1\.jpg$/.test(x.disk)) || {}; return { url: String(p.dataUrl || '').slice(0, 40), w: p.w, h: p.h, st: CP.ownStats, path: p.md5 ? cpOwnPreviewPath(p.md5) : '', failed: p._thumbState }; });
      };
      const a1 = await openNp(t);
      for (let i = 0; i < 40 && !FILES.has(a1.path); i++) await t.waitForTimeout(100);
      check('у Яндекса нет превью — кадр всё равно показан: файл взят через Облако и уменьшен', /^blob:/.test(a1.url) && a1.w === 60 && a1.h === 40 && a1.st.made === 1 && WHOLE.includes(n1), JSON.stringify(a1));
      check('своё превью легло в служебную папку: _ContentPulse/превью/<2 знака md5>/<md5>.jpg', !!a1.path && /\/превью\/[0-9a-f]{2}\/[0-9a-f]{32}\.jpg$/.test(a1.path) && FILES.has(a1.path), a1.path);
      const wholeBefore = WHOLE.filter(x => x === n1).length;
      const t2 = await ctx.newPage(); await t2.goto(base); await t2.waitForSelector('.cp-shoot', { timeout: 8000 });
      const a2 = await openNp(t2);
      check('второй раз (и у коллег) своё превью берётся из служебной папки — исходник больше не переносится', /^blob:/.test(a2.url) && a2.st.cached === 1 && a2.st.made === 0 && WHOLE.filter(x => x === n1).length === wholeBefore, JSON.stringify(a2));
      await t2.close();
      /* Облако не отдаёт файл странице — показываем сам файл по ссылке Облака */
      FILES.delete(a1.path); OWN_NOCORS = true;
      const t3 = await ctx.newPage(); await t3.goto(base); await t3.waitForSelector('.cp-shoot', { timeout: 8000 });
      const a3 = await openNp(t3);
      check('Облако не отдало файл странице — кадр показан по ссылке Облака', /^https:\/\/storage\.yandexcloud\.net/.test(a3.url) && a3.st.direct === 1 && a3.w === 60, JSON.stringify(a3));
      /* просмотр крупно: нет крупного превью — сам файл */
      const big = await t3.evaluate(async () => { const p = App.photos.find(x => /n1\.jpg$/.test(x.disk)); try { return String(await cpLoadBig(p.disk)).slice(0, 34); } catch (e) { return 'ошибка: ' + (e && e.message); } });
      check('просмотр крупно без превью Яндекса — открывается сам файл из Облака', /^https:\/\/storage\.yandexcloud\.net/.test(big), big);
      await t3.close();
      OWN_NOCORS = false; NO_PREVIEW.delete(n1); FILES.delete(n1); FILES.delete(n2); FILES.delete(NP + '/_contentpulse.json'); DIRS.delete(NP);
      for (const k of [...FILES.keys()]) if (/_ContentPulse\/превью\//.test(k)) FILES.delete(k);
      for (const d of [...DIRS]) if (/_ContentPulse\/превью/.test(d)) DIRS.delete(d);
    }
    /* «Сайт»: сами читаются только последние 7 дней (Маша, 10.11) */
    {
      const sr = await t.evaluate(async () => {
        const day = (n) => { const d = new Date(Date.now() - n * 864e5), z = (x) => (x < 10 ? '0' : '') + x; return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()); };
        const root = 'disk:/К/05_САЙТ', names = [day(0), day(3), day(10), day(40)];
        const keep = { settings: CP.settings, ld: window.cpListDirs, sd: window.cpSiteScanDate, shoots: CP.shoots, sf: CP.stageFilter, rs: window.cpRenderShoots, ca: window.cpCountStageArts };
        const out = { scans: [], listed: [] };
        CP.settings = Object.assign({}, CP.settings || {}, { site: root });
        CP.stageFilter = '';
        window.cpRenderShoots = function () { };
        window.cpCountStageArts = function () { return Promise.resolve(); };
        window.cpListDirs = function (p) {
          out.listed.push(p);
          if (p === root) return Promise.resolve(names.map(n => ({ name: n, path: root + '/' + n, type: 'dir' })));
          return Promise.resolve([{ name: '2026-11-01_SV_ТЕСТ_САЙТ', path: p + '/2026-11-01_SV_ТЕСТ_САЙТ', type: 'dir' }]);
        };
        let pass = [];
        window.cpSiteScanDate = function (p) { pass.push(p.split('/').pop()); CP.siteScan[p] = { at: Date.now(), files: [], dirs: [], props: {} }; return Promise.resolve(); };
        CP.siteDates = null; CP.siteScan = {}; CP.siteDatesAt = 0;
        await cpSiteRefresh(); out.first = pass.slice().sort(); pass = [];
        Object.keys(CP.siteScan).forEach(k => { CP.siteScan[k].at = Date.now() - 60000; }); CP.siteDatesAt = 0;
        await cpSiteRefresh(); out.second = pass.slice().sort(); pass = [];
        CP.siteDatesAt = 0;
        await cpSiteRefresh(true); out.forced = pass.slice().sort(); pass = [];
        out.names = names;
        /* обход папок этапов: в старые даты «Сайта» заходим один раз и запоминаем (2.0.103), дальше — только последние 7 дней */
        out.listed = [];
        CP.shoots = CP.shoots || [];
        cpSiteOldReset();
        await cpScanStages();
        out.stage = out.listed.filter(p => p.indexOf(root + '/') === 0).map(p => p.split('/').pop()).sort();
        out.listed = [];
        await cpScanStages();
        out.stage2 = out.listed.filter(p => p.indexOf(root + '/') === 0).map(p => p.split('/').pop()).sort();
        out.presence = Object.keys((CP.stagePresence || {}).site || {});
        cpSiteOldReset();
        CP.settings = keep.settings; window.cpListDirs = keep.ld; window.cpSiteScanDate = keep.sd; CP.shoots = keep.shoots; CP.stageFilter = keep.sf; window.cpRenderShoots = keep.rs; window.cpCountStageArts = keep.ca;
        CP.siteDates = null; CP.siteScan = {}; CP.siteDatesAt = 0; CP.stagePresence = {}; CP.stagePaths = {};
        return out;
      });
      const nm = sr.names;
      check('«Сайт»: первый раз читаются все даты, дальше сами перечитываются только последние 7 дней', sr.first.length === 4 && sr.second.join() === [nm[0], nm[1]].sort().join(), JSON.stringify([sr.first, sr.second]));
      check('«Сайт»: «Обновить» перечитывает и старые даты', sr.forced.length === 4, JSON.stringify(sr.forced));
      check('витрина: в даты «Сайта» старше 7 дней заходим один раз и запоминаем; при следующих сверках читаются только последние 7 дней',
        sr.stage.length === 4 && sr.stage2.join() === [nm[0], nm[1]].sort().join() && sr.presence.length === 1, JSON.stringify([sr.stage, sr.stage2, sr.presence]));
    }
    /* переключили папку на витрине — открытая съёмка из прежней папки закрывается (иначе её этапы ушли бы в чужую папку) */
    {
      await t.evaluate(() => cpOpenShoot('disk:/Архив/LM-2001', 'LM-2001'));
      await t.waitForFunction(() => CP.shoot && CP.shoot.name === 'LM-2001' && !document.getElementById('cpShelf').classList.contains('cp-open'), null, { timeout: 8000 }).catch(() => {});
      await t.waitForFunction(() => !App.dirty && !CP.saving, null, { timeout: 8000 }).catch(() => {});
      const sw = await t.evaluate(async () => {
        const keep = { ls: window.cpLoadShoots, sr: window.cpServiceReset, arch: CP.archive, sd: CP_CONFIG.serviceDir, prev: cpGet('cp_prev_service', '') };
        window.cpLoadShoots = function () { return Promise.resolve(); };
        window.cpServiceReset = function () { };
        const out = {};
        cpShowShelf.call(null);
        const inp = document.getElementById('cpArchiveInput'), btn = document.getElementById('cpArchiveApply');
        /* та же папка — съёмка остаётся открытой */
        inp.value = 'disk:/Архив'; btn.click();
        out.same = !!CP.shoot && document.getElementById('cpShelfClose').style.display !== 'none';
        /* другая папка — съёмка закрыта, «Вернуться к съёмке» нет */
        inp.value = 'disk:/Другая папка'; btn.click();
        await new Promise(r => setTimeout(r, 100));
        out.closed = !CP.shoot && document.getElementById('cpShelfClose').style.display === 'none' && CP.archive === 'disk:/Другая папка';
        out.toast = document.getElementById('cbToast').textContent;
        window.cpLoadShoots = keep.ls; window.cpServiceReset = keep.sr;
        CP.archive = keep.arch; cpSet('cp_archive', keep.arch); CP_CONFIG.serviceDir = keep.sd;
        if (keep.prev) cpSet('cp_prev_service', keep.prev); else cpDel('cp_prev_service');
        document.getElementById('cpArchiveInput').value = keep.arch;
        return out;
      });
      check('та же папка на витрине — открытая съёмка остаётся', sw.same === true, JSON.stringify(sw));
      check('перешли в другую папку — съёмка из прежней закрыта, «Вернуться к съёмке» убрано', sw.closed === true && /закрыта/.test(sw.toast), JSON.stringify(sw));
    }
    /* Cardboard: Cmd+Z в поле ввода не откатывает карточки; в русской раскладке отмена работает */
    {
      const hk = await t.evaluate(() => {
        const n0 = App.cards.length;
        cbAddCardFromTpl(App.templates[0].id);
        const inp = document.querySelector('#cbCards .cb-title');
        const ev = (target, key, code) => { const e = new KeyboardEvent('keydown', { key, code, metaKey: true, bubbles: true, cancelable: true }); target.dispatchEvent(e); return e.defaultPrevented; };
        const p1 = ev(inp, 'z', 'KeyZ'), afterInput = App.cards.length;
        const p2 = ev(document.body, 'я', 'KeyZ'), afterBody = App.cards.length;
        App.dirty = false;
        return { n0, afterInput, afterBody, p1, p2, hasInput: !!inp };
      });
      check('Cmd+Z в названии карточки — карточки не откатываются (отмену текста делает браузер)', hk.hasInput && hk.afterInput === hk.n0 + 1 && hk.p1 === false, JSON.stringify(hk));
      check('Cmd+Z в русской раскладке (Cmd+Я) отменяет правку карточек', hk.afterBody === hk.n0 && hk.p2 === true, JSON.stringify(hk));
    }
    /* идёт загрузка или сборка архива (окно прогресса) — страницу нельзя закрыть без вопроса */
    {
      const bu = await t.evaluate(() => {
        const fire = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
        App.dirty = false;
        const idle = fire();
        cbBusyShow('Загружаю: файлов 1 из 10', 0.1);
        const busy = fire();
        cbBusyHide();
        return { idle, busy, after: fire() };
      });
      check('пока идёт загрузка (окно прогресса) — закрыть страницу молча нельзя; закончилась — можно', bu.idle === false && bu.busy === true && bu.after === false, JSON.stringify(bu));
    }
    /* ---------- 2.0.93: карточки товара собираются сами, без кнопки ---------- */
    {
      const AS = 'disk:/Архив/2026-11-10_SV_ОПТИКА_AUTO';
      [AS, AS + '/brand', AS + '/brand/81001_a', AS + '/brand/81002_b'].forEach(d => DIRS.add(d));
      FILES.set(AS + '/brand/81001_a/x1.jpg', Buffer.from('1'.repeat(101)));
      FILES.set(AS + '/brand/81001_a/x2.jpg', Buffer.from('2'.repeat(102)));
      const autoCards = () => t.evaluate(() => App.cards.filter(c => c.cpAuto).map(c => [c.title, cpCardPids(c).map(pid => cbPhotoById(pid).name).join('+')]));
      await t.evaluate(p => cpOpenShoot(p, '2026-11-10_SV_ОПТИКА_AUTO'), AS);
      await t.waitForFunction(p => CP.shoot && CP.shoot.path === p && !document.getElementById('cpShelf').classList.contains('cp-open') && App.cards.length === 2, AS, { timeout: 10000 }).catch(() => {});
      check('новая съёмка: карточки по папкам артикулов появились сами, пустая папка — пустая карточка',
        JSON.stringify(await autoCards()) === JSON.stringify([['81001', 'x1.jpg+x2.jpg'], ['81002', '']]), JSON.stringify(await autoCards()));
      check('в журнале — запись «карточки собраны по папкам артикулов», не от имени человека-нажавшего', await t.evaluate(() =>
        cpMeta().events.some(e => e.action === 'auto_cards' && /новых карточек: 2, добавлено кадров: 2/.test(e.note)) && !!CP_ACTION_LABEL.auto_cards
        && !cpMeta().events.some(e => e.action === 'collect_cards')));
      await t.waitForFunction(() => !App.dirty && !CP.saving, null, { timeout: 8000 }).catch(() => {});
      const savedA = JSON.parse((FILES.get(AS + '/_contentpulse.json') || Buffer.from('{}')).toString());
      check('собранные карточки сами записались в отбор на Диск', (savedA.cards || []).length === 2 && !!(savedA.meta && savedA.meta.cp.artSeen && savedA.meta.cp.artSeen['brand/81001_a']),
        JSON.stringify((savedA.cards || []).map(c => c.title)));
      /* двое открыли новую съёмку одновременно: у обоих карточка папки получает один номер — при склейке дублей нет */
      const two = await t.evaluate(() => {
        const mine = cbProjectData();
        const theirs = JSON.parse(JSON.stringify(mine));
        const map = {};
        theirs.photos.forEach(p => { map[p.id] = p.id + 'Z'; p.id = map[p.id]; });   /* у коллеги кадры завелись под своими номерами */
        theirs.cards.forEach(c => { c.pids = (c.pids || []).map(x => map[x] || x); c.cpAutoSeen = (c.cpAutoSeen || []).map(x => map[x] || x); });
        const m = cpMerge3(null, mine, theirs);
        const c1 = m.cards.filter(c => c.cpArticleDir === 'brand/81001_a');
        const ids = {}; m.photos.forEach(p => { ids[p.id] = true; });
        const card = App.cards.find(c => c.cpArticleDir === 'brand/81001_a');
        return { cards: m.cards.length, c1: c1.length, pids: c1[0] ? c1[0].pids.length : -1, known: c1[0] ? c1[0].pids.every(x => ids[x]) : false, photos: m.photos.length,
          det: card.id === cpArtCardId('brand/81001_a') && card.id.indexOf(CP.idTag) === -1 };
      });
      check('двое собрали одну съёмку одновременно: после склейки карточек столько же, кадры не задвоились',
        two.cards === 2 && two.c1 === 1 && two.pids === 2 && two.known && two.photos === 2 && two.det, JSON.stringify(two));
      /* убрали кадр руками и удалили карточку — сборка их не возвращает */
      await t.evaluate(async () => {
        const c = App.cards.find(x => x.title === '81001');
        c.pids = c.pids.filter(pid => cbPhotoById(pid).name !== 'x2.jpg');
        App.cards = App.cards.filter(x => x.title !== '81002');
        cbMarkDirty(); cbRenderCards();
        await cpSyncPhotos(false);
      });
      check('удалённая карточка товара и убранный руками кадр сами не возвращаются',
        JSON.stringify(await autoCards()) === JSON.stringify([['81001', 'x1.jpg']]), JSON.stringify(await autoCards()));
      /* карточка уже на ретуши и из неё скачивали; в её папку приехал новый файл, рядом — новая папка артикула */
      DIRS.add(AS + '/brand/81003_c');
      FILES.set(AS + '/brand/81001_a/x3.jpg', Buffer.from('3'.repeat(103)));
      FILES.set(AS + '/brand/81003_c/y1.jpg', Buffer.from('4'.repeat(104)));
      const filesBefore = FILES.size;
      await t.evaluate(async () => {
        const c = App.cards.find(x => x.title === '81001');
        const pid = cpCardPids(c)[0];
        cpMeta().cardStatus[c.id] = { s: 'retouch', by: 'тест', ts: new Date().toISOString() };
        cpMeta().status[pid] = { s: 'retouch', by: 'тест', ts: new Date().toISOString(), card: c.id };
        cpMeta().downloads[pid] = { n: 1, first: { by: 'тест', ts: '2026-11-10T00:00:00Z', export: 'x' }, last: { by: 'тест', ts: '2026-11-10T00:00:00Z', export: 'x' } };
        cbMarkDirty(); cbRenderCards();
        await cpSyncPhotos(false);
      });
      await t.waitForTimeout(900);
      check('новые файлы: кадр сам попал в карточку своей папки, новая папка — новой карточкой',
        JSON.stringify(await autoCards()) === JSON.stringify([['81001', 'x1.jpg+x3.jpg'], ['81003', 'y1.jpg']]), JSON.stringify(await autoCards()));
      const late = await t.evaluate(() => {
        const c = App.cards.find(x => x.title === '81001');
        const p3 = App.photos.find(p => p.name === 'x3.jpg');
        const ev = cpMeta().events;
        return { st: cpMeta().status[p3.id] || null, inherit: ev.some(e => e.action === 'added_to_retouch_card' || e.action === 'to_retouch'),
          note: (ev.filter(e => e.action === 'auto_cards').pop() || {}).note || '', warn: !!c.cpChangedAfterDl,
          chip: !!document.querySelector('#cbCards .cb-card[data-cid="' + c.id + '"] .cp-card-warn'),
          q: typeof cpqCount === 'function' ? cpqCount() : 0, toast: document.getElementById('cbToast').textContent };
      });
      check('новый кадр в карточке на ретуши сам на ретушь не уходит: статуса нет, ничего не копируется, в журнале — «без статуса»',
        !late.st && !late.inherit && /81001/.test(late.note) && /без статуса/.test(late.note) && late.q === 0
        && [...FILES.keys()].filter(k => /РЕТУШЬ|03_/.test(k) && /x3\.jpg$/.test(k)).length === 0, JSON.stringify(late) + ' файлов было ' + filesBefore + ', стало ' + FILES.size);
      check('такая карточка помечена «изменена после скачивания», человеку — подсказка отправить кадры самому', late.warn && late.chip && /81001/.test(late.toast) && /без статуса/.test(late.toast), late.toast);
      /* «карточки по артикулам: нет» в структуре — сборка выключена */
      DIRS.add(AS + '/brand/81004_d');
      FILES.set(AS + '/brand/81004_d/z1.jpg', Buffer.from('5'.repeat(105)));
      const off = await t.evaluate(async () => {
        const type = cpShootType(CP.shoot.name), was = type.autoCards;
        type.autoCards = false;
        await cpSyncPhotos(false);
        const n1 = App.cards.filter(c => c.cpAuto).length;
        type.autoCards = was;
        await cpSyncPhotos(false);
        return [type.name, n1, App.cards.filter(c => c.cpAuto).length, !!App.photos.find(p => p.name === 'z1.jpg')];
      });
      check('«карточки по артикулам: нет» — сами не собираются; вернули «да» — собрались', off[1] === 2 && off[2] === 3 && off[3], JSON.stringify(off));
      /* 2.0.94: папка с датой в начале имени — день съёмки, а не артикул «2026» */
      [AS + '/2026-11-09', AS + '/2026-11-09/brand', AS + '/2026-11-09/brand/81005_e'].forEach(d => DIRS.add(d));
      FILES.set(AS + '/2026-11-09/loose.jpg', Buffer.from('6'.repeat(106)));
      FILES.set(AS + '/2026-11-09/brand/81005_e/w1.jpg', Buffer.from('7'.repeat(107)));
      const dated = await t.evaluate(async () => {
        const type = cpShootType(CP.shoot.name);
        await cpSyncPhotos(false);
        return { titles: App.cards.filter(c => c.cpAuto).map(c => c.title).join(), dir: (App.cards.find(c => c.title === '81005') || {}).cpArticleDir,
          loose: cpFacets(type, '2026-11-09/loose.jpg').code || '', deep: cpFacets(type, '2026-11-09/brand/81005_e/w1.jpg').code,
          codes: [cpArtCode(type, '2026-11-09'), cpArtCode(type, '2026.11.09_часть2'), cpArtCode(type, '2026_синий'), cpArtCode(type, '74595_модель'), cpArtCode(type, '1')].join('|'),
          notDates: [cpArtCode(type, '7459_1_2_модель'), cpArtCode(type, '2026_13_40'), cpArtCode(type, '2026_1_5_день')].join('|'),
          stage: Object.keys(cpArticleCodes(CP.shoot.path, CP.shoot.name, CP.files)).sort().join() };
      });
      check('папка-дата («2026-11-09») не читается как артикул «2026»: карточка по ней не заводится, артикулы внутри неё находятся',
        dated.titles === '81001,81003,81004,81005' && dated.dir === '2026-11-09/brand/81005_e' && dated.loose === '' && dated.deep === '81005'
        && dated.codes === '||2026|74595|' && dated.notDates === '7459|2026|' && dated.stage === '81001,81002,81003,81004,81005', JSON.stringify(dated));
      await t.waitForFunction(() => !App.dirty && !CP.saving, null, { timeout: 8000 }).catch(() => {});
    }
    /* 2.0.95: из папки ретуши скачал другой ретушёр (запись U), папка на Диске ещё «Y_…» — сверка ставит карточке U, а не Y */
    {
      const mr = await t.evaluate(() => {
        const dictWas = CP.dict, groupsWas = CP.dictGroups;
        CP.dict = cpParseDict('[Ретушёры: один]\nY\nU');
        const card = App.cards.find(c => c.title === '81003'), p = cbPhotoById(cpCardPids(card)[0]);
        const rs = [{ stage: { key: 'retouch', label: 'Ретушь' }, found: [{ path: 'disk:/R/съёмка', files: [{ path: 'disk:/R/съёмка/brand/Y_81003_c/' + p.name, name: p.name, size: 5, resource_id: 'u:aaaaaaaaaaaaaaaa1111111111111111' }] }] }];
        card.tags = []; delete cpMeta().rtLetter;
        cpMirrorApply(rs, ['Y', 'U']);
        const byFolder = card.tags.join();
        card.tags = []; delete cpMeta().rtLetter;
        cpMeta().rtdl = { ['brand/81003_c/' + p.name.toLowerCase()]: { l: 'U', by: 'тест', ts: new Date().toISOString(), export: 'x', n: 1, rid: '1111111111111111' } };
        cpMirrorApply(rs, ['Y', 'U']);
        const byRecord = card.tags.join();
        const download = cpMeta().rtdl['brand/81003_c/' + p.name.toLowerCase()];
        cpMeta().rtLetter = { '81003': { l: 'U', ts: download.ts } };
        cpMirrorApply(rs, ['Y', 'U']);
        const laterManual = card.tags.join();
        card.tags = []; delete cpMeta().rtLetter;
        cpMeta().rtdl['brand/81003_c/' + p.name.toLowerCase()].rid = '2222222222222222';   /* запись о прежней копии файла */
        cpMirrorApply(rs, ['Y', 'U']);
        const stale = card.tags.join();
        delete cpMeta().rtdl; delete cpMeta().rtLetter; card.tags = []; CP.rtDirs = null;
        CP.dict = dictWas; CP.dictGroups = groupsWas;
        return [byFolder, byRecord, stale, laterManual, cpStageKey('1/Y_74595_модель/A.JPG', ['Y']).key, cpStageKey('1/74595_модель_доработка/A.JPG', ['Y']).key];
      });
      check('сверка с Диском: буква карточки — по записи «скачано» (U), без записи или с записью о прежней копии — по имени папки (Y)',
        mr[0] === 'Y' && mr[1] === 'U' && mr[2] === 'Y' && mr[3] === 'Y' && mr[4] === '1/74595_модель/a.jpg' && mr[5] === mr[4], JSON.stringify(mr));
    }
    /* 2.0.97: сдача просто папками артикулов — съёмка ищется по артикулам; букву нужно выбрать */
    {
      const AS = 'disk:/Архив/2026-11-10_SV_ОПТИКА_AUTO';
      const mkFiles = `(l) => l.map(r => ({ file: new File(['RT'], r.split('/').pop(), { type: 'image/tiff' }), rel: r }))`;
      const pl = await t.evaluate((mk) => {
        const files = eval(mk);
        CP.dict = cpParseDict('[Ретушёры: один]\nY\nU');
        const data = cbProjectData();
        const L = l => cpPlanUpload(files(l), data).letter;
        return [L(['U_81001_a/x1.tif']), L(['2026-11-10_SV_ОПТИКА_AUTO_03_РЕТУШЬ_Y_2026-11-10/brand/81001_a/x1.tif']), L(['съёмка_Y_2/81001_a/x1.tif']),
          L(['81001_a/x1.tif', '81003_c/y1.tif']), L(['Y_81001_a/x1.tif', 'U_81003_c/y1.tif']), cpDropCodes(files(['Y_81001_a/x1.tif', '2026-11-09/81003_c/y1.tif', 'лишнее/z.tif'])).join()];
      }, mkFiles);
      check('буква ретушёра подставляется сама только из имён папок: «U_81001_a», архив «…_03_РЕТУШЬ_Y_дата», «…_Y_2»; папки без буквы или с разными — нет',
        JSON.stringify(pl) === JSON.stringify(['U', 'Y', 'Y', '', '', '81001,81003']), JSON.stringify(pl));
      const fnd = await t.evaluate((mk) => {
        const files = eval(mk);
        const keep = { shoots: CP.shoots, arts: CP.stageArts, pres: CP.stagePresence };
        const A = { path: 'disk:/Архив/2026-11-10_SV_ОПТИКА_AUTO', name: '2026-11-10_SV_ОПТИКА_AUTO', modified: '2026-11-10T10:00:00Z' };
        const B = { path: 'disk:/Архив/LM-2001', name: 'LM-2001', modified: '2026-11-09T10:00:00Z' };
        const C = { path: 'disk:/Архив/LM-1043', name: 'LM-1043', modified: '2026-11-08T10:00:00Z' };
        CP.shoots = [A, B, C];
        CP.stagePresence = { retouch: { [A.name.toLowerCase()]: true, 'lm-2001': true }, review: { 'lm-1043': true } };
        CP.stageArts = { retouch: { [A.name.toLowerCase()]: { '81001': '', '81003': 'Y' }, 'lm-2001': { '81003': '' } }, review: { 'lm-1043': { '90000': '' } } };
        const one = cpShootsByArticles(files(['81001_a/x1.tif']));
        const two = cpShootsByArticles(files(['81001_a/x1.tif', 'Y_81003_c/y1.tif']));
        const none = cpShootsByArticles(files(['77777_x/q.tif']));
        window.__found97 = { one, two, keep };
        return [one.list.map(x => x.d.name + ':' + x.hit.join('+')), two.list.map(x => x.d.name + ':' + x.hit.join('+') + '/' + x.miss.join('+')), none.list.length, none.codes.join()];
      }, mkFiles);
      check('съёмка по папкам артикулов: ищется среди тех, где артикул сейчас в работе; артикул в двух съёмках — обе, лучшая первой; нигде — ничего',
        JSON.stringify(fnd) === JSON.stringify([['2026-11-10_SV_ОПТИКА_AUTO:81001'], ['2026-11-10_SV_ОПТИКА_AUTO:81001+81003/', 'LM-2001:81003/81001'], 0, '77777']), JSON.stringify(fnd));
      /* одна съёмка — окно сдачи с вопросом «сдаём в неё?»; буква не выбрана */
      const w1 = await t.evaluate(async (mk) => {
        const files = eval(mk);
        const was = { retouched: CP.settings && CP.settings.retouched, miss: window.cpCatStageMissing };
        CP.settings = CP.settings || {}; CP.settings.retouched = 'disk:/Этапы/04_ОТРЕТУШИРОВАНО';
        window.cpCatStageMissing = () => false;
        window.__was97 = was;
        App.cards.forEach(c => { c.tags = []; });
        const f = window.__found97.one;
        cpAcceptOpenFound(f, f.list[0].d, files(['81001_a/x1.tif']));
        await new Promise(r => setTimeout(r, 300));
        const txt = document.getElementById('cpAccept').textContent;
        document.querySelector('[data-cp-acc="go"]').click();
        const need = [!!CP.accept.needLetter, /Выберите своё имя/.test(document.getElementById('cbToast').textContent)];
        return { q: /Папки артикулов без папки съёмки/.test(txt) && /81001/.test(txt) && /Сдаём в неё\?/.test(txt) && /2026-11-10_SV_ОПТИКА_AUTO/.test(txt),
          who: /Кто сдаёт\? Нажмите свою букву/.test(txt), on: !!document.querySelector('[data-cp-acc-l].cp-on'), letter: CP.accept.letter || '', need };
      }, mkFiles);
      check('папка артикула без папки съёмки: окно сдачи спрашивает «сдаём в съёмку …?», буква не выбрана, «Загрузить» без неё просит выбрать имя',
        w1.q && w1.who && !w1.on && w1.letter === '' && w1.need.every(Boolean), JSON.stringify(w1));
      /* программа знает, кто забирал (буква карточки) — предлагает, но выбрать нужно нажатием */
      const w2 = await t.evaluate(async (mk) => {
        const files = eval(mk);
        document.querySelector('[data-cp-acc="close"]').click();
        App.cards.find(c => c.title === '81001').tags = ['Y'];
        const f = window.__found97.one;
        cpAcceptOpenFound(f, f.list[0].d, files(['81001_a/x1.tif']));
        await new Promise(r => setTimeout(r, 300));
        const txt = document.getElementById('cpAccWho').textContent, sug = document.querySelector('[data-cp-acc-l].cp-sug');
        const before = [CP.accept.letter || '', sug ? sug.textContent : '', !!document.querySelector('[data-cp-acc-l].cp-on')];
        sug.click();
        const after = [CP.accept.letter, CP.accept.letterHow, !!document.querySelector('[data-cp-acc-l="Y"].cp-on')];
        document.querySelector('[data-cp-acc="close"]').click();
        App.cards.find(c => c.title === '81001').tags = [];
        return { txt, before, after };
      }, mkFiles);
      check('кто забирал — известно: «Эти артикулы забирал(а) Y. Это вы?» — буква предложена, но не выбрана, пока не нажали',
        /забирал\(а\) Y/.test(w2.txt) && /Это вы\?/.test(w2.txt) && JSON.stringify(w2.before) === '["","Y",false]' && JSON.stringify(w2.after) === '["Y","took",true]', JSON.stringify(w2));
      const jpeg = await t.evaluate(async (mk) => {
        const files = eval(mk);
        const A = '2026-11-10_SV_ОПТИКА_AUTO';
        const photo = files([A + '_preview.jpg']);
        cpReviewDrop(photo);
        const notFolder = !CP.accept && CP.acceptChoice && CP.acceptChoice.files[0] === photo[0];
        document.querySelector('[data-cp-acc-x]').click();
        const plain = files(['x1.jpg']);
        cpReviewDrop(plain);
        const input = document.getElementById('cpAccShootSearch');
        input.value = 'оптика_auto';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const visible = [...document.querySelectorAll('[data-cp-acc-pick]:not([hidden])')];
        const searchWorks = visible.length === 1 && visible[0].textContent.includes(A);
        visible[0].click();
        await Promise.resolve();
        await Promise.resolve();
        const retains = CP.accept && CP.accept.name === A && CP.accept.files[0] === plain[0]
          && CP.accept.plan && Object.keys(CP.accept.plan.groups).length === 1;
        document.querySelector('[data-cp-acc="close"]').click();
        cpReviewDrop(files(['Export/U_81001_finish.jpg']));
        await Promise.resolve();
        await Promise.resolve();
        const byCode = CP.accept && CP.accept.name === A && CP.accept.plan && Object.keys(CP.accept.plan.groups).length === 1;
        document.querySelector('[data-cp-acc="close"]').click();
        return [!!notFolder, searchWorks, !!retains, !!byCode];
      }, mkFiles);
      check('отдельный JPEG не выдаётся за папку, выбор съёмки сохраняет файл, JPEG с артикулом находится автоматически', jpeg.every(Boolean), JSON.stringify(jpeg));
      const folderIntake = await t.evaluate(async (mk) => {
        const files = eval(mk), shoot = '2026-11-10_SV_ОПТИКА_AUTO';
        const nested = ['U_81001_a_2/экспорт/новое_имя.jpg', 'U_81001_a_2/другой_ракурс/другое_имя.jpg'];
        const dropped = await cpDropFiles({ files: files(nested).map(x => {
          Object.defineProperty(x.file, 'webkitRelativePath', { value: x.rel });
          return x.file;
        }) });
        cpReviewDrop(dropped);
        await Promise.resolve();
        await Promise.resolve();
        const first = CP.accept && CP.accept.name === shoot && CP.accept.plan && CP.accept.plan.unmatched.length === 0
          && Object.values(CP.accept.plan.groups).flat().length === 2 && CP.accept.plan.letter === 'U';
        document.querySelector('[data-cp-acc="close"]').click();
        cpReviewDrop(files(['1_' + shoot + ' +/бренд/U_81001_a/готовый_кадр.jpg']));
        await Promise.resolve();
        await Promise.resolve();
        const second = CP.accept && CP.accept.name === shoot && CP.accept.plan && CP.accept.plan.unmatched.length === 0
          && Object.keys(CP.accept.plan.groups).length === 1;
        document.querySelector('[data-cp-acc="close"]').click();
        return [!!first, !!second];
      }, mkFiles);
      check('сдача дерева папок находит артикул на верхнем уровне и съёмку в папке с номером очереди', folderIntake.every(Boolean), JSON.stringify(folderIntake));
      /* артикулы в двух съёмках — сначала вопрос «в какую сдаём», ничего не выбрано; выбрали — окно этой съёмки, можно переключить */
      const w3 = await t.evaluate(async (mk) => {
        const files = eval(mk);
        const f = window.__found97.two, fl = files(['81001_a/x1.tif', 'Y_81003_c/y1.tif']);
        cpAcceptChoose(f, fl);
        const btns = [...document.querySelectorAll('[data-cp-acc-pick]')].map(b => b.textContent);
        const noAccept = !CP.accept;
        document.querySelectorAll('[data-cp-acc-pick]')[1].click();
        await new Promise(r => setTimeout(r, 400));
        const second = CP.accept ? CP.accept.name : '';
        const sw = document.querySelector('[data-cp-acc-shoot]');
        const swTxt = sw ? sw.textContent : '';
        if (sw) sw.click();
        await new Promise(r => setTimeout(r, 300));
        const first = CP.accept ? CP.accept.name : '', letter = CP.accept ? CP.accept.letter : '';
        if (document.querySelector('[data-cp-acc="close"]')) document.querySelector('[data-cp-acc="close"]').click();
        const k = window.__found97.keep, w = window.__was97;
        CP.shoots = k.shoots; CP.stageArts = k.arts; CP.stagePresence = k.pres;
        CP.settings.retouched = w.retouched; window.cpCatStageMissing = w.miss;
        return { btns, noAccept, second, swTxt, first, letter };
      }, mkFiles);
      check('артикулы есть в двух съёмках: сначала выбор «в какую сдаём» (обе, ничего не выбрано), выбрали вторую — окно её сдачи, по ссылке — в первую; буква из папки «Y_81003_c»',
        w3.btns.length === 3 && /ОПТИКА_AUTO/.test(w3.btns[0]) && /2 из 2/.test(w3.btns[0]) && /LM-2001/.test(w3.btns[1]) && /1 из 2/.test(w3.btns[1]) && w3.noAccept
        && w3.second === 'LM-2001' && /ОПТИКА_AUTO/.test(w3.swTxt) && w3.first === '2026-11-10_SV_ОПТИКА_AUTO' && w3.letter === 'Y', JSON.stringify(w3));
    }
    /* 2.0.98: просмотр ретуши — как галерея исходников; отметки по кадрам; на сайт — когда принята вся карточка */
    {
      const S = await t.evaluate(() => {
        const cs = App.cards.filter(c => ['81001', '81003', '81004'].includes(c.title));
        const mk = (c, names) => ({ v: 1, batch: 'x', letter: 'Y', n: '1', date: cpToday(), by: 'тест', ts: '2026-11-10T10:00:00.000Z', status: 'review', dir: 'disk:/R/' + c.title,
          files: names.map(n => ({ path: 'disk:/R/' + c.title + '/' + n, name: n, size: 10 })) });
        const rv = cpMeta().rv = cpMeta().rv || {};
        rv[cs[0].id] = [mk(cs[0], ['a1.tif', 'a2.tif'])];
        rv[cs[1].id] = [mk(cs[1], ['b1.tif', 'b2.tif'])];
        rv[cs[2].id] = [mk(cs[2], ['c1.tif'])];
        window.__calls = { ap: [], rw: [] };
        window.__real = { ap: window.cpRvApprove, rw: window.cpRvRework, big: window.cpLoadBig };
        window.cpRvApprove = (ids, via) => { window.__calls.ap.push([ids.slice(), JSON.parse(JSON.stringify(via || ''))]); };
        window.cpRvRework = (id, note) => { window.__calls.rw.push([id, note]); };
        window.cpLoadBig = () => Promise.resolve('data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==');
        cbRenderCards();
        return cs.map(c => c.id);
      });
      const st = () => t.evaluate(() => ({ open: document.getElementById('cpRvv').classList.contains('cp-open'), name: document.getElementById('cpRvvName').textContent,
        sub: document.getElementById('cpRvvSub').textContent, count: document.getElementById('cpRvvCount').textContent, mark: document.getElementById('cpRvvMark').textContent,
        bar: document.getElementById('cpRvvBar').textContent, barOpen: document.getElementById('cpRvvBar').classList.contains('cp-open') }));
      await t.evaluate(id => { document.querySelector('.cp-rv[data-cp-rv="' + id + '"] [data-cp-rvt="0"]').click(); }, S[0]);
      await t.waitForFunction(() => /^data:/.test(document.getElementById('cpRvvImg').src || ''), null, { timeout: 5000 }).catch(() => {});
      const geo = await t.evaluate(() => {
        const lb = document.getElementById('cpRvv'), body = document.getElementById('cpRvvBody'), r = body.getBoundingClientRect(), img = document.getElementById('cpRvvImg');
        const fit = getComputedStyle(img).maxWidth;
        img.click();
        const full = body.classList.contains('cp-full');
        img.click();
        return { w: Math.round(r.width), h: Math.round(r.height), vw: innerWidth, vh: innerHeight, fit, full, back: !body.classList.contains('cp-full'),
          like: !!lb.querySelector('[data-lb="like"],[data-rvv="like"]') || /Лайк|брак|На ретушь/i.test(lb.querySelector('.cp-lb-head').textContent),
          btns: [...lb.querySelectorAll('.cp-lb-head [data-rvv]')].filter(b => b.style.display !== 'none').map(b => b.textContent).join('|') };
      });
      let x = await st();
      check('просмотр ретуши открывается как галерея: картинка на весь экран (вписана), клик — 100 % и обратно; без лайков, брака и «на ретушь»',
        x.open && geo.w >= geo.vw - 2 && geo.h > geo.vh * 0.6 && geo.fit === '100%' && geo.full && geo.back && !geo.like && geo.btns === 'Назад|Вперёд|На доработку|На сайт|Закрыть', JSON.stringify(geo));
      check('листаются кадры всех карточек на проверке: 1 / 5, карточка 1 из 3', x.name === 'a1.tif' && /^1 \/ 5 · карточка 1 из 3$/.test(x.count) && /карточка 81001 · кадр 1 из 2 · ретушь v1 · Y/.test(x.sub), JSON.stringify(x));
      /* способ 1: «на сайт» на каждом кадре */
      await t.keyboard.press('Enter');
      await t.keyboard.press('Enter');
      x = await st();
      const m1 = await t.evaluate(id => { const v = cpMeta().rv[id][0]; return [Object.keys(v.fm || {}).map(k => k + ':' + v.fm[k].s).join(), App.dirty || CP.saving, window.__calls.ap.length]; }, S[0]);
      check('«На сайт» (Enter) на кадре — кадр принят и просмотр идёт дальше; приняты все кадры карточки — на сайт она ещё не уехала (просмотр не закрыт)',
        m1[0] === 'a1.tif:ok,a2.tif:ok' && m1[2] === 0 && x.name === 'b1.tif' && !x.barOpen, JSON.stringify([m1, x]));
      /* одна картинка — на доработку, с комментарием */
      await t.keyboard.press('d');
      await t.fill('#cpRvvText', 'убрать складку');
      if (process.env.SHOT_RVV) await t.screenshot({ path: process.env.SHOT_RVV });
      await t.click('#cpRvvBar [data-rvv="note-save"]');
      x = await st();
      const m2 = await t.evaluate(id => JSON.stringify(cpMeta().rv[id][0].fm), S[1]);
      check('«На доработку» (D) — комментарий к одному кадру, а не ко всей карточке; дальше — следующий кадр', /"b1.tif":\{"s":"rework","note":"убрать складку"/.test(m2) && x.name === 'b2.tif' && !x.barOpen, m2 + ' ' + JSON.stringify(x));
      await t.keyboard.press('ArrowRight');
      x = await st();
      check('в карточке есть замечание — в конце карточки про сайт не спрашивает', x.name === 'c1.tif' && !x.barOpen, JSON.stringify(x));
      /* способ 2: долистала карточку без замечаний — вопрос «отправить на сайт?» */
      await t.keyboard.press('ArrowRight');
      x = await st();
      check('карточку пролистали до конца без замечаний и без отметок — вопрос «Отправить её на сайт?»', x.barOpen && /Карточка 81004 просмотрена, замечаний нет\. Отправить её на сайт\?/.test(x.bar) && x.name === 'c1.tif', JSON.stringify(x));
      await t.click('#cpRvvBar [data-rvv="ask-yes"]');
      x = await st();
      const m3 = await t.evaluate(id => (cpMeta().rv[id][0].ready || {}).via, S[2]);
      check('«Отправить» — карточка помечена готовой, просмотр идёт дальше по кругу', m3 === 'viewer_ask' && x.name === 'a1.tif' && /на сайт/.test(x.mark) && !x.barOpen, JSON.stringify([m3, x]));
      /* закрыли просмотр — всё разом: готовые на сайт (со способом), с замечанием — на доработку */
      await t.keyboard.press('Escape');
      const fin = await t.evaluate(() => ({ open: document.getElementById('cpRvv').classList.contains('cp-open'), calls: window.__calls, toast: document.getElementById('cbToast').textContent }));
      check('закрыли просмотр — на сайт уходят обе готовые карточки одной отправкой, у каждой свой способ; карточка с замечанием — на доработку с текстом по кадру',
        !fin.open && fin.calls.ap.length === 1 && JSON.stringify(fin.calls.ap[0][0]) === JSON.stringify([S[0], S[2]])
        && fin.calls.ap[0][1][S[0]] === 'viewer_marks' && fin.calls.ap[0][1][S[2]] === 'viewer_ask'
        && fin.calls.rw.length === 1 && fin.calls.rw[0][0] === S[1] && fin.calls.rw[0][1] === 'b1.tif — убрать складку' && /на сайт — 2, на доработку — 1/.test(fin.toast), JSON.stringify(fin));
      /* отправка не состоялась (заглушка) — отметки остались: миниатюры, итог на карточке, кнопка «Завершить просмотр» */
      const card = await t.evaluate(ids => {
        const box = id => document.querySelector('.cp-rv[data-cp-rv="' + id + '"]');
        return { okT: box(ids[0]).querySelectorAll('.cp-rv-t.cp-rvv-ok').length, badT: box(ids[1]).querySelectorAll('.cp-rv-t.cp-rvv-bad').length,
          badTitle: box(ids[1]).querySelector('.cp-rv-t.cp-rvv-bad').title, sum0: (box(ids[0]).querySelector('.cp-rvv-sum') || {}).textContent, sum1: (box(ids[1]).querySelector('.cp-rvv-sum') || {}).textContent,
          fin: (document.querySelector('[data-cp-rvv-fin]') || {}).textContent };
      }, S);
      check('на карточках: принятые кадры и кадр с замечанием видны на миниатюрах, итог просмотра, «Завершить просмотр: на сайт 2, на доработку 1»',
        card.okT === 2 && card.badT === 1 && /убрать складку/.test(card.badTitle) && /принято 2 из 2 — готова на сайт/.test(card.sum0) && /на доработку 1/.test(card.sum1)
        && /Завершить просмотр: на сайт 2, на доработку 1/.test(card.fin), JSON.stringify(card));
      /* способ 3: кнопка на карточке и галочки в списке; карточку с замечанием целиком на сайт не отправить */
      const ways = await t.evaluate(ids => {
        window.__calls = { ap: [], rw: [] };
        document.querySelector('.cp-rv[data-cp-rv="' + ids[2] + '"] [data-cp-rva="approve"]').click();
        CP.checked = {}; CP.checked[ids[0]] = true; CP.checked[ids[1]] = true;
        cbRenderOutline();
        const b = document.querySelector('#cbOutline [data-cp-o="rvsite"]');
        const label = b ? b.textContent : '';
        if (b) b.click();
        CP.checked = {}; cbRenderOutline();
        const calls = window.__calls.ap;
        /* настоящая отправка: карточка с кадром «на доработку» не уходит */
        window.cpRvApprove = window.__real.ap;
        const was = { site: (CP.settings || {}).site, retouched: (CP.settings || {}).retouched, miss: window.cpCatStageMissing };
        CP.settings = CP.settings || {}; CP.settings.site = 'disk:/Сайт'; delete CP.settings.retouched; window.cpCatStageMissing = () => false;
        cpRvApprove([ids[1]], 'card');
        const stay = cpMeta().rv[ids[1]][0].status;
        CP.settings.site = was.site; if (was.retouched) CP.settings.retouched = was.retouched; window.cpCatStageMissing = was.miss;
        return { calls, label, stay };
      }, S);
      check('«На сайт» на карточке и галочками в списке — тоже работают и записывают свой способ; карточка с кадром «на доработку» на сайт не уходит',
        ways.calls.length === 2 && ways.calls[0][1] === 'card' && JSON.stringify(ways.calls[0][0]) === JSON.stringify([S[2]])
        && ways.calls[1][1] === 'batch' && ways.calls[1][0].length === 2 && /На сайт: 2/.test(ways.label) && ways.stay === 'review', JSON.stringify(ways));
      /* карточка на доработке: просмотр только её кадров, без кнопок, замечание видно */
      const ro = await t.evaluate(ids => {
        const v = cpMeta().rv[ids[1]][0];
        v.status = 'rework'; v.note = 'b1.tif — убрать складку';
        cpRvvOpen(ids[1], 0);
        const lb = document.getElementById('cpRvv');
        const r = { count: document.getElementById('cpRvvCount').textContent, mark: document.getElementById('cpRvvMark').textContent,
          btns: [...lb.querySelectorAll('.cp-lb-head [data-rvv]')].filter(b => b.style.display !== 'none').map(b => b.textContent).join('|') };
        cpRvvClose();
        ids.forEach(id => { delete cpMeta().rv[id]; });
        window.cpRvRework = window.__real.rw; window.cpLoadBig = window.__real.big;
        cbRenderCards();
        return r;
      }, S);
      check('карточка на доработке: в просмотре только её кадры, замечание к кадру видно, кнопок «на сайт / на доработку» нет',
        /^1 \/ 2$/.test(ro.count) && /на доработку: убрать складку/.test(ro.mark) && ro.btns === 'Назад|Вперёд|Закрыть', JSON.stringify(ro));
    }
    /* 2.0.99: файл перенесли или переименовали на Диске — это тот же кадр (md5), а не «пропал» и «новый» */
    {
      const AS = 'disk:/Архив/2026-11-10_SV_ОПТИКА_AUTO';
      await t.waitForFunction(() => !App.dirty && !CP.saving, null, { timeout: 8000 }).catch(() => {});
      const b0 = await t.evaluate(() => { const g = n => App.photos.find(p => p.name === n); cpMeta().status[g('x3.jpg').id] = { s: 'retouch', by: 'тест', ts: 'x' };
        return { n: App.photos.length, x3: g('x3.jpg').id, y1: g('y1.jpg').id, inCard: cpCardPids(App.cards.find(c => c.title === '81001')).includes(g('x3.jpg').id) }; });
      const mv = (from, to) => { FILES.set(AS + to, FILES.get(AS + from)); FILES.delete(AS + from); };
      mv('/brand/81001_a/x3.jpg', '/brand/x3.jpg');                       /* перенесли в папку уровнем выше */
      mv('/brand/81003_c/y1.jpg', '/brand/81003_c/y1_новое_имя.jpg');     /* переименовали */
      /* два одинаковых по содержимому файла, оба перенесены и переименованы — кто есть кто, не угадать */
      FILES.set(AS + '/brand/81004_d/t1.jpg', Buffer.from('T'.repeat(90))); FILES.set(AS + '/brand/81004_d/t2.jpg', Buffer.from('T'.repeat(90)));
      await t.evaluate(() => cpSyncPhotos(false));
      mv('/brand/81004_d/t1.jpg', '/brand/q1.jpg'); mv('/brand/81004_d/t2.jpg', '/brand/q2.jpg');
      const b1 = await t.evaluate(async (b0) => {
        const n1 = App.photos.length;
        await cpSyncPhotos(false);
        const byId = id => App.photos.find(p => p.id === id), g = n => App.photos.filter(p => p.name === n);
        const x3 = byId(b0.x3), y1 = byId(b0.y1);
        return { x3: [x3.disk.split('/').slice(-2).join('/'), !!x3.missing, (cpMeta().status[x3.id] || {}).s, cpCardPids(App.cards.find(c => c.title === '81001')).includes(x3.id)],
          y1: [y1.name, y1.disk.split('/').pop(), !!y1.missing, cpCardPids(App.cards.find(c => c.title === '81003')).includes(y1.id)],
          grew: App.photos.length - n1, t: [g('t1.jpg').map(p => !!p.missing).join(), g('q1.jpg').length, g('q2.jpg').length],
          ev: cpMeta().events.filter(e => e.action === 'relinked').map(e => e.count).join(), label: !!CP_ACTION_LABEL.relinked, dirty: App.dirty || CP.saving };
      }, b0);
      check('файл перенесли в другую папку — кадр тот же: остался в карточке, со статусом, не «пропал»', b0.inCard && JSON.stringify(b1.x3) === '["brand/x3.jpg",false,"retouch",true]', JSON.stringify(b1.x3));
      check('файл переименовали — кадр тот же, имя и путь обновились', JSON.stringify(b1.y1) === '["y1_новое_имя.jpg","y1_новое_имя.jpg",false,true]', JSON.stringify(b1.y1));
      check('два одинаковых файла перенесли и переименовали — не угадываем: прежние «пропали», новые заведены; в журнале — «найдены на новом месте: 2», новые пути сохраняются',
        b1.grew === 2 && JSON.stringify(b1.t) === '["true",1,1]' && b1.ev === '2' && b1.label && b1.dirty, JSON.stringify(b1));
      const missingPid = await t.evaluate(() => {
        var p = App.photos.find(p => p.name === 't1.jpg');
        cpMeta().likes[p.id] = { by: 'тест', ts: 'x' };
        CP.folder = '';
        cbRenderTray();
        return p.id;
      });
      const missingThumb = t.locator('#cbTrayGrid .cb-thumb[data-pid="' + missingPid + '"]');
      const liveCount = await t.evaluate(() => App.photos.filter(p => p.disk && !p.missing).length);
      check('после перезаливки галерея считает кадры на Диске, отметки отсутствующих остаются в проекте',
        await missingThumb.count() === 0 && (await t.textContent('#cpFolderFilter option[value=""]')) === 'Все папки · ' + liveCount
        && await t.evaluate(id => !!cpMeta().likes[id], missingPid));
      await t.check('#cpShowMissing');
      check('отсутствующий кадр можно снова показать в галерее вместе с отметкой',
        await missingThumb.count() === 1 && (await missingThumb.textContent()).includes('ЛАЙК'));
      await t.uncheck('#cpShowMissing');
      await t.waitForFunction(() => !App.dirty && !CP.saving, null, { timeout: 8000 }).catch(() => {});
      const saved = JSON.parse(FILES.get(AS + '/_contentpulse.json').toString());
      check('новый путь кадра записан в отбор на Диске', saved.photos.some(p => p.id === b0.x3 && /\/brand\/x3\.jpg$/.test(p.disk)), JSON.stringify(saved.photos.filter(p => p.id === b0.x3)));
    }
    /* 2.0.103: кадры доехали в папку ретуши — отметка для витрины ставится тут же, с артикулом карточки */
    {
      const nt = await t.evaluate(() => {
        const was = (CP.settings || {}).retouch;
        CP.settings = CP.settings || {}; CP.settings.retouch = 'disk:/Этапы/03_РЕТУШЬ';
        CP.stageRecent = {};
        const c = App.cards.find(x => x.title === '81004');
        cpRetouchMark(cpCardPids(c), c.id);
        const r = (CP.stageRecent.retouch || {})[CP.shoot.name.toLowerCase()] || {};
        const out = [Object.keys(r.codes || {}).join(), (r.dirs || []).join(), !!(CP.stagePresence.retouch || {})[CP.shoot.name.toLowerCase()]];
        if (was) CP.settings.retouch = was; else delete CP.settings.retouch;
        CP.stageRecent = {};
        return out;
      });
      check('карточку отправили на ретушь — витрина сразу знает: съёмка в папке ретуши, артикул карточки в счёте', nt[0] === '81004' && /03_РЕТУШЬ\/2026-11-10_SV_ОПТИКА_AUTO$/.test(nt[1]) && nt[2] === true, JSON.stringify(nt));
    }
    const skippedTrash = await t.evaluate(async () => {
      const op = { kind: 'trash', label: 'Убрать сданное из ретуши: 1', paths: ['disk:/Архив/LM-1043'] };
      return (await cpqRun(op)).ok && /^Отменена/.test(op.label);
    });
    check('очередь предыдущей версии не запускает автоматическую очистку ретуши', skippedTrash && !TRASHED.includes('disk:/Архив/LM-1043'));
    /* 2.0.109: файлы на этапах переименованы и разложены по партиям — карточка товара узнаётся по артикулу */
    {
      const ma = await t.evaluate(() => {
        const c1 = App.cards.find(x => x.title === '81001'), c3 = App.cards.find(x => x.title === '81003'), m = cpMeta();
        const keep = { cs1: m.cardStatus[c1.id], cs3: m.cardStatus[c3.id], d1: (m.delivered || {})[c1.id], d3: (m.delivered || {})[c3.id], t1: c1.tags, t3: c3.tags };
        delete m.cardStatus[c1.id]; delete m.cardStatus[c3.id]; if (m.delivered) { delete m.delivered[c1.id]; delete m.delivered[c3.id]; }
        c1.tags = []; c3.tags = []; delete m.rtLetter;
        const rs = [
          { stage: { key: 'retouch', label: 'Ретушь' }, found: [{ path: 'disk:/R/s', files: [{ path: 'disk:/R/s/brand/Y_81003_c/ретушь_001.jpg', name: 'ретушь_001.jpg', size: 5 }] }] },
          { stage: { key: 'site', label: 'Сайт' }, found: [{ path: 'disk:/S/02.11.26/Y/1/s', files: [{ path: 'disk:/S/02.11.26/Y/1/s/Y_1/81001_1.jpg', name: '81001_1.jpg', size: 5 }] }] }];
        cpMirrorApply(rs, ['Y', 'U']);
        const out = [(m.cardStatus[c3.id] || {}).s, c3.tags.join(), (m.cardStatus[c1.id] || {}).s, !!(m.delivered || {})[c1.id], ((m.delivered || {})[c1.id] || {}).files];
        m.cardStatus[c1.id] = keep.cs1; m.cardStatus[c3.id] = keep.cs3; if (!keep.cs1) delete m.cardStatus[c1.id]; if (!keep.cs3) delete m.cardStatus[c3.id];
        if (m.delivered) { if (keep.d1) m.delivered[c1.id] = keep.d1; else delete m.delivered[c1.id]; if (keep.d3) m.delivered[c3.id] = keep.d3; else delete m.delivered[c3.id]; }
        CP.rtDirs = null; delete m.rtLetter;
        c1.tags = keep.t1; c3.tags = keep.t3; cbRenderCards();
        return out;
      });
      check('сверка с Диском по артикулу: переименованный файл в папке «Y_81003_c» в ретуши — карточка 81003 «на ретуши» с буквой Y; «81001_1.jpg» в партии на сайте — карточка 81001 загружена',
        JSON.stringify(ma) === '["retouch","Y","retouch",true,1]', JSON.stringify(ma));
    }
    check('разбор 10.11: страница без ошибок', terr.length === 0, terr.join(' | '));
    await t.close();
  }

  /* медленная сеть: наши файлы грузятся дольше таймера лаунчера Cardboard — всё равно витрина, а не «Проекты» */
  {
    const slow = await ctx.newPage();
    await slow.route(/cp-disk\.js/, async r => { await new Promise(res => setTimeout(res, 900)); r.continue(); });
    await slow.goto(base);
    await slow.waitForFunction(() => window.CP && CP.booted, null, { timeout: 10000 });
    await slow.waitForTimeout(400);
    check('медленная загрузка: открыта витрина, окна «Проекты» нет', await slow.evaluate(() =>
      document.getElementById('cpShelf').classList.contains('cp-open') && !document.getElementById('cbProjModal')));
    const fast = await ctx.newPage();
    let shelfLoads = 0;
    fast.on('request', rq => { if (/\/v1\/disk\/resources\?/.test(rq.url()) && /path=disk%3A%2F%D0%90%D1%80%D1%85%D0%B8%D0%B2&/.test(rq.url())) shelfLoads++; });
    await fast.goto(base);
    await fast.waitForSelector('.cp-shoot', { timeout: 8000 });
    await fast.waitForTimeout(600);
    check('обычная загрузка: витрина читается один раз', shelfLoads === 1, 'запросов архива: ' + shelfLoads);
    await slow.close(); await fast.close();
    /* голая ссылка, а Safari отдал старую страницу из кэша — сама переходит на свежую (?v=), без круга */
    const old = await ctx.newPage();
    let appLoads = 0;
    await old.route(/cp-app\.js/, async r => {
      appLoads++;
      if (appLoads > 1) return r.continue();
      const res = await r.fetch();
      r.fulfill({ response: res, body: (await res.text()).replace(/var CP_VERSION = '[^']*';/, "var CP_VERSION = '2.0.1';") });
    });
    await old.goto(base);
    await old.waitForURL(/\?v=\d/, { timeout: 10000 }).catch(() => {});
    await old.waitForFunction(() => window.CP && CP.booted, null, { timeout: 10000 }).catch(() => {});
    await old.waitForTimeout(800);
    const real = await page.evaluate(() => CP_VERSION).catch(() => '');
    check('старая страница из кэша — сама перешла на свежую (?v=…), без плашки и без перезагрузок по кругу', new RegExp('\\?v=' + real.replace(/\./g, '\\.') + '$').test(old.url())
      && await old.evaluate(r => CP_VERSION === r && !document.getElementById('cpUpdate'), real) && appLoads === 2, old.url() + ' · загрузок cp-app.js: ' + appLoads);
    await old.close();
  }

  await diagnosticsChecks(ctx, base);
  await downloadReliabilityChecks(ctx, base);
  await retouchTransferChecks(ctx, base);
  await retouchLookChecks(ctx, base);
  await stageWorkflowChecks(ctx, base);
  await retouchWithoutSourcesChecks(ctx, base);
  await retouchSiteChecks(ctx, base);
  await articleFolderChecks(ctx, base);
  await retouchBrakChecks(ctx, base);
  await browser.close(); srv.close();
  const failed = results.filter(r => !r[1]);
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' PASS');
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
