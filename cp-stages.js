/* ============================================================
   cp-stages.js — витрина: что нужно сделать со съёмкой (06.11.2026)

   Маша: «важно сейчас сделать фильтр отбор / ретушь / согласование,
   чтобы можно было фильтровать съёмки по принципу того, что нужно
   сделать с ними — или с их частью; имеется в виду на витрине».

   Сводка съёмки — одна строка в свойствах её папки на Диске
   (custom_properties.cp_sum, пишет прослойка). Витрина получает её тем
   же запросом, что и список съёмок, — без чтения каждого отбора.
   Пишется после каждого сохранения отбора (если поменялась). У съёмок
   без сводки витрина в фоне читает отбор сама, считает и записывает —
   один раз, дальше сводка уже лежит в папке.

   Стадии артикула (Маша, 06.11: «отбор — это когда артикулы в папке есть,
   а карточки не собраны и на согласование не отправлены; всё, что до
   согласования, — отбор»; «скачано, загружено»):
     отбор        — артикул есть в папках съёмки, а карточки нет, или
                    карточка есть, но не отправлена дальше;
     согласование — карточка на согласовании;
     ретушь       — отправлена на ретушь, ретушёр ещё не забрал все кадры;
     забрали      — у карточки появился ретушёр (буква); вместо
                    «скачано», которое временно не показываем;
     проверка     — ретушь сдана на приёмку, ждёт согласования
                    (на доработке — снова «ретушь»);
     загружено    — согласовано и лежит в «Сайте» (или нашлось там при
                    проверке сдачи);
     брак         — карточка в браке (пересъём).
   Артикулы — папки артикулов по «Структуре съёмок» и карточки товара
   (по коду); у артикула с несколькими карточками — самая дальняя стадия.
   В съёмках без папок артикулов (имидж) артикул — карточка с кадрами.

   Фильтры в шапке (съёмка попадает во все подходящие):
     Отбор — есть артикулы в отборе (или отбора нет совсем);
     Согласование — есть карточки или кадры на согласовании;
     Ретушь — есть карточки на ретуши, которые ещё никто не забрал;
     Проверка — есть сданная ретушь, которую ещё не согласовали;
     Не начаты — ни одной карточки с кадрами; Сданы — все артикулы
     загружены (или в браке); В работе — остальные.
   ============================================================ */

var CP_SUM_KEY = 'cp_sum';
CP.sumWritten = {};       /* путь съёмки -> последняя записанная строка сводки */
CP.stageFilter = cpGet('cp_stage', '') || '';

/** Коды артикулов по папкам съёмки (как у карточек товара по папкам, cp-rules.js). */
function cpArticleCodes(shootPath, shootName, files) {
  var codes = {};
  var type = typeof cpShootType === 'function' ? cpShootType(shootName) : null;
  if (!files) return codes;
  var legacy = type && type.roles.indexOf('артикул') !== -1;
  var root = shootPath.replace(/\/+$/, '') + '/';
  var rel = function (p) { return p.indexOf(root) === 0 ? p.slice(root.length) : ''; };
  (files.dirs || []).forEach(function (d) {
    var r = rel(d);
    if (!r || r === CP_EXTRA_FRAMES || r.indexOf(CP_EXTRA_FRAMES + '/') === 0) return;
    var six = typeof cpSourceArticle === 'function' && cpSourceArticle(r);
    var f = six ? { code: six.code, articlePath: six.dir } : legacy ? cpFacets(type, r + '/x') : {};
    if (f.code && f.articlePath === r) codes[f.code] = true;
  });
  files.forEach(function (f) {
    var relative = rel(f.path);
    if (relative.indexOf(CP_EXTRA_FRAMES + '/') === 0) return;
    var six = typeof cpSourceArticle === 'function' && relative.indexOf('/') !== -1 && cpSourceArticle(cpParentDir(relative));
    var x = six ? { code: six.code, articlePath: six.dir } : legacy ? cpFacets(type, rel(f.path)) : {};
    if (x.code && x.articlePath) codes[x.code] = true;
  });
  return codes;
}

/**
 * Сводка съёмки. data — отбор (может быть null: отбора нет),
 * codes — коды артикулов по папкам ({} — неизвестно или их нет).
 */
function cpShootSummary(data, codes) {
  data = data || {};
  codes = codes || {};
  var letters = typeof cpRetoucherTags === 'function' ? cpRetoucherTags() : [];
  var hasLetter = function (c) { return (c.tags || []).some(function (t) { return letters.indexOf(t) !== -1; }); };
  var cp = (data.meta || {}).cp || {};
  var status = cp.status || {}, cardStatus = cp.cardStatus || {}, dl = cp.downloads || {}, del = cp.delivered || {}, rv = cp.rv || {};
  var s = { cards: 0, filled: 0, empty: 0, rt: 0, ra: 0, ap: 0, rs: 0, del: Object.keys(del).length, rc: 0, rv: 0, k: [0, 0, 0, 0, 0, 0, 0] };
  Object.keys(rv).forEach(function (id) { var l = rv[id] || []; if (l.length && l[l.length - 1].status === 'review') s.rv++; });
  var cards = data.cards || [];
  var pidsOf = function (c) { return c.mode === 'auto' ? (c.pids || []) : (c.slots || []).map(function (x) { return x.pid; }).filter(Boolean); };
  var stageOf = function (c) {
    var ps = pidsOf(c), cs = cardStatus[c.id] && cardStatus[c.id].s;
    var vl = rv[c.id] || [], last = vl[vl.length - 1];
    if (cs === 'reshoot') return 6;
    if (del[c.id]) return 5;
    if (last && last.status === 'review') return 4;
    if (last && last.status === 'rework') return 2;
    if (hasLetter(c)) return 3;
    if (cs === 'retouch') return 2;
    if (cs === 'approval') return 1;
    return 0;
  };
  /* артикулы: папки + карточки товара по коду; стадия — самая дальняя из его карточек */
  var art = {};
  Object.keys(codes).forEach(function (code) { art[code] = 0; });
  var product = cards.filter(function (c) { return c.cpArticle || c.cpAuto; });
  if (product.length || Object.keys(codes).length) {
    product.forEach(function (c) {
      var code = c.cpArticle || c.title || c.id;
      art[code] = Math.max(art[code] || 0, stageOf(c));
    });
    Object.keys(art).forEach(function (code) { s.k[art[code]]++; });
  } else {
    cards.forEach(function (c) { if (pidsOf(c).length) s.k[stageOf(c)]++; });
  }
  cards.forEach(function (c) {
    s.cards++;
    var pids = pidsOf(c);
    if (pids.length) s.filled++;
    else if (c.cpArticle || c.cpAuto) s.empty++;
    if (cardStatus[c.id] && cardStatus[c.id].s === 'approval') s.ap++;
    if (pids.length && cardStatus[c.id] && cardStatus[c.id].s === 'retouch') s.rc++;
  });
  Object.keys(status).forEach(function (pid) {
    var st = status[pid].s;
    if (st === 'retouch') { s.ra++; if (!(dl[pid] && dl[pid].n)) s.rt++; }
    else if (st === 'reshoot') s.rs++;
    else if (st === 'approval' && !s.ap) s.ap = -1;   /* кадры на согласовании без карточки */
  });
  if (s.ap < 0) s.ap = 1;
  return s;
}

function cpSumEncode(s) {
  return 'v5;n=' + s.cards + ';f=' + s.filled + ';e=' + s.empty + ';rt=' + s.rt + ';ra=' + s.ra + ';ap=' + s.ap + ';rs=' + s.rs + ';d=' + s.del + ';rc=' + s.rc + ';rv=' + s.rv + ';k=' + s.k.join(',');
}

/* старые версии сводки (без стадий артикулов по папкам) не берём — пересчитываются в фоне */
function cpSumDecode(str) {
  if (!str || !/^v5;/.test(str)) return null;
  var m = {}, k = [0, 0, 0, 0, 0, 0, 0];
  str.split(';').slice(1).forEach(function (kv) {
    var p = kv.split('=');
    if (p[0] === 'k') k = p[1].split(',').map(function (x) { return +x || 0; });
    else m[p[0]] = +p[1] || 0;
  });
  return { cards: m.n || 0, filled: m.f || 0, empty: m.e || 0, rt: m.rt || 0, ra: m.ra || 0, ap: m.ap || 0, rs: m.rs || 0, del: m.d || 0, rc: m.rc || 0, rv: m.rv || 0, k: k };
}

/** Что нужно сделать со съёмкой (для фильтров). */
function cpStagesOf(sum) {
  if (!sum) return null;
  return {
    select: sum.k[0] > 0 || sum.filled === 0,
    approval: sum.ap > 0,
    retouch: sum.k[2] + sum.k[3] > 0,
    review: sum.rv > 0,
    site: sum.k[5] > 0
  };
}

/* ---------- запись сводки после сохранения отбора ---------- */

/** Записать сводку; папки съёмки берутся из обхода (он кэшируется на 5 минут). */
function cpWriteSummary(shootPath, data, force, shootName) {
  if (!CPDisk.hasProxy() || cpIsRetouchPath(shootPath)) return Promise.resolve();
  var name = shootName || shootPath.split('/').pop();
  return cpWalk(shootPath).then(function (files) { return files; }, function () { return null; }).then(function (files) {
    var str = cpSumEncode(cpShootSummary(data, cpArticleCodes(shootPath, name, files)));
    if (CP.sumNone) delete CP.sumNone[shootPath];   /* отбор есть — отметка «считать нечего» к съёмке больше не относится */
    if (!force && CP.sumWritten[shootPath] === str) return;
    return CPDisk.proxyProps(shootPath, { cp_sum: str }).then(function () {
      CP.sumWritten[shootPath] = str;
      /* витрина уже загружена — обновляем строку этой съёмки */
      (CP.shoots || []).forEach(function (d) {
        if (d.path === shootPath) { d.custom_properties = d.custom_properties || {}; d.custom_properties.cp_sum = str; }
      });
    }, function (e) {
      if (window.console) console.warn('[CP] сводка съёмки не записалась', shootPath, e && (e.body || e.message));
    });
  });
}

CPDisk.writeState = (function (orig) {
  return function (shoot, data, rev) {
    return orig.apply(this, arguments).then(function (r) {
      cpWriteSummary(String(shoot).replace(/\/+$/, ''), data);
      return r;
    });
  };
})(CPDisk.writeState);

/* ---------- витрина: фильтр и строка «что нужно сделать» ---------- */

function cpSumOf(d) {
  return cpSumDecode(d.custom_properties && d.custom_properties[CP_SUM_KEY]) || d.cpSum || null;
}

/* ---------- фильтры витрины = этапы = папки на Диске ----------
   Маша, 06.11.2026: «название фильтра совпадает с названием папки на
   Диске… наш фильтр — это папка… есть съёмки активные, которые ждут
   чего-то; их нейминг появляется на соответствующем этапе». Фильтры:
     <папка архива> (01_ИСХОДНИКИ) — все съёмки;
     Отбор — промежуточный этап внутри исходников (по сводке отбора);
     <папка согласования> (02_…), <ретуши> (03_…), <проверки> (04_…),
     <сайта> (05_…) — съёмки, у которых папка есть в этой папке этапа
     (очерёдность «!_», «1_» в начале имени не мешает; в «Сайте» съёмка
     может лежать глубже: дата / буква_номер / съёмка).
   Папка этапа не задана — фильтр по сводке отбора, с обычным названием. */

CP.stagePresence = {};   /* ключ этапа -> {имя съёмки в нижнем регистре: true} */

var CP_STAGE_SETTING = { approval: 'approve', retouch: 'retouch', review: 'retouched', site: 'site' };
var CP_STAGE_DEFAULT = { approval: 'Согласование', retouch: 'Ретушь', review: 'Проверка ретуши', site: 'Сайт', reshoot: 'Брак' };

function cpFolderBase(path) { return path ? String(path).replace(/\/+$/, '').split('/').pop() : ''; }
function cpStageLabel(key) { return cpFolderBase(CP.settings && CP.settings[CP_STAGE_SETTING[key]]) || CP_STAGE_DEFAULT[key]; }

/** Папка даты в «Сайте» старше окна опроса (cp-site.js: CP.siteRecentDays, 7 дней). Не дата — не старая. */
function cpSiteTooOld(name) {
  if (typeof cpSiteDateName !== 'function' || typeof cpSiteRecentFrom !== 'function') return false;
  var d = cpSiteDateName(name);
  return !!d && d < cpSiteRecentFrom();
}

CP.siteFreshDates = 2;   /* сколько самых свежих папок-дат «Сайта» перечитывать при каждой сверке */

/** Какие съёмки лежат в папках этапов: по одному обходу на этап (до 3 уровней). */
/* запомненное про старые даты «Сайта» — в браузере, отдельно для каждой папки исходников */
function cpSiteOldKey(archive) { return 'cp_site_old_v3:' + archive; }
function cpSiteOldCache(archive) {
  if (CP.siteOld && CP.siteOldFor === archive) return CP.siteOld;
  try { return JSON.parse(localStorage.getItem(cpSiteOldKey(archive)) || '{}') || {}; } catch (e) { return {}; }
}
function cpSiteOldSave(archive, cache) {
  try { localStorage.setItem(cpSiteOldKey(archive), JSON.stringify(cache)); } catch (e) { if (window.console) console.warn('[CP] старые даты «Сайта» не запомнились', e && e.message); }
}
/** «Обновить» на витрине: старые даты «Сайта» читаются заново. */
function cpSiteOldReset() {
  CP.siteHas = {};
  CP.siteOld = null; CP.siteOldOf = {}; CP.siteOldFor = '';
  try { localStorage.removeItem(cpSiteOldKey(CP.archive)); } catch (e) { }
}

/* ---------- что программа только что сделала сама — видно сразу ----------
   Маша, 10.11.2026: «перемещала предметку из исходников в ретушь — не переместилась… переместилось,
   нужно было подождать, пока прогрузится. Надо с этим лагом что-то сделать». Витрина узнавала о
   новых файлах на этапе только из сверки с Диском (раз в 40 секунд), а Яндекс ещё и показывает
   новую папку в списке не сразу — сверка, прошедшая в эти секунды, стирала даже то, что витрина
   уже показала. Теперь действие программы (отправили на ретушь, на согласование, сдали, на сайт)
   записывается как свежая отметка: она видна сразу и две минуты переживает сверки, пока Диск
   не начнёт показывать папку сам. */
CP.stageRecent = {};       /* этап -> {съёмка (строчными): {ts, dirs: [папки], codes: {код: ''}}} */
CP.stageRecentMs = 120000;

/** Программа только что положила файлы съёмки на этап (dir — её папка там, codes — артикулы). */
function cpStageNote(key, shootName, dir, codes) {
  var low = String(shootName).toLowerCase();
  var r = CP.stageRecent[key] = CP.stageRecent[key] || {};
  var x = r[low] = r[low] || { dirs: [], codes: {} };
  x.ts = Date.now();
  if (dir && x.dirs.indexOf(dir) === -1) x.dirs.push(dir);
  (codes || []).forEach(function (c) { if (c && x.codes[c] === undefined) x.codes[c] = ''; });
  CP.stageTouched = x.ts;
  cpStageRecentApply();
}

/** Наложить свежие отметки на то, что прочитано с Диска; старше двух минут — забыть. */
function cpStageRecentApply() {
  var now = Date.now();
  CP.stagePresence = CP.stagePresence || {};
  CP.stagePaths = CP.stagePaths || {};
  Object.keys(CP.stageRecent).forEach(function (key) {
    var r = CP.stageRecent[key];
    /* только этапы, у которых есть папка в настройках: без неё этап считается по отметкам программы, а не по папкам */
    if (!(CP.settings && CP.settings[CP_STAGE_SETTING[key]])) return;
    Object.keys(r).forEach(function (low) {
      var x = r[low];
      if (now - x.ts > CP.stageRecentMs) { delete r[low]; return; }
      (CP.stagePresence[key] = CP.stagePresence[key] || {})[low] = true;
      var w = CP.stagePaths[key] = CP.stagePaths[key] || {};
      x.dirs.forEach(function (d) { if ((w[low] || []).indexOf(d) === -1) w[low] = (w[low] || []).concat([d]); });
      var codes = Object.keys(x.codes);
      /* Подтверждение сайта — по файлам. Отметка о начале копирования не закрывает съёмку. */
      if (codes.length && CP.stageArts && !(key === 'site' && cpCatalog())) {
        var a = CP.stageArts[key] = CP.stageArts[key] || {};
        var c = a[low] = a[low] || {};
        codes.forEach(function (code) { if (c[code] === undefined) c[code] = x.codes[code]; });
      }
    });
  });
}

function cpIsRetouchPath(path) {
  var root = (CP.settings || {}).retouch;
  return !!(root && cpCatalog() && path.indexOf(root + '/') === 0);
}

function cpStageShootName(name) {
  return name.replace(/^(!|\d{1,2})_/, '').replace(/\s*\+\s*$/, '') || name;
}

function cpReadStage(key, archive, s, preview) {
  var root = s[CP_STAGE_SETTING[key]];
  if (!root || CPDisk.isReadyFolder(cpFolderBase(root))) return Promise.resolve([key, null]);
  var known = new Set((CP.shoots || []).map(function (d) { return d.name.toLowerCase(); }));
  if (key === 'site' && CP.stageFor === archive) {
    Object.keys(CP.stagePaths.retouch || {}).forEach(function (low) { known.add(low); });
  }
  var shootLike = /^\d{4}-\d{2}-\d{2}_./;
  var names = Object.create(null), where = Object.create(null), info = {}, top = [];
  var retouchFolders = key === 'retouch' && cpCatalog() ? new Map() : null;
  var retouchGroups = new Set();
  var addShoot = function (into, x, bare) {
    var low = bare.toLowerCase();
    into.names[low] = true;
    (into.where[low] = into.where[low] || []).push(x.path);
    into.info[x.path] = { props: x.custom_properties || {}, modified: x.modified || '' };
  };
  /* «Сайт» читаем в том виде, как туда сдают сейчас (Маша, 10.11.2026: «структура шибанутая — дата /
     буква / номер / съёмка / партия; на время тестирования её сохраняем, программа должна уметь
     читать и её, и ту, которую хотим»): папка съёмки ищется на любом уровне до пятого. */
  var maxDepth = key === 'site' ? 6 : key === 'review' ? 4 : 3;   /* с запасом: «готово» / дата / буква / номер / съёмка (Маша, 10.11: «ещё папки с датами в папке готово») */
  /* Папка без даты могла появиться в 03 уже после обхода старых дат. */
  var manual = Array.from(known).filter(function (low) { return !shootLike.test(low); });
  var oldDates = [];
  var level = function (paths, depth, into, inOld) {
    if (!paths.length || depth > maxDepth) return Promise.resolve();
    return cpPool(paths, 4, function (p) {
      var prio = key === 'retouch' ? 0 : key === 'site' ? 2 : 1;
      /* 404 на корне этапа — ошибка доступа или путь исчез, а не пустой список. */
      return depth === 1 && key === 'retouch' ? CPDisk.listDir(p, null, prio).then(function (items) {
        return items.filter(function (x) { return x.type === 'dir' && !CPDisk.isReadyFolder(x.name); });
      }) : cpListDirs(p, prio, key === 'site');
    }).then(function (lists) {
      var next = [];
      lists.forEach(function (ds) {
        if (depth === 1 && key !== 'site') {
          ds.forEach(function (x) { if (x.name.charAt(0) !== '_') top.push(x.path); });
        }
        /* «Сайт»: среди соседних папок-дат каждый раз читаем только две самых свежих; остальные — из
           запомненного, перечитываем, только если папка даты изменилась (Маша, 11.11.2026: «очень долго
           сверяет сайт — хранить прошлые даты, считывать только последние две, не добавили ли новое») */
        var fresh = {};
        if (key === 'site' && !inOld && typeof cpSiteDateName === 'function') {
          (ds || []).map(function (x) { return { x: x, d: cpSiteDateName(x.name) }; }).filter(function (o) { return o.d; })
            .sort(function (a, b) { return a.d < b.d ? 1 : a.d > b.d ? -1 : 0; })
            .slice(0, CP.siteFreshDates).forEach(function (o) { fresh[o.x.path] = true; });
        }
        (ds || []).forEach(function (x) {
          /* «!_» или «1_» спереди — очерёдность; « +» в конце — пометка, которую ставят руками на Диске
             (скриншот Маши 10.11.2026: «2026-10-14_SV_МОДЕЛЬ_ЖЕН_Andamane +») — это та же съёмка */
          var bare = cpStageShootName(x.name);
          if (x.name.charAt(0) === '_') return;
          if (known.has(bare.toLowerCase()) || shootLike.test(bare)) {
            addShoot(into, x, bare);
            if (retouchFolders) {
              var parent = cpParentDir(x.path);
              while (retouchFolders.has(parent)) {
                retouchGroups.add(parent);
                parent = cpParentDir(parent);
              }
            }
          } else {
            if (retouchFolders) retouchFolders.set(x.path, x);
            /* «Сайт»: папки дат старше 7 дней каждый раз не перечитываем (Маша, 10.11) — берём запомненное, см. ниже */
            if (key === 'site' && !inOld && cpSiteDateName(x.name) && !fresh[x.path]) { oldDates.push({ x: x, depth: depth }); return; }
            next.push(x.path);
          }
        });
      });
      if (preview && key === 'retouch' && next.length) preview(into, depth === 1 ? retouchFolders : null);
      return level(next, depth + 1, into, inOld);
    });
  };
  var cur = { names: names, where: where, info: info };
  /* Старые даты «Сайта»: что там лежит, нужно знать (сдано ли всё — можно ли съёмку в архив), но
     перечитывать их каждые 40 секунд незачем. Читаем один раз и запоминаем в браузере; папка даты
     изменилась (или нажали «Обновить») — читаем её заново. */
  var readOld = function () {
    if (key !== 'site' || !oldDates.length) return;
    var cache = cpSiteOldCache(archive), dirty = false;
    /* папка дня изменилась — или в неё положили дроп (отметка cp_touch: дата папки на Диске от вложенных
       папок не меняется, а дроп, принятый позже, ложится в папку своего дня) — перечитать */
    var sig = function (x) { return (x.modified || '') + ((x.custom_properties || {}).cp_touch ? '|' + x.custom_properties.cp_touch : ''); };
    var todo = oldDates.filter(function (o) { var c = cache[o.x.path]; return !(c && c.mod === sig(o.x) && manual.every(function (n) { return c.manual.indexOf(n) !== -1; }) && Date.now() - c.at < 15 * 60000); });
    if (todo.length && preview) preview(where);
    return cpPool(todo, 2, function (o) {
      var part = { names: {}, where: {}, info: {} };
      return level([o.x.path], o.depth + 1, part, true).then(function () {
        cache[o.x.path] = { mod: sig(o.x), manual: manual, at: Date.now(), where: part.where, info: part.info };
        dirty = true;
      });
    }).then(function () {
      var alive = {};
      oldDates.forEach(function (o) { alive[o.x.path] = true; });
      Object.keys(cache).forEach(function (k) { if (!alive[k]) { delete cache[k]; dirty = true; } });
      var of = {};
      oldDates.forEach(function (o) {
        var c = cache[o.x.path];
        if (!c) return;
        Object.keys(c.where || {}).forEach(function (low) {
          names[low] = true;
          c.where[low].forEach(function (pth) { if ((where[low] = where[low] || []).indexOf(pth) === -1) where[low].push(pth); of[pth] = o.x.path; });
        });
        Object.keys(c.info || {}).forEach(function (pth) { info[pth] = c.info[pth]; });
      });
      CP.siteOld = cache;        /* дата -> что в ней; cp-catalog.js дописывает сюда артикулы */
      CP.siteOldOf = of;         /* папка съёмки в старой дате -> папка даты */
      CP.siteOldFor = archive;
      if (dirty) cpSiteOldSave(archive, cache);
    });
  };
  var roots = [root].concat(key === 'site' ? (s.siteMore || []) : []).filter(function (p) { return !CPDisk.isReadyFolder(cpFolderBase(p)); });
  return level(roots, 1, cur, false).then(readOld).then(function () {
    /* В корне 03 и внутри групп включаем все соседние папки, даже без даты
       и без исходников. Сами группы и подпапки съёмок второй раз не выводим. */
    if (retouchFolders) retouchFolders.forEach(function (x) {
      var parent = cpParentDir(x.path);
      if (!retouchGroups.has(x.path) && (parent === root || retouchGroups.has(parent))) addShoot(cur, x, cpStageShootName(x.name));
    });
    return [key, names, where, info, top];
  }, function (e) { return [key, 'fail', e]; });
}

/* Папки, уже найденные в 03, можно показать, пока читаются вложенные группы.
   До успешного конца обхода оставляем и папки из прошлой сверки. */
function cpPreviewRetouch(archive, root, partial, folders) {
  if (CP.archive !== archive || (CP.settings || {}).retouch !== root) return;
  var same = CP.stageFor === archive, changed = false;
  var where = Object.assign(Object.create(null), same && (CP.stagePaths || {}).retouch);
  var names = Object.assign(Object.create(null), same && CP.stagePresence.retouch, partial.names);
  var info = Object.assign({}, same && (CP.stageInfo || {}).retouch, partial.info);
  /* Сразу после чтения корня показываем и папки без даты. Уже известные
     группы повторно на экране не появляются, пока сверяются вложенные папки. */
  if (folders && folders.size) {
    var groups = new Set(Object.keys(info).map(function (p) { return p.slice(root.length + 1).split('/'); })
      .filter(function (parts) { return parts.length > 1; }).map(function (parts) { return parts[0]; }));
    folders.forEach(function (x) {
      if (groups.has(x.name) || info[x.path]) return;
      var low = cpStageShootName(x.name).toLowerCase();
      where[low] = (where[low] || []).concat(x.path);
      names[low] = true;
      info[x.path] = { props: x.custom_properties || {}, modified: x.modified || '' };
      changed = true;
    });
  }
  Object.keys(partial.where).forEach(function (low) {
    var previous = where[low] || [];
    var additions = partial.where[low].filter(function (path) { return previous.indexOf(path) === -1; });
    if (additions.length) {
      changed = true;
      where[low] = previous.concat(additions);
    }
  });
  if (!changed) return;
  cpApplyStage(archive, ['retouch', names, where, info], true);
}

function cpApplyStage(archive, result, partial) {
  if (CP.archive !== archive) return;
  if (CP.stageFor !== archive) {
    CP.stagePresence = {}; CP.stagePaths = {}; CP.stageInfo = {}; CP.stageTop = {}; CP.stageReadFor = {}; CP.stageFailed = [];
    if (CP.stageFor) CP.stageRecent = {};
    CP.stageFor = archive;
  }
  var k = result[0], value = result[1];
  CP.stageFailed = CP.stageFailed || [];
  if (value === 'fail') {
    if (CP.stageFailed.indexOf(k) === -1) {
      CP.stageFailed.push(k);
      cbToast('Не прочиталась папка этапа: ' + cpStageLabel(k) + ' — показываю, что было, и попробую ещё раз');
    }
    if (window.console) console.warn('[CP] папка этапа не прочиталась: ' + k, result[2] && (result[2].status || result[2].message || result[2]));
  } else {
    if (!partial) {
      CP.stageFailed = CP.stageFailed.filter(function (failed) { return failed !== k; });
      (CP.stageReadFor = CP.stageReadFor || {})[k] = archive;
      (CP.stageTop = CP.stageTop || {})[k] = result[4] || [];
    }
    if (value) { CP.stagePresence[k] = value; CP.stagePaths[k] = result[2]; CP.stageInfo[k] = result[3] || {}; }
    else { delete CP.stagePresence[k]; delete CP.stagePaths[k]; delete CP.stageInfo[k]; }
  }
  cpStageRecentApply();
  cpRenderShoots();
}

/* Список 03 обновляется своей очередью: текущий обход «Сайта» не задерживает новую папку ретуши. */
var _cpRetouchRead = null, _cpRetouchReadAt = 0;
function cpScanRetouch(archive, settings) {
  var root = settings.retouch;
  if (_cpRetouchRead && _cpRetouchRead.archive === archive && _cpRetouchRead.root === root) return _cpRetouchRead.promise;
  var read = { archive: archive, root: root };
  _cpRetouchRead = read;
  _cpRetouchReadAt = Date.now();
  read.promise = cpReadStage('retouch', archive, settings, function (partial, folders) {
    if (_cpRetouchRead === read) cpPreviewRetouch(archive, root, partial, folders);
  }).then(function (result) {
    if (_cpRetouchRead !== read) return;
    _cpRetouchRead = null;
    if ((CP.settings || {}).retouch === root) cpApplyStage(archive, result);
  });
  return read.promise;
}

function cpScanStages() {
  var settings = Object.assign({}, CP.settings), archive = CP.archive;
  var started = new Map();
  var count = function (keys) {
    return typeof cpCountStageArts === 'function' ? Promise.resolve(cpCountStageArts(keys, started)).catch(function (e) { if (window.console) console.warn('[CP] счёт артикулов', e); }) : Promise.resolve();
  };
  var first = ['retouch', 'approval', 'review'];
  var other = function (key) {
    var early = key === 'site' && typeof cpStartFreshSite === 'function' ?
      function (where) { cpStartFreshSite(where, archive, started); } : null;
    return cpReadStage(key, archive, settings, early).then(function (result) {
      if ((CP.settings || {})[CP_STAGE_SETTING[key]] === settings[CP_STAGE_SETTING[key]]) cpApplyStage(archive, result);
    });
  };
  var retouch = cpScanRetouch(archive, settings);
  /* Сайт уже знает имена из 03. Читать 02 и 04 до конца для этого не нужно. */
  var siteDone = retouch.then(function () {
    if (CP.archive === archive) return other('site').then(function () { if (CP.archive === archive) return count(['site']); });
  });
  var stages = Promise.all([retouch, other('approval'), other('review')]).then(function () {
    if (CP.archive === archive) return count(first);
  });
  return Promise.all([stages, siteDone]).then(cpAfterStagesFlush, function (e) { if (window.console) console.warn('[CP] этапы', e); cpAfterStagesFlush(); });
}

/* Что читать после этапов (Маша, 17.11.2026: «и архив читай последним»): 00_АРХИВ — только когда
   этапы и артикулы на них прочитаны, чтобы витрина быстрее доходила до ретуши. Не дождались за
   полторы минуты (папок этапов нет, Диск не отвечает) — читаем всё равно. */
CP.afterStages = [];
function cpAfterStages(fn) {
  CP.afterStages.push(fn);
  setTimeout(function () { var i = CP.afterStages.indexOf(fn); if (i !== -1) { CP.afterStages.splice(i, 1); fn(); } }, CP.afterStagesMaxMs || 90000);
}
function cpAfterStagesFlush() {
  var list = CP.afterStages.splice(0);
  list.forEach(function (fn) { try { fn(); } catch (e) { if (window.console) console.error('[CP] после этапов', e); } });
}

/** В каких фильтрах съёмка; null — ещё не знаем (сводка считается). */
function cpStagesFor(d) {
  var sum = cpSumOf(d);
  var st = sum ? cpStagesOf(sum) : (d.cpSumDone ? { select: true, approval: false, retouch: false, review: false, site: false } : null);
  var name = d.name.toLowerCase(), any = false;
  Object.keys(CP_STAGE_SETTING).forEach(function (key) {
    var pres = CP.stagePresence[key];
    if (!pres) return;
    st = st || { select: false, approval: false, retouch: false, review: false, site: false };
    st[key] = !!pres[name];
    any = true;
  });
  return st;
}

function cpStageList() {
  return [
    { key: '', label: cpFolderBase(CP.archive) || 'Исходники' },
    { key: 'select', label: 'Отбор' },
    { key: 'approval', label: cpStageLabel('approval') },
    { key: 'retouch', label: cpStageLabel('retouch') },
    { key: 'review', label: cpStageLabel('review') },
    { key: 'site', label: cpStageLabel('site') }
  ];
}

(function cpStageBar() {
  var bar = document.getElementById('cpShelfBar');
  if (!bar) return;
  var box = document.createElement('span');
  box.className = 'cp-stages';
  box.id = 'cpStages';
  var search = document.getElementById('cpShelfSearch');
  bar.insertBefore(box, search ? search.nextSibling : null);
  box.addEventListener('click', function (e) {
    var b = e.target.closest('[data-cp-stage]');
    if (!b) return;
    CP.stageFilter = b.getAttribute('data-cp-stage');
    cpSet('cp_stage', CP.stageFilter);
    cpRenderShoots();
    if (CP.stageFilter === 'retouch' && (CP.settings || {}).retouch && Date.now() - _cpRetouchReadAt > 5000) cpScanRetouch(CP.archive, CP.settings);
  });
})();

/* Строки съёмок, которые существуют только в папке ретуши. */
function cpRetouchOnlyShoots(sources) {
  if (!cpCatalog() || CP.stageFor !== CP.archive || !(CP.settings || {}).retouch || !CP.stagePresence.retouch) return [];
  var known = new Set(sources.map(function (d) { return d.name.toLowerCase(); }));
  var paths = (CP.stagePaths || {}).retouch || {}, info = (CP.stageInfo || {}).retouch || {};
  return Object.keys(paths).filter(function (low) {
    return !known.has(low) && CP.stagePresence.retouch[low] && paths[low].length;
  }).map(function (low) {
    var path = paths[low][0], folder = cpFolderBase(path);
    var modified = paths[low].reduce(function (latest, p) {
      var date = (info[p] || {}).modified || '';
      return date > latest ? date : latest;
    }, '');
    return { path: path, name: cpStageShootName(folder), modified: modified, cpRetouchOnly: true };
  });
}

function cpRenderStageBar(retouchOnly) {
  var box = document.getElementById('cpStages');
  if (!box) return;
  var hide = CP.settings && CP.settings.retouch;
  var shoots = (CP.shoots || []).filter(function (d) { return d.path !== hide; });
  var list = cpStageList();
  var counts = { '': shoots.length }, pending = 0;
  list.forEach(function (x) { if (x.key) counts[x.key] = 0; });
  shoots.forEach(function (d) {
    if (!cpSumOf(d) && !d.cpSumDone) pending++;
    var st = cpStagesFor(d);
    if (st) list.forEach(function (x) { if (x.key && st[x.key]) counts[x.key]++; });
  });
  if (counts.retouch !== undefined) counts.retouch += (retouchOnly || cpRetouchOnlyShoots(shoots)).length;
  if (list.every(function (x) { return x.key !== CP.stageFilter; })) CP.stageFilter = '';
  box.innerHTML = list.map(function (s) {
    return '<button data-cp-stage="' + s.key + '"' + (CP.stageFilter === s.key ? ' class="cp-on"' : '') + '>' + cbEsc(s.label)
      + ' <small>' + counts[s.key] + '</small></button>';
  }).join('') + (pending ? '<small class="cp-stages-wait" title="Съёмки без сводки: читаю их отборы">считаю ' + pending + '…</small>' : '');
  if (typeof cpRememberShelfStages === 'function') cpRememberShelfStages();
}

var CP_ART_STAGES = [
  { label: 'отбор', cls: 'k1' }, { stage: 'approval', cls: 'k2' }, { stage: 'retouch', cls: 'k3' },
  { label: 'забрали', cls: 'k4' }, { stage: 'review', cls: 'k7' }, { stage: 'site', cls: 'k5' }, { label: 'брак', cls: 'k6' }
];
function cpArtLabel(i) { var x = CP_ART_STAGES[i]; return x.stage ? cpStageLabel(x.stage) : x.label; }

/** Под съёмкой: сколько артикулов на какой стадии — полоска и подписи с числами. */
function cpArtBar(sum) {
  var k = sum.k || [], n = k.reduce(function (a, b) { return a + b; }, 0);
  if (!n) return '';
  return '<div class="cp-artbar"><div class="cp-artbar-line">' + k.map(function (x, i) {
    return x ? '<i class="cp-' + CP_ART_STAGES[i].cls + '" style="flex:' + x + '" title="' + cbEsc(cpArtLabel(i)) + ': ' + x + '"></i>' : '';
  }).join('') + '</div><div class="cp-artbar-leg">артикулов ' + n + k.map(function (x, i) {
    return x ? ' · <span><i class="cp-' + CP_ART_STAGES[i].cls + '"></i>' + cbEsc(cpArtLabel(i)) + ' <b>' + x + '</b></span>' : '';
  }).join('') + (sum.empty ? ' · <span class="cp-warn" title="Карточка заведена по папке артикула, но кадров JPG в папке нет. Откройте съёмку — такая карточка помечена «нет кадров».">пустых карточек <b>' + sum.empty + '</b></span>' : '')
    + '</div></div>';
}

cpRenderShoots = (function (orig) {
  return function () {
    /* CP.shoots всегда содержит только исходники, даже во время отрисовки 03. */
    var all = CP.shoots || [], f = CP.stageFilter, retouchOnly = cpRetouchOnlyShoots(all);
    var rows = f ? all.filter(function (d) { var st = cpStagesFor(d); return st && st[f]; }) : all;
    if (f === 'retouch' && retouchOnly.length) {
      rows = rows.concat(retouchOnly).sort(function (a, b) {
        return String(b.modified || '').localeCompare(a.modified || '');
      });
    }
    orig(rows);
    cpRenderStageBar(retouchOnly);
    if (f && !rows.length) {
      var pend = all.some(function (d) { return !cpSumOf(d) && !d.cpSumDone; });
      /* папки этапов этой витрины ещё не дочитаны — не «пусто», а «читаю» (Маша, 17.11.2026: «после
         обновления страницы ретушь не показывает» — показывала через минуту) */
      var reading = typeof CP_STAGE_SETTING !== 'undefined' && CP_STAGE_SETTING[f] && (CP.stageReadFor || {})[f] !== CP.archive;
      var failed = CP.stageFor === CP.archive && (CP.stageFailed || []).indexOf(f) !== -1;
      document.getElementById('cpShelfList').innerHTML = '<div class="cp-empty">' + (failed ? 'Не удалось прочитать папку ' + cbEsc(cpStageLabel(f)) + ' с Диска. Попробую ещё раз.'
        : reading ? 'Читаю папку ' + cbEsc(cpStageLabel(f)) + ' с Диска…'
        : pend && !(CP.settings || {})[CP_STAGE_SETTING[f]] ? 'Считаю, что нужно сделать со съёмками…' : 'Таких съёмок нет') + '</div>';
    }
    /* под названием съёмки — что в ней ждёт */
    var byPath = {};
    rows.forEach(function (d) { byPath[d.path] = d; });
    Array.prototype.forEach.call(document.querySelectorAll('#cpShelfList .cp-shoot'), function (b) {
      var d = byPath[b.getAttribute('data-path')];
      var sum = d && cpSumOf(d);
      var meta = b.querySelector('.cp-shoot-meta');
      if (!meta || meta.querySelector('.cp-todo')) return;
      var parts = [];
      /* по папкам этапов (каталог) — где лежат артикулы, видно на полоске; здесь только отбор */
      var phys = d && typeof cpArtPhys === 'function' && cpArtPhys(d);
      if (!sum) {
        if (d && !d.cpRetouchOnly) parts.push(d.cpSumDone ? '<span class="cp-todo-s">отбора нет</span>' : '<span class="cp-todo-w">считаю…</span>');
      } else {
        if (sum.filled === 0) parts.push('<span class="cp-todo-s">отбора нет</span>');
        else if (sum.k[0]) parts.push('<span class="cp-todo-s">в отборе: ' + sum.k[0] + ' арт.</span>');
        if (!phys) {
          if (sum.k[2]) parts.push('<span class="cp-todo-r">ждут ретушёра: ' + sum.k[2] + ' арт.</span>');
          if (sum.ap) parts.push('<span class="cp-todo-a">на согласовании: ' + sum.ap + '</span>');
          if (sum.rv) parts.push('<span class="cp-todo-r">ретушь на проверке: ' + sum.rv + '</span>');
        }
      }
      if (parts.length) meta.insertAdjacentHTML('beforeend', '<span class="cp-todo">' + parts.join(' · ') + '</span>');
      if (phys) b.insertAdjacentHTML('beforeend', cpArtBarPhys(sum, phys));
      else if (sum) b.insertAdjacentHTML('beforeend', cpArtBar(sum));
    });
  };
})(cpRenderShoots);

/* ---------- фон: сводка для съёмок, где её ещё нет ---------- */

/* «Считать нечего» (18.11.2026): в съёмке ни отбора, ни папок артикулов — имидж, старые папки. Сводку
   таким не пишем, и раньше витрина обходила их заново при каждой загрузке и при каждом возврате из съёмки:
   все папки, со всеми файлами, по три съёмки сразу — одновременно с папками этапов (на каталоге с тридцатью
   такими съёмками — полторы сотни запросов на каждую загрузку). Теперь:
     - у съёмки, в структуре которой нет уровня «артикул» (тип не опознан или без артикулов), папки не
       обходятся вовсе — артикулов в ней быть не может; читается только, есть ли отбор (один запрос);
     - что считать нечего, запоминается отметкой в свойствах папки съёмки (cp_sum0 = когда проверяли) —
       её видят все, вместе со списком съёмок, как сводку;
     - отметка не вечная: Диск не сообщает надёжно, что в глубине папки что-то поменялось, поэтому съёмка
       перепроверяется — свежая (до трёх дней) раз в 15 минут, до месяца — раз в 6 часов, старше — раз в
       трое суток; сразу — по «Обновить» и когда в эту витрину догрузили съёмку.
   Отбор сохранили — сводка пишется сразу (cp-stages.js, cpWriteSummary), отметка больше не читается. */
var CP_SUM_NONE = 'cp_sum0';
CP.sumNone = {};       /* путь съёмки -> когда проверяли: на случай, если отметка на Диск не записалась */
CP.sumForce = false;   /* «Обновить»: перепроверить все съёмки без сводки, не глядя на отметки */

function cpSumNoneTtl(d) {
  var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d.name || '');
  var named = m ? Date.parse(m[1] + '-' + m[2] + '-' + m[3] + 'T12:00:00') : NaN, mod = Date.parse(d.modified || '');
  var age = Date.now() - Math.max(isNaN(named) ? 0 : named, isNaN(mod) ? 0 : mod);
  return age < 3 * 86400000 ? 15 * 60000 : age < 30 * 86400000 ? 6 * 3600000 : 3 * 86400000;
}
function cpSumNoneFresh(d) {
  /* отметка в этой вкладке — только на случай, если на Диск она не записалась; на Диске её нет, а сводка
     была (стёрли или сводку пересчитывают) — верим Диску */
  var mem = (d.custom_properties || {})[CP_SUM_NONE] === undefined && CP.sumWritten[d.path] ? 0 : (CP.sumNone[d.path] || 0);
  var at = Math.max(+((d.custom_properties || {})[CP_SUM_NONE]) || 0, mem), now = Date.now();
  return at > 0 && now - at < cpSumNoneTtl(d) && at - now < 600000;   /* отметка «из будущего» (часы другого компьютера) — не верим */
}
function cpSumNoneMark(d) {
  var now = Date.now(), props = {};
  CP.sumNone[d.path] = now;
  props[CP_SUM_NONE] = String(now);
  return CPDisk.proxyProps(d.path, props).then(function () {
    d.custom_properties = d.custom_properties || {};
    d.custom_properties[CP_SUM_NONE] = String(now);
  }, function (e) { if (window.console) console.warn('[CP] отметка «считать нечего» не записалась', d.path, e && (e.body || e.message)); });
}

var _cpFillRun = 0;
function cpFillSummaries() {
  var run = ++_cpFillRun;
  var archive = CP.archive;
  var force = !!CP.sumForce, skipped = 0;
  CP.sumForce = false;
  (CP.shoots || []).forEach(function (d) { if (!force && !cpSumOf(d) && !d.cpSumDone && cpSumNoneFresh(d)) { d.cpSumDone = true; skipped++; } });
  var todo = (CP.shoots || []).filter(function (d) { return !cpSumOf(d) && !d.cpSumDone; });
  if (skipped) cpRenderShoots();
  if (!todo.length || !CPDisk.hasProxy()) { cpRenderStageBar(); return; }
  var i = 0, timer = null;
  function redraw() { if (!timer) timer = setTimeout(function () { timer = null; if (run === _cpFillRun) cpRenderShoots(); }, 400); }
  function next() {
    if (run !== _cpFillRun || CP.archive !== archive || i >= todo.length) return Promise.resolve();
    var d = todo[i++];
    var type = typeof cpShootType === 'function' ? cpShootType(d.name) : null;
    var byArt = !!(type && type.roles.indexOf('артикул') !== -1);   /* папки артикулов — только у съёмок с таким уровнем в структуре */
    /* отбор + папки съёмки (артикулы по папкам — и там, где отбора ещё нет); запросы — в фоновой очереди, последними */
    return Promise.all([
      CPDisk.bg(3, function () { return CPDisk.readState(d.path); }).then(function (st) { return { ok: true, st: st }; }, function () { return { ok: false }; }),
      byArt ? cpWalk(d.path, false, 3).then(function (f) { return { ok: true, files: f }; }, function () { return { ok: false }; }) : { ok: true, files: null }
    ]).then(function (r) {
      var data = r[0].ok && r[0].st ? r[0].st.data : null;
      var codes = byArt && r[1].ok ? cpArticleCodes(d.path, d.name, r[1].files) : {};
      d.cpSumDone = true;
      if (!data && !Object.keys(codes).length) {
        /* ни отбора, ни папок артикулов. Прочиталось всё — запоминаем; что-то не прочиталось — проверим в другой раз */
        return r[0].ok && r[1].ok ? cpSumNoneMark(d) : null;
      }
      d.cpSum = cpShootSummary(data, codes);
      var str = cpSumEncode(d.cpSum);
      return CPDisk.proxyProps(d.path, { cp_sum: str }).then(function () {
        CP.sumWritten[d.path] = str;
        d.custom_properties = d.custom_properties || {};
        d.custom_properties.cp_sum = str;
      }, function (e) { if (window.console) console.warn('[CP] сводка съёмки не записалась', d.path, e && (e.body || e.message)); });
    }).then(function () { redraw(); return next(); });
  }
  /* «забрали» считается по буквам ретушёров из словаря, папки артикулов — по структуре съёмок: сначала они */
  var dictReady = typeof cpDictReady === 'function' ? cpDictReady() : Promise.resolve();
  return dictReady.then(function () { return Promise.all([next(), next(), next()]); }).then(function () { if (run === _cpFillRun) cpRenderShoots(); });
}

cpLoadShoots = (function (orig) {
  return function () {
    var r = orig.apply(this, arguments);
    Promise.resolve(r).then(function () {
      cpFillSummaries();
      var ready = typeof cpEnsureSettings === 'function' ? cpEnsureSettings() : Promise.resolve();
      ready.then(cpScanStages, function () { });
    });
    return r;
  };
})(cpLoadShoots);
/* кнопка «Обновить» была привязана к старой функции */
document.getElementById('cpShelfRefresh').onclick = function () { cpSiteOldReset(); CP.sumForce = true; cpLoadShoots(); };   /* «Обновить» — и старые даты «Сайта», и съёмки без сводки заново */

(function cpStagesCss() {
  var css = ''
    + '.cp-stages{display:inline-flex;gap:4px;flex-wrap:wrap}'
    + '.cp-stages button small{color:#a3a09a;margin-left:2px}'
    + '.cp-stages button.cp-on{border-color:#C9956B;color:#e7c9a8}'
    + '.cp-stages-wait{color:#a3a09a;font-size:11px;align-self:center;margin-left:4px}'
    + '.cp-stages-sep{width:1px;background:#2f2f2c;margin:0 4px}'
    + '.cp-artbar{margin-top:8px;font-size:10px;color:#a3a09a}'
    + '.cp-site-progress{font-size:13px;line-height:1.45;color:#e3e1dd;margin-bottom:3px;white-space:normal}'
    + '.cp-artbar-line{display:flex;height:10px;border-radius:2px;overflow:hidden;background:#232321;margin-bottom:6px}'
    + '.cp-artbar-line i{display:block;min-width:2px}'
    + '.cp-artbar-leg{white-space:normal;line-height:1.7}.cp-artbar-leg span{white-space:nowrap}.cp-artbar-leg b{color:#f2f2f1;font-weight:600}'
    + '.cp-artbar-leg span i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:4px;vertical-align:0}'
    + '.cp-k1{background:#8a7a64}.cp-k2{background:#5b7aa0}.cp-k3{background:#C9956B}.cp-k4{background:#9a8a3c}.cp-k5{background:#5f8a63}.cp-k6{background:#b5533c}.cp-k7{background:#7a6a9a}'
    + '.cp-todo{display:block;margin-top:3px;white-space:normal}.cp-todo span{white-space:nowrap}.cp-todo-s{color:#cfcac2}.cp-todo-r{color:#e7c9a8}.cp-todo-a{color:#a9c3e0}.cp-todo-d{color:#9fc2a3}.cp-todo-w{color:#6d6d6c}';
  var st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);
})();

/* сменили архив — панель прежней съёмки закрываем */
document.getElementById('cpArchiveApply').addEventListener('click', function () {
  if (CP.sel && CP.archive && CP.sel.path.indexOf(CP.archive.replace(/\/+$/, '') + '/') !== 0) {
    CP.sel = null;
    if (typeof cpRenderPanel === 'function') cpRenderPanel();
  }
});
