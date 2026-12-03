/* ============================================================
   cp-disk.js — клиент REST API Яндекс Диска для браузера.
   Content Pulse 2.0: склад = Диск клиента, приложение только
   читает папки, тянет превью, скачивает, копирует на ретушь и
   хранит общий файл отбора _contentpulse.json в папке съёмки.

   Без зависимостей, ES5 + Promise/fetch (Chrome, Edge, Safari).

   Типовые ошибки API и что с ними делаем:
     409  папки нет / файл уже есть      -> ensureDir, overwrite
     423, 429, 5xx                       -> повтор с растущей паузой
     202  асинхронная операция           -> waitOperation
     507  нет места                      -> ошибка пользователю
     ссылки download/upload живут недолго -> берём перед каждым файлом

   Общие диски Яндекс 360 (06.11.2026): путь вида
   vd:<метка>:disk:/<папка> — у них свои адреса API
   (/virtual-disks/resources...), всё остальное так же. Какой адрес
   нужен, решает путь (ep); пути в ответах приводим к полному виду
   с меткой (vdFix), чтобы дальше работать с ними как обычно.
   ============================================================ */

var CPDisk = (function () {
  var API = 'https://cloud-api.yandex.net/v1/disk';
  var RETRY = { 423: 1, 429: 1, 500: 1, 502: 1, 503: 1, 504: 1 };
  var PHOTO_RE = /\.(jpe?g|png)$/i;
  var STATE_FILE = '_contentpulse.json';
  var RETOUCH_DIR = 'Ретушь';
  var MAX_RETRIES = 5;

  var token = '';
  var proxy = '';   /* адрес прослойки (Yandex Cloud Function) */

  /** Ошибка API: статус + полное тело ответа (для диагностики). */
  function DiskError(status, body, url) {
    var msg = body;
    try { var d = JSON.parse(body); msg = d.message || d.description || body; } catch (e) { }
    this.name = 'DiskError';
    this.status = status;
    this.body = body;
    this.url = url;
    this.message = 'Яндекс Диск ' + (status || 'сеть') + ': ' + msg;
  }
  DiskError.prototype = Object.create(Error.prototype);

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function backoff(attempt, retryAfter) {
    var ra = parseFloat(retryAfter);
    if (!isNaN(ra)) return ra * 1000;
    return 600 * Math.pow(2, attempt) + Math.random() * 300;
  }

  /* ---------- очередь фоновых запросов (18.11.2026) ----------
     Витрина сверяется с Диском сама: папки этапов, счёт артикулов, сводки съёмок, архив. Раньше всё это
     шло одновременно — на большом каталоге до шестидесяти запросов сразу, и Диск отвечал «слишком много
     запросов» (429): каждый отказ — пауза перед повтором, и ретушь ждала вместе со всеми.
     Теперь фоновые запросы идут через очередь: не больше шести сразу, с очерёдностью (prio):
       0 — папки 02/03/04 и счёт артикулов в ретуши (то, что человек ждёт на экране);
       1 — счёт в 04 и 02;  2 — «Сайт»;  3 — сводки съёмок, архив, соседние каталоги.
     Чем ниже очерёдность, тем меньше мест ей можно занять (6, 5, 4, 3): фон не забивает очередь, и то, что
     важнее, стартует сразу. Диск ответил 429 — полминуты очередь идёт вдвое уже. Запросы по действию
     человека (открыл съёмку, скачивает, отправляет) идут мимо очереди, как раньше. */
  var BG = { run: 0, q: [], max: 6, slowUntil: 0, n429: 0 };
  function bgLimit(prio) {
    var n = Math.max(1, BG.max - prio);
    return Date.now() < BG.slowUntil ? Math.max(1, Math.floor(n / 2)) : n;
  }
  function bgPump() {
    for (;;) {
      var best = -1;
      for (var i = 0; i < BG.q.length; i++) if (best === -1 || BG.q[i].prio < BG.q[best].prio) best = i;
      if (best === -1 || BG.run >= bgLimit(BG.q[best].prio)) return;
      bgStart(BG.q.splice(best, 1)[0]);
    }
  }
  function bgStart(t) {
    BG.run++;
    var done = function () { BG.run--; bgPump(); };
    var p;
    try { p = Promise.resolve(t.fn()); } catch (e) { p = Promise.reject(e); }
    p.then(function (v) { done(); t.res(v); }, function (e) { done(); t.rej(e); });
  }
  /** Фоновая работа с Диском: prio 0 — раньше всех, 3 — в последнюю очередь; без prio — сразу, мимо очереди. */
  function bg(prio, fn) {
    if (prio === undefined || prio === null) return fn();
    return new Promise(function (res, rej) { BG.q.push({ prio: +prio || 0, fn: fn, res: res, rej: rej }); bgPump(); });
  }

  function qs(params) {
    var out = [];
    Object.keys(params || {}).forEach(function (k) {
      if (params[k] === undefined || params[k] === null) return;
      out.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
    });
    return out.length ? '?' + out.join('&') : '';
  }

  /* Ограничиваем и получение ответа, и чтение тела, и паузы перед повтором. */
  function withDeadline(url, ms, run) {
    if (!ms) return run(null);
    var controller = new AbortController(), timer;
    var timeout = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        var error = new DiskError(0, 'нет ответа за ' + Math.round(ms / 1000) + ' с', url);
        error.timeout = true;
        reject(error);
        controller.abort();
      }, ms);
    });
    return Promise.race([run(controller.signal), timeout]).finally(function () { clearTimeout(timer); });
  }

  /**
   * fetch с повторами. opts: {method, body, auth (default true), as: 'json'|'blob'|'text'|'raw'}
   */
  function req(url, opts) {
    opts = opts || {};
    var attempt = 0;
    var maxRetries = opts.retries === undefined ? MAX_RETRIES : opts.retries;
    function run(signal) {
      if (signal && signal.aborted) return Promise.reject(new DiskError(0, 'время ожидания истекло', url));
      var headers = {};
      if (opts.auth !== false && token) headers['Authorization'] = 'OAuth ' + token;
      if (opts.contentType) headers['Content-Type'] = opts.contentType;
      /* списки папок — всегда свежие: браузер не должен отдавать старый ответ из кэша
         (Маша, 06.11: загрузила в 04 — съёмка появилась только после Cmd+R) */
      var init = { method: opts.method || 'GET', headers: headers, body: opts.body };
      if (signal) init.signal = signal;
      if (url.indexOf(API) === 0) init.cache = 'no-store';
      return fetch(url, init)
        .then(function (resp) {
          if (resp.ok) {
            if (opts.as === 'raw') return resp;
            if (opts.as === 'blob') return resp.blob();
            if (opts.as === 'text') return resp.text();
            return resp.text().then(function (t) {
              var data = t ? JSON.parse(t) : {};
              data._status = resp.status;
              return data;
            });
          }
          return resp.text().then(function (body) {
            if (resp.status === 429) { BG.n429++; BG.slowUntil = Date.now() + 30000; }   /* Диск просит реже — фон идёт вдвое уже */
            if (RETRY[resp.status] && attempt < maxRetries) {
              var wait = backoff(attempt++, resp.headers.get('Retry-After'));
              return sleep(wait).then(function () { return run(signal); });
            }
            throw new DiskError(resp.status, body, url);
          });
        }, function (netErr) {
          /* сеть оборвалась или CORS — повторяем, потом сдаёмся */
          if ((!signal || !signal.aborted) && attempt < maxRetries) return sleep(backoff(attempt++)).then(function () { return run(signal); });
          throw new DiskError(0, String(netErr && netErr.message || netErr), url);
        });
    }
    return withDeadline(url, opts.timeout, run);
  }

  function api(endpoint, params, method, timeout) {
    return req(API + endpoint + qs(params), { method: method || 'GET', timeout: timeout });
  }

  /* ---------- общие диски ---------- */

  var VD_RE = /^(vd:[^:\/]+:)disk:/;
  function isVd(path) { return VD_RE.test(String(path || '')); }
  /** Корень диска пути: 'disk:' или 'vd:<метка>:disk:' */
  function rootOf(path) { var m = VD_RE.exec(String(path || '')); return m ? m[1] + 'disk:' : 'disk:'; }
  /** Адрес API для пути: '/resources' + sub или '/virtual-disks/resources' + sub */
  function ep(path, sub) { return (isVd(path) ? '/virtual-disks/resources' : '/resources') + (sub || ''); }
  /** Путь из ответа API — к полному виду с меткой общего диска. */
  function vdFix(base, p) {
    if (!isVd(base) || !p || isVd(p)) return p;
    var root = rootOf(base);
    if (p.indexOf('disk:') === 0) return root + p.slice(5);
    if (p.charAt(0) === '/') return root + p;
    return p;
  }
  /** Сырой запрос к API для проверки доступа: {status, text}; без повторов, токен в ответ не попадает. */
  function rawGet(endpoint, params) {
    return fetch(API + endpoint + qs(params), { headers: { Authorization: 'OAuth ' + token } })
      .then(function (r) { return r.text().then(function (t) { return { status: r.status, text: t }; }); },
        function (e) { return { status: 0, text: String(e && e.message || e) }; });
  }

  function isReadyFolder(name) {
    return /^(?:\d{1,2}[_. -]+)?готово$/i.test(String(name || '').trim());
  }

  /** Путь для показа человеку: без «disk:», общий диск — «Общий диск/...» */
  function showPath(p) {
    p = String(p || '');
    if (isVd(p)) return 'Общий диск' + p.replace(VD_RE, '');
    return p.replace(/^disk:/, '');
  }

  /* ---------- чтение ---------- */

  function info() { return api('', {}); }

  /** Содержимое одной папки, все страницы. prio — фоновый запрос с этой очерёдностью (см. очередь выше). */
  function listDir(path, previewSize, prio) {
    return bg(prio, function () { return listDirNow(path, previewSize); });
  }
  function listDirNow(path, previewSize) {
    var out = [], page = 500;
    function next(offset) {
      return api(ep(path), {
        path: path, limit: page, offset: offset, sort: 'name',
        preview_size: previewSize || null, preview_crop: previewSize ? 'false' : null
      }, 'GET', 20000).then(function (d) {
        var emb = d._embedded || {};
        var items = emb.items || [];
        if (isVd(path)) items.forEach(function (it) { it.path = vdFix(path, it.path); });
        out = out.concat(items);
        var total = emb.total || 0;
        if (items.length && offset + items.length < total) return next(offset + items.length);
        return out;
      });
    }
    return next(0);
  }

  /** Начало папки — одна страница (limit), без остальных: когда нужно только «есть ли тут что-нибудь». -> {items, total} */
  function listHead(path, limit, prio) {
    return bg(prio, function () {
      return api(ep(path), { path: path, limit: limit || 50, offset: 0, sort: 'name' }).then(function (d) {
        var emb = d._embedded || {}, items = emb.items || [];
        if (isVd(path)) items.forEach(function (it) { it.path = vdFix(path, it.path); });
        return { items: items, total: emb.total || items.length };
      });
    });
  }

  /** Папка и что в ней, одним запросом: {props: свойства самой папки, items: [...]} (до 200 записей). */
  function dirWithProps(path, prio) {
    return bg(prio, function () {
      return api(ep(path), { path: path, limit: 200, offset: 0, sort: 'name' }).then(function (d) {
        var emb = d._embedded || {}, items = emb.items || [];
        if (isVd(path)) items.forEach(function (it) { it.path = vdFix(path, it.path); });
        return { props: d.custom_properties || {}, items: items };
      });
    });
  }

  /** Свойства самой папки (custom_properties), без её содержимого: {} — свойств нет. */
  function props(path, prio) {
    return bg(prio, function () {
      return api(ep(path), { path: path, limit: 0, fields: 'name,type,custom_properties' }).then(function (d) { return d.custom_properties || {}; });
    });
  }

  /** Витрина: папки съёмок в архиве, свежие сверху. */
  function listShoots(archive) {
    return listDir(archive).then(function (items) {
      return items.filter(function (r) { return r.type === 'dir' && r.name.charAt(0) !== '_' && !isReadyFolder(r.name); })
        .sort(function (a, b) { return a.modified < b.modified ? 1 : -1; });
    });
  }

  /**
   * Все JPEG и PNG съёмки рекурсивно; служебные «_*» и «Ретушь» пропускаем.
   * Папки обходим в несколько потоков (по умолчанию 4) — на съёмках с
   * десятками папок последовательный обход шёл минутами.
   * previewSize === false — без ссылок на превью (их отдаёт прослойка).
   */
  var JUNK_RE = /^(\.DS_Store|\._.*|Thumbs\.db|desktop\.ini|\.localized)$/i;

  /* allFiles — все файлы (видео и прочее), кроме системного мусора */
  function walkPhotos(root, previewSize, parallel, allFiles, prio, onDirs) {
    var out = [], queue = [root], active = 0, limit = parallel || 4, failed = null;
    out.dirs = [];   /* все папки съёмки (и пустые) — для карточек по папкам артикулов */
    out.dirProps = {};   /* метки папок (custom_properties) — «скачано» в «Сайте» и т. п. */
    var ps = previewSize === false ? null : (previewSize || 'XL');
    return new Promise(function (resolve, reject) {
      function pump() {
        if (failed) return;
        if (!queue.length && !active) {
          out.sort(function (a, b) { return a.path < b.path ? -1 : 1; });
          out.dirs.sort();
          resolve(out);
          return;
        }
        while (active < limit && queue.length) {
          var path = queue.shift();
          active++;
          listDir(path, ps, prio).then(function (items) {
            if (failed) return;
            var prevDirs = out.dirs.length;
            items.forEach(function (r) {
              if (r.type === 'dir') {
                if (r.name.charAt(0) === '_' || r.name === RETOUCH_DIR || isReadyFolder(r.name)) return;
                queue.push(r.path);
                out.dirs.push(r.path);
                if (r.custom_properties) out.dirProps[r.path] = r.custom_properties;
              } else if (allFiles ? !JUNK_RE.test(r.name) && r.name !== STATE_FILE : PHOTO_RE.test(r.name)) {
                out.push(r);
              }
            });
            if (onDirs && out.dirs.length > prevDirs) onDirs(out.dirs.slice(prevDirs));
            active--;
            pump();
          }, function (e) { failed = e; reject(e); });
        }
      }
      pump();
    });
  }

  /** Превью приватного файла: нужна авторизация. */
  /* сеть/CORS не повторяем долго: при отказе есть запасной путь через скачивание */
  function previewBlob(previewUrl) { return req(previewUrl, { as: 'blob', retries: 1 }); }

  function downloadHref(path, timeout) {
    return api(ep(path, '/download'), { path: path }, 'GET', timeout).then(function (d) { return d.href; });
  }

  /** Скачать файл целиком. Ссылку берём свежую перед каждым файлом. */
  function downloadBlob(path, expectedSize) {
    var attempt = 0;
    function run() {
      return downloadHref(path).then(function (href) {
        return req(href, { auth: false, as: 'blob' });
      }).then(function (blob) {
        if (expectedSize && blob.size !== expectedSize) {
          if (attempt++ < MAX_RETRIES) return run();
          throw new DiskError(0, 'Файл скачался не полностью: ' + path, path);
        }
        return blob;
      });
    }
    return run();
  }

  /* ---------- запись ---------- */

  function ensureDir(path) {
    var root = rootOf(path);
    var parts = path.slice(root.length).split('/').filter(Boolean);
    var cur = root;
    return parts.reduce(function (p, part) {
      return p.then(function () {
        cur += '/' + part;
        return api(ep(cur), { path: cur }, 'PUT').catch(function (e) {
          if (e.status !== 409) throw e;
        });
      });
    }, Promise.resolve());
  }

  /** Одна папка (родитель уже есть); уже есть — не ошибка. */
  function mkdir(path) {
    return api(ep(path), { path: path }, 'PUT').catch(function (e) { if (e.status !== 409) throw e; });
  }

  /** Залить файл. onProgress(загружено байт) — по ходу загрузки (XHR: у fetch нет прогресса отправки). */
  function uploadBlob(path, blob, overwrite, onProgress) {
    return api(ep(path, '/upload'), { path: path, overwrite: overwrite === false ? 'false' : 'true' })
      .then(function (d) {
        if (!onProgress || typeof XMLHttpRequest === 'undefined') return req(d.href, { method: 'PUT', body: blob, auth: false, as: 'text' });
        return new Promise(function (resolve, reject) {
          var x = new XMLHttpRequest();
          x.open('PUT', d.href);
          x.upload.onprogress = function (e) { if (e.lengthComputable || e.loaded) onProgress(e.loaded); };
          x.onload = function () {
            if (x.status >= 200 && x.status < 300) { onProgress(blob.size); resolve(x.responseText); }
            else reject(new DiskError(x.status, x.responseText, d.href));
          };
          x.onerror = function () { reject(new DiskError(0, 'сеть оборвалась при загрузке', d.href)); };
          x.send(blob);
        });
      });
  }

  function waitOperation(href) {
    var t0 = Date.now();
    function poll() {
      return req(href).then(function (d) {
        if (d.status === 'success') return 'success';
        if (d.status === 'failed') throw new DiskError(0, 'Операция на Диске не удалась', href);
        if (Date.now() - t0 > 600000) throw new DiskError(0, 'Операция на Диске не завершилась вовремя', href);
        return sleep(1000).then(poll);
      });
    }
    return poll();
  }

  /**
   * Копия на Диске. Возвращает 'done' | 'exists'.
   * Основной путь — POST /resources/copy. Если браузер не пропускает POST
   * (CORS), запасной путь: скачать и залить копию.
   */
  function copy(src, dst) {
    return api(ep(isVd(src) ? src : dst, '/copy'), { from: src, path: dst, overwrite: 'false' }, 'POST')
      .then(function (d) {
        if (d._status === 202 && d.href) return waitOperation(d.href).then(function () { return 'done'; });
        return 'done';
      }, function (e) {
        if (e.status === 409) return 'exists';
        if (e.status === 0) {   /* POST не прошёл из браузера — копируем через скачивание */
          return downloadBlob(src).then(function (blob) { return uploadBlob(dst, blob, false); })
            .then(function () { return 'done'; }, function (e2) {
              if (e2.status === 409) return 'exists';
              throw e2;
            });
        }
        throw e;
      });
  }

  /** В Корзину Диска (не навсегда: Диск хранит её 30 дней). Через прослойку пачками по 50, без неё — по одному.
      Возвращает [{path, status: 'done'|'gone'|'failed', error}]. */
  function trash(paths, timeout) {
    paths = (paths || []).slice();
    if (!paths.length) return Promise.resolve([]);
    if (proxy) {
      var out = [], chunks = [];
      for (var i = 0; i < paths.length; i += 50) chunks.push(paths.slice(i, i + 50));
      return chunks.reduce(function (p, ch) {
        return p.then(function () {
          return proxyReq({ a: 'trash' }, { method: 'POST', body: { paths: ch }, as: 'json', timeout: timeout }).then(function (r) { out = out.concat((r && r.results) || []); });
        });
      }, Promise.resolve()).then(function () { return out; });
    }
    return paths.reduce(function (p, path) {
      return p.then(function (acc) {
        return api(ep(path), { path: path, permanently: 'false' }, 'DELETE').then(function (d) {
          if (d._status === 202 && d.href) return waitOperation(d.href).then(function () { acc.push({ path: path, status: 'done' }); return acc; });
          acc.push({ path: path, status: 'done' }); return acc;
        }, function (e) {
          acc.push({ path: path, status: e.status === 404 ? 'gone' : 'failed', error: String(e.body || e.message || e.status) });
          return acc;
        });
      });
    }, Promise.resolve([]));
  }

  /** Загрузка в исходники через Облако: body {op: start|done|fetch, ...} (см. proxy/index.js doCloudUp). */
  function proxyCloudUp(body) {
    return proxyReq({ a: 'cloudup' }, { method: 'POST', body: body, as: 'json' });
  }

  /** Состояние операции Диска по её адресу: 'success' | 'failed' | 'in-progress'. */
  function opStatus(href) {
    return req(href, { retries: 1 }).then(function (d) { return d.status || 'in-progress'; });
  }

  /** Удалить свой служебный временный файл насовсем (не данные пользователя). */
  function removeTemp(path) {
    return api(ep(path), { path: path, permanently: 'true' }, 'DELETE').catch(function (e) { if (e.status !== 404) throw e; });
  }

  /** Ссылки на загрузку пробных файлов в Облако (проверка скорости). */
  function proxySpeedUrls(n) {
    return proxyReq({ a: 'speedurls', n: String(n) }, { as: 'json' });
  }

  /** Адрес, куда PUT-ом заливать файл на Диск (для своей загрузки с отменой). */
  function uploadHref(path, overwrite) {
    return api(ep(path, '/upload'), { path: path, overwrite: overwrite === false ? 'false' : 'true' }).then(function (d) { return d.href; });
  }

  /** CRC куска файла Диска (для больших файлов в архиве). */
  function proxyCrc(body, timeout) {
    return proxyReq({ a: 'crc' }, { method: 'POST', body: body, as: 'json', timeout: timeout });
  }

  /** Кусок одного архива (см. proxy/index.js doZipPart). */
  function proxyZipPart(body, timeout) {
    /* Повтором той же части и сообщением о нём управляет сборка ZIP. */
    return proxyReq({ a: 'zippart' }, { method: 'POST', body: body, as: 'json', timeout: timeout, retries: 0 });
  }

  /** Свойства для проверки содержимого, идентичности и меток операций. */
  function meta(path) {
    return api(ep(path), { path: path, fields: 'name,size,type,md5,sha256,modified,resource_id,custom_properties' }, 'GET', 15000);
  }

  /** Перенести на Диске [{from, path}] (папки назначения создаются). */
  function proxyMove(items, timeout) {
    return proxyReq({ a: 'move' }, { method: 'POST', body: { items: items }, as: 'json', timeout: timeout });
  }

  /* ---------- общий файл отбора ---------- */

  function statePath(shoot) { return shoot.replace(/\/+$/, '') + '/' + STATE_FILE; }

  /** Ревизия файла отбора (md5 на Диске) или '' если файла нет. */
  function stateRev(shoot) {
    return api(ep(shoot), { path: statePath(shoot) }).then(function (m) { return m.md5 || m.modified || ''; },
      function (e) { if (e.status === 404) return ''; throw e; });
  }

  /* ---------- прослойка ----------
     Сервер файлов Яндекса не отдаёт содержимое страницам с чужих сайтов,
     а копирование (POST) не проходит из браузера. Это делает прослойка. */

  function proxyReq(params, opts) {
    opts = opts || {};
    var attempt = 0;
    var httpRetries = opts.retries === undefined ? 3 : opts.retries;
    var netRetries = opts.retries === undefined ? 2 : opts.retries;
    var url = proxy + qs(params);
    function run(signal) {
      if (signal && signal.aborted) return Promise.reject(new DiskError(0, 'время ожидания истекло', url));
      var init = { method: opts.method || 'GET', headers: { 'X-Disk-Token': token } };
      if (signal) init.signal = signal;
      if (opts.body !== undefined) {
        init.body = JSON.stringify(opts.body);
        init.headers['Content-Type'] = 'application/json';
      }
      return fetch(url, init).then(function (resp) {
        if (resp.ok) return opts.as === 'json' ? resp.json() : resp.blob();
        return resp.text().then(function (body) {
          /* ответ прослойки виден в консоли целиком — по нему и разбираемся */
          if (window.console) console.warn('[CP] прослойка ' + (params.a || '') + ' ' + (params.path || '') + ' -> HTTP ' + resp.status + ': ' + String(body).slice(0, 500));
          if (RETRY[resp.status] && attempt < httpRetries) return sleep(backoff(attempt++)).then(function () { return run(signal); });
          throw new DiskError(resp.status, body, url);
        });
      }, function (netErr) {
        if ((!signal || !signal.aborted) && attempt < netRetries) return sleep(backoff(attempt++)).then(function () { return run(signal); });
        throw new DiskError(0, String(netErr && netErr.message || netErr), url);
      });
    }
    return withDeadline(url, opts.timeout, run);
  }

  function proxyPreview(path, size) { return proxyReq({ a: 'preview', path: path, size: size || 'XL' }); }
  function proxyFile(path) { return proxyReq({ a: 'file', path: path }); }
  /** Собрать ZIP из файлов Диска и положить на Диск: entries [{from, name, size}] -> {path, bytes, files, ms} */
  function proxyZip(target, entries, timeout) {
    return proxyReq({ a: 'zip' }, { method: 'POST', body: { target: target, entries: entries }, as: 'json', timeout: timeout });
  }
  /** Крупный файл в облако частями: body {op: start|part|done|abort, ...} */
  function proxyMpu(body, timeout) {
    return proxyReq({ a: 'mpu' }, { method: 'POST', body: body, as: 'json', timeout: timeout });
  }
  /** Замер скорости чтения кадров и загрузки на Диск: paths -> отчёт */
  function proxyBench(paths, dir) {
    return proxyReq({ a: 'bench' }, { method: 'POST', body: { files: paths, dir: dir }, as: 'json' });
  }
  /** Диагностика: как Яндекс отвечает на ссылку скачивания path. */
  function proxyDlTest(path) { return proxyReq({ a: 'dltest', path: path }, { as: 'json' }); }
  /** Пачка превью: -> {items:[{path, type, data(base64)} | {path, status, error}]} */
  function proxyPreviews(paths, size) {
    return proxyReq({ a: 'previews' }, { method: 'POST', body: { paths: paths, size: size || 'XL' }, as: 'json' });
  }
  /** items: [{from, path}], dirs: [папки создать заранее] -> {results:[{from, status}]} */
  /** Свойства папки (сводка съёмки): {cp_sum: '...'}; null — удалить ключ. */
  function proxyProps(path, props, timeout) {
    return proxyReq({ a: 'props' }, { method: 'POST', body: { path: path, props: props }, as: 'json', timeout: timeout });
  }

  function proxyCopy(items, dirs, timeout) {
    return proxyReq({ a: 'copy' }, { method: 'POST', body: { items: items, dirs: dirs || [] }, as: 'json', timeout: timeout });
  }

  /** {data, rev}; data = null если отбора ещё нет. */
  function readState(shoot) {
    return stateRev(shoot).then(function (rev) {
      if (!rev) return { data: null, rev: '' };
      return (proxy ? proxyFile(statePath(shoot)) : downloadBlob(statePath(shoot))).then(function (b) { return b.text(); })
        .then(function (t) { return { data: JSON.parse(t), rev: rev }; });
    });
  }

  /**
   * Записать отбор, если с момента чтения его никто не менял.
   * Конфликт -> reject({conflict:true, data, rev}) со свежей версией.
   */
  function writeState(shoot, data, baseRev) {
    return stateRev(shoot).then(function (rev) {
      if (rev !== baseRev) {
        return readState(shoot).then(function (cur) {
          throw { conflict: true, data: cur.data, rev: cur.rev };
        });
      }
      var blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
      return uploadBlob(statePath(shoot), blob, true).then(function () { return stateRev(shoot); });
    });
  }

  function safeName(name) {
    var s = String(name || '').replace(/[<>:"\/\\|?*\x00-\x1f]/g, '_').replace(/^[\s.]+|[\s.]+$/g, '');
    return s || '_';
  }

  return {
    setToken: function (t) { token = t || ''; },
    setProxy: function (u) { proxy = (u || '').replace(/\/+$/, ''); },
    hasProxy: function () { return !!proxy; },
    proxyPreview: proxyPreview, proxyPreviews: proxyPreviews, proxyDlTest: proxyDlTest, proxyZip: proxyZip, proxyBench: proxyBench, proxyMpu: proxyMpu, proxyFile: proxyFile, proxyCopy: proxyCopy, proxyProps: proxyProps,
    proxyDiagnostics: function (report) { return proxyReq({ a: 'client-report' }, { method: 'POST', body: report, as: 'json', timeout: 8000, retries: 0 }); },
    hasToken: function () { return !!token; },
    isPhoto: function (name) { return PHOTO_RE.test(name || ''); },
    mkdir: mkdir,
    DiskError: DiskError,
    STATE_FILE: STATE_FILE, RETOUCH_DIR: RETOUCH_DIR,
    info: info, listDir: listDir, listHead: listHead, dirWithProps: dirWithProps, props: props, listShoots: listShoots, walkPhotos: walkPhotos,
    bg: bg, bgStat: function () { return { run: BG.run, queued: BG.q.length, n429: BG.n429, slow: Date.now() < BG.slowUntil }; },
    previewBlob: previewBlob, downloadHref: downloadHref, downloadBlob: downloadBlob,
    ensureDir: ensureDir, uploadBlob: uploadBlob, copy: copy, waitOperation: waitOperation,
    readState: readState, writeState: writeState, stateRev: stateRev, safeName: safeName,
    isVd: isVd, rootOf: rootOf, showPath: showPath, isReadyFolder: isReadyFolder, rawGet: rawGet,
    trash: trash, proxyMove: proxyMove, proxyZipPart: proxyZipPart, proxyCrc: proxyCrc, meta: meta, proxySpeedUrls: proxySpeedUrls, uploadHref: uploadHref, proxyCloudUp: proxyCloudUp, opStatus: opStatus, removeTemp: removeTemp
  };
})();
