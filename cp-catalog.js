/* ============================================================
   cp-catalog.js — один путь: КАТАЛОГ со всеми этапами

   Маша, 06.11.2026: «Указываем один-единственный путь к папке, где лежат
   съёмки — в нашем случае КАТАЛОГ, внутри которой папка исходники и так
   далее. Если каких-то папок не хватает, мы их создаём.» «Конфиг их
   компании: мы просто задаём, какие папки имеют место отображаться.»

   - В шестерёнке «Папка съёмок» — КАТАЛОГ. Если внутри есть папки с
     номером этапа (01_…, 02_…), это каталог: служебная папка —
     КАТАЛОГ/_ContentPulse, съёмки — из папок-исходников.
   - Что значит папка — по смыслу имени (АРХИВ, ИСХОДНИКИ, ОТБОР, РЕТУШЬ,
     ОТРЕТУШИРОВАНО, САЙТ), иначе по номеру в начале имени:
       00 — архив, не читаем; 01 — исходники;
       02 — согласование (у SK это 02_ОТБОР: что ушло на согласование);
       03 — ретушь; 04 — отретушировано (проверка ретуши); 05 — сайт.
     Поменять — в шестерёнке, пишется в настройки.txt строкой
     «этап <папка> = исходники | согласование | ретушь | отретушировано |
     сайт | не показывать».
   - Фильтры витрины — эти папки, по их именам; нет папки — нет фильтра.
   - Недостающие папки этапов создаются, а папки с номером не по порядку
     переименовываются (04_САЙТ → 05_САЙТ) — только кнопкой «Исправить»,
     с подтверждением.
   ============================================================ */

var CP_CAT_ROLES = [
  { role: 'source', word: 'исходники', setting: '', def: '01_ИСХОДНИКИ' },
  { role: 'approval', word: 'согласование', setting: 'approve', def: '02_ОТБОР' },
  { role: 'retouch', word: 'ретушь', setting: 'retouch', def: '03_РЕТУШЬ' },
  { role: 'review', word: 'отретушировано', setting: 'retouched', def: '04_ОТРЕТУШИРОВАНО' },
  { role: 'site', word: 'сайт', setting: 'site', def: '05_САЙТ' }
];
/* 00_АРХИВ — не этап, а место для закрытых съёмок и брака (Маша, 09.11): в фильтры
   витрины не входит, но «Исправить папки» его создаёт, а брак и «В архив» пишут в него */
var CP_CAT_ARCHIVE = { role: 'archive', word: 'архив', setting: 'archive', def: '00_АРХИВ' };
function cpCatRoleDef(role) { return CP_CAT_ROLES.concat([CP_CAT_ARCHIVE]).filter(function (r) { return r.role === role || r.setting === role; })[0] || null; }
var CP_CAT_SKIP_WORD = 'не показывать';
var CP_CAT_NUM = { '00': 'archive', '01': 'source', '02': 'approval', '03': 'retouch', '04': 'review', '05': 'site' };
/* по смыслу имени — раньше номера: у SK «04_САЙТ» — это сайт, а не 04-й этап по умолчанию.
   Маша, 06.11: «в исходниках показывает всё, что лежит в архиве, а должен только исходники» —
   архив (00_АРХИВ) не читаем; включить можно в шестерёнке. */
var CP_CAT_WORDS = [
  [/архив/i, 'archive'], [/исходн/i, 'source'], [/отретуш|проверк/i, 'review'], [/ретуш/i, 'retouch'],
  [/сайт|site/i, 'site'], [/отбор|соглас/i, 'approval']
];
var CP_CAT_RE = /^(\d{2})[_ .\-]/;
CP.catalogList = null;   /* папки открытого каталога: [{name, path}] */

/** Путь каталога, если открыт каталог; иначе ''. */
/** Папка похожа на каталог: внутри есть папки этапов с номерами 01–05. */
function cpCatLike(items) {
  return (items || []).some(function (x) { var m = x.type === 'dir' && CP_CAT_RE.exec(x.name); return m && /^0[1-5]$/.test(m[1]) && !CPDisk.isReadyFolder(x.name); });
}

function cpCatalog() {
  var c = cpGet('cp_catalog', '');
  return c && c === String(CP.archive || '').replace(/\/+$/, '') ? c : '';
}

/** Что значит папка каталога: роль или 'skip'. */
function cpCatRoleOf(name, settings) {
  if (CPDisk.isReadyFolder(name)) return 'skip';
  var cfg = ((settings || CP.settings || {}).stageRoles) || {};
  var r = cfg[String(name).toLowerCase()];
  if (r) return r;
  for (var i = 0; i < CP_CAT_WORDS.length; i++) if (CP_CAT_WORDS[i][0].test(name)) return CP_CAT_WORDS[i][1];
  var m = CP_CAT_RE.exec(name);
  return (m && CP_CAT_NUM[m[1]]) || 'skip';
}

/** Папки каталога с этой ролью (исходники: сначала 01, потом прочие). */
function cpCatDirs(role, settings) {
  var list = (CP.catalogList || []).filter(function (d) { return cpCatRoleOf(d.name, settings) === role; });
  if (role === 'source') list.sort(function (a, b) { return (/^01/.test(b.name) ? 1 : 0) - (/^01/.test(a.name) ? 1 : 0) || (a.name < b.name ? -1 : 1); });
  return list;
}

/** Папки этапов из каталога — в настройки (ими пользуются ретушь, сверка, фильтры). */
function cpCatMerge(settings) {
  if (!settings || !cpCatalog() || !CP.catalogList) return settings;
  CP_CAT_ROLES.concat([CP_CAT_ARCHIVE]).forEach(function (r) {
    if (!r.setting) return;
    var d = cpCatDirs(r.role, settings)[0];
    if (d) settings[r.setting] = d.path;
    else delete settings[r.setting];
  });
  /* Дополнительные папки сайта читаются по роли каталога. */
  var more = cpCatDirs('site', settings).slice(1).map(function (d) { return d.path; });
  if (more.length) settings.siteMore = more; else delete settings.siteMore;
  settings.catalog = cpCatalog();
  return settings;
}

/* служебная папка каталога — внутри него */
cpServiceDirFor = (function (orig) {
  return function (archive) {
    var a = String(archive || '').replace(/\/+$/, '');
    if (a && a === cpGet('cp_catalog', '')) return a + '/_ContentPulse';
    return orig.apply(this, arguments);
  };
})(cpServiceDirFor);
CP_CONFIG.serviceDir = cpServiceDirFor(cpGet('cp_archive', CP_CONFIG.defaultArchive));

/* настройки: строки «этап <папка> = <что это>» */
cpParseSettings = (function (orig) {
  return function (text) {
    var out = orig.apply(this, arguments);
    var roles = {};
    String(text || '').split(/\r?\n/).forEach(function (line) {
      if (/^\s*#/.test(line)) return;
      var m = /^\s*этап\s+(.+?)\s*=\s*(.*?)\s*$/i.exec(line);
      if (!m || !m[2]) return;
      var w = m[2].toLowerCase();
      var r = CP_CAT_ROLES.concat([CP_CAT_ARCHIVE]).filter(function (x) { return x.word === w; })[0];
      roles[m[1].toLowerCase()] = r ? r.role : 'skip';
    });
    out.stageRoles = roles;
    return cpCatMerge(out);
  };
})(cpParseSettings);

/* съёмки каталога: из всех папок-исходников */
(function () {
  var listOrig = CPDisk.listShoots;
  CPDisk.listShoots = function (archive) {
    var cat = String(archive || '').replace(/\/+$/, '');
    if (cat && cat !== cpGet('cp_catalog', '')) {
      /* каталог ли это — смотрим всегда, а не только по «Сохранить» в шестерёнке (Маша, 09.11: открыла
         в другом браузере — фильтры снова «Архив / Отбор / Согласование…», как в старой версии) */
      return CPDisk.listDir(cat).then(function (items) {
        if (cpCatLike(items)) {
          cpSet('cp_catalog', cat);
          var sd = cpServiceDirFor(cat);
          if (sd !== CP_CONFIG.serviceDir) { CP_CONFIG.serviceDir = sd; if (typeof cpServiceReset === 'function') cpServiceReset(); }
          return CPDisk.listShoots(archive);
        }
        CP.catalogList = null;
        cpCatRender();
        /* обычный архив: те же папки, что дал бы listOrig, без второго запроса */
        return items.filter(function (r) { return r.type === 'dir' && r.name.charAt(0) !== '_' && !CPDisk.isReadyFolder(r.name); })
          .sort(function (a, b) { return a.modified < b.modified ? 1 : -1; });
      });
    }
    if (!cat) { CP.catalogList = null; cpCatRender(); return listOrig(archive); }
    var ready = typeof cpEnsureSettings === 'function' ? cpEnsureSettings() : Promise.resolve();
    /* папки каталога читаются одновременно с настройками, а не после них (18.11.2026): настройки идут через
       прослойку и после простоя отвечают не сразу — съёмки на экране ждали их */
    var listed = CPDisk.listDir(cat);
    listed.then(null, function () { });
    return ready.then(function () { return listed; }).then(function (items) {
      CP.catalogList = items.filter(function (x) { return x.type === 'dir' && x.name.charAt(0) !== '_'; })
        .map(function (x) { return { name: x.name, path: x.path }; })
        .sort(function (a, b) { return a.name < b.name ? -1 : 1; });
      cpCatMerge(CP.settings);
      return Promise.all(cpCatDirs('source').map(function (d) {
        return listOrig(d.path).catch(function (e) { if (e && e.status === 404) return []; throw e; });
      }));
    }).then(function (lists) {
      cpCatRender();
      return [].concat.apply([], lists).sort(function (a, b) { return a.modified < b.modified ? 1 : -1; });
    });
  };
})();

/* ---------- нет папки этапа — сказать, а не уходить в старую схему ----------
   Разбор кода 09.11.2026, пункт 3. Раньше без папки этапа в каталоге молча
   включались старые пути: ретушь — в <съёмка>/Ретушь, сдача — в
   <съёмка>/_приёмка, «Согласовать ретушь» — копией в «Сайт/дата/буква_номер».
   Теперь в каталоге каждое действие этапа проверяет его папку: нет — тост
   «создайте её: Исправить папки» и ничего не делается. Обычный архив (не
   каталог) работает по-старому — для него эти пути и задуманы. */
var CP_CAT_STAGE_ACTION = { approve: 'на согласование', retouch: 'на ретушь', retouched: 'сдача и проверка ретуши', site: 'на сайт', archive: 'брак и закрытые съёмки' };

/** true — каталог открыт, а папки этапа нет (тост уже показан, действие делать нельзя). */
function cpCatStageMissing(setting) {
  if (!cpCatalog() || (CP.settings || {})[setting]) return false;
  var role = cpCatRoleDef(setting);
  cbToast(!CP.catalogList
    ? 'Каталог ещё не прочитан — вернитесь на витрину и повторите. Ничего не сделано.'
    : 'В каталоге нет папки этапа «' + (role ? role.def : setting) + '» (' + (CP_CAT_STAGE_ACTION[setting] || '')
      + '). Создайте её: «Исправить папки» на витрине. Ничего не сделано.');
  return true;
}

/* ретушь: в каталоге — только в его папку ретуши; нет её — ошибка, а не <съёмка>/Ретушь */
cpRetouchBase = (function (orig) {
  return function (shootPath, shootName) {
    if (cpCatalog()) {
      var r = (CP.settings || {}).retouch;
      if (!r) throw new Error('в каталоге нет папки ретуши (03) — «Исправить папки» на витрине');
      return r + '/' + shootName;   /* как в cp-app.js: путь тот же, что ищет сверка */
    }
    return orig.apply(this, arguments);
  };
})(cpRetouchBase);

/* окно «Сдать»: в каталоге без 04 не открываем (иначе — старая приёмка в <съёмка>/_приёмка) */
cpAcceptOpen = (function (orig) {
  return function () {
    if (cpCatStageMissing('retouched')) return;
    return orig.apply(this, arguments);
  };
})(cpAcceptOpen);

/* фильтры витрины: только папки каталога, по их именам */
cpStageList = (function (orig) {
  return function () {
    var list = orig.apply(this, arguments);
    if (!cpCatalog() || !CP.catalogList) return list;
    var src = cpCatDirs('source');
    /* Маша, 06.11: «отбор в исходниках — фильтр пока не нужен; это скорее атрибут
       того, что лежит в исходниках» — он виден под съёмкой и внутри неё (карточки) */
    return list.filter(function (x) {
      return !x.key || (x.key !== 'select' && CP.settings && CP.settings[CP_STAGE_SETTING[x.key]]);
    }).map(function (x) {
      if (x.key === '' && src.length) return { key: '', label: src[0].name };
      return x;
    });
  };
})(cpStageList);

/* ---------- под съёмкой: где сейчас её артикулы (по папкам этапов) ----------
   Маша, 06.11: «когда мы открываем исходники, наши статусы съёмок — это то,
   куда ещё скопированы какие-то артикулы отсюда, где они ещё находятся».
   Считаем по самим папкам: в папке съёмки на этапе — папки артикулов (код в
   начале имени; буква ретушёра «Y_74595_…» — значит забрали). Нет папок
   артикулов, а файлы есть — «есть». Отбор и брак — из отбора программы. */

CP.stageArts = {};   /* этап -> {имя съёмки: {код: буква|''} | null — папки артикулов не нашлись} */
CP.siteHas = {};
CP.stageIssues = {};   /* ошибка чтения или материал без распознаваемого артикула */

function cpStageArticle(type, name, letters) {
  name = name.replace(/^(!|\d{1,2})_(?=\D)/, '');
  var sp = cpLetterSplit(name, letters), rest = sp ? sp.rest : name;
  if (!sp && /^(IMG|DSC|DSCF|DSCN)_/i.test(name)) return { code: '', letter: '' };
  var code = cpArtCode(type, rest), letter = sp ? sp.letter : '';
  /* Даже если буква ещё не в словаре, K_12345 — папка артикула. */
  var other = !code && CP_LETTER_RE.exec(rest);
  if (other) { code = cpArtCode(type, other[2]); letter = letter || other[1]; }
  return { code: code, letter: letter };
}

function cpStageMedia(x) {
  return x.type !== 'dir' && x.name.charAt(0) !== '.' && (x.size == null || x.size > 0) &&
    (/^(image|video)\//i.test(x.mime_type || '') || /\.(jpe?g|png|tiff?|webp|gif|avif|heic|heif|bmp|psd|mov|mp4|webm|m4v|avi|mkv)$/i.test(x.name));
}

function cpStageWorkDir(x) {
  return x.type === 'dir' && x.name.charAt(0) !== '_' && !CPDisk.isReadyFolder(x.name);
}

/* Учитываем содержимое, в том числе в подпапках JPEG. По кнопке всегда читаем заново. */
function cpSiteDirHas(x, verify, depth) {
  var cache = CP.siteHas, was = cache[x.path];
  if (!verify && was && was.mod === (x.modified || '') && Date.now() - was.at < 120000) return Promise.resolve(true);
  var prio = verify ? undefined : 2;
  return CPDisk.listHead(x.path, 40, prio).then(function (h) {
    if (h.items.some(cpStageMedia) || h.total <= h.items.length) return h.items;
    return CPDisk.listDir(x.path, null, prio);
  }).then(function (items) {
    if (items.some(cpStageMedia)) return true;
    var dirs = items.filter(cpStageWorkDir);
    if (!dirs.length) return false;
    if (depth >= 8) throw new Error('Слишком много уровней вложенности на сайте');
    return cpPool(dirs, 2, function (d) { return cpSiteDirHas(d, verify, depth + 1); })
      .then(function (r) { return r.some(Boolean); });
  }).then(function (has) {
    if (has) cache[x.path] = { mod: x.modified || '', at: Date.now() };
    else delete cache[x.path];
    return has;
  });
}

/* Один алгоритм для полоски и проверочного чтения по кнопке. Папка в 03
   задаёт ожидаемый артикул, в 05 его подтверждает только файл с материалом. */
function cpStageInventory(root, key, type, letters, verify) {
  var prio = verify ? undefined : key === 'retouch' ? 0 : key === 'site' ? 2 : 1;
  var result = { codes: {}, dirs: {}, unknown: false };
  function add(art, path) {
    result.codes[art.code] = result.codes[art.code] || art.letter;
    if (path) (result.dirs[art.code] = result.dirs[art.code] || []).push(path);
  }
  function walk(paths, depth) {
    if (!paths.length) return Promise.resolve();
    if (depth > 8) return Promise.reject(new Error('Слишком много уровней вложенности в папке съёмки'));
    var next = [], check = [];
    return cpPool(paths, 4, function (path) {
      return CPDisk.listDir(path, null, prio).then(function (items) {
        items.forEach(function (x) {
          if (cpStageWorkDir(x)) {
            var art = cpStageArticle(type, x.name, letters);
            if (!art.code) next.push(x.path);
            else if (key === 'site') check.push({ x: x, art: art });
            else add(art, x.path);
          } else if ((key === 'site' || key === 'retouch') && cpStageMedia(x)) {
            /* В одной партии встречаются и папки, и отдельные файлы. */
            var loose = cpStageArticle(type, x.name, letters);
            if (loose.code) add(loose);
            else if (key === 'retouch') result.unknown = true;
          }
        });
      });
    }).then(function () {
      return cpPool(check, 4, function (k) {
        return cpSiteDirHas(k.x, verify, 1).then(function (has) { if (has) add(k.art, k.x.path); });
      });
    }).then(function () { return walk(next, depth + 1); });
  }
  return walk([root], 1).then(function () { return result; });
}

/* Пока ищем съёмки в старых датах, уже проверяем файлы в свежих.
   Эти запросы принадлежат одной сверке, проверка по кнопке их не использует. */
function cpStartFreshSite(where, archive, started) {
  if (CP.archive !== archive || !cpCatalog()) return;
  var active = (CP.stagePaths || {}).retouch || {};
  var ready = cpDictReady();
  Object.keys(where).forEach(function (low) {
    if (!active[low]) return;
    where[low].forEach(function (path) {
      if (started.has(path)) return;
      var read = ready.then(function () {
        return cpStageInventory(path, 'site', cpShootType(cpStageShootName(cpFolderBase(path))), cpRetoucherTags(), false);
      });
      started.set(path, read);
      read.catch(function () { });  /* ошибку обработает cpCountStageArts */
    });
  });
}
var _cpArtsRun = 0, _cpArtsRunOf = {};

/* keys — какие этапы считать (Маша, 17.11.2026: ретушь не ждёт «Сайт»): сначала 02/03/04, потом «Сайт»;
   посчитанное вливается в CP.stageArts, остальные этапы остаются как были. Без keys — все этапы. */
function cpCountStageArts(keys, started) {
  var run = ++_cpArtsRun, archive = CP.archive, paint;
  if (!cpCatalog() || !CP.stagePaths) return Promise.resolve();
  var want = keys || Object.keys(typeof CP_STAGE_SETTING === 'object' ? CP_STAGE_SETTING : CP.stagePaths);
  want.forEach(function (k) { _cpArtsRunOf[k] = run; });
  var known = Object.create(null);
  (CP.shoots || []).forEach(function (d) { known[d.name.toLowerCase()] = d.name; });
  if (CP.stageFor === archive) Object.keys(CP.stagePaths.retouch || {}).forEach(function (low) {
    var p = CP.stagePaths.retouch[low][0];
    if (p && !known[low]) known[low] = cpStageShootName(cpFolderBase(p));
  });
  var letters = [];
  var jobs = [];
  /* ретушь — первой: её счёт человек ждёт на экране; потом 04 и 02, «Сайт» — последним */
  var order = ['retouch', 'review', 'approval', 'site'];
  want.slice().sort(function (a, b) { return order.indexOf(a) - order.indexOf(b); }).forEach(function (key) {
    var w = CP.stagePaths[key] || {};
    /* 02/03/04: считаем и папки съёмок, которых нет в списке исходников этой вкладки (съёмку завели после того,
       как вкладку открыли) — счёт общий для всех, кто берёт его из снимка этапов. «Сайт» — только известные:
       там лежит сданное за месяцы. */
    Object.keys(w).forEach(function (low) { if (known[low] || key !== 'site') jobs.push({ key: key, low: low, name: known[low] || low, paths: w[low] }); });
  });
  var fresh = {}, issues = {}, dirsAll = {};   /* dirsAll: этап -> съёмка -> код -> папки артикула (для зеркала, cp-mirror.js) */
  var oldOf = (CP.siteOldFor === archive && CP.siteOldOf) || {}, oldCache = (CP.siteOldFor === archive && CP.siteOld) || {}, oldDirty = false;
  /* буквы ретушёров и правила кода артикула — из словаря тегов и структуры съёмок: считаем, когда они
     прочитаны (18.11.2026: без словаря папка «K_23466…» не считалась папкой артикула — артикул пропадал
     из ретуши, а программа ещё и заходила внутрь каждой такой папки лишним запросом) */
  var ready = typeof cpDictReady === 'function' ? cpDictReady() : Promise.resolve();
  return ready.then(function () {
    letters = typeof cpRetoucherTags === 'function' ? cpRetoucherTags() : [];
    return cpPool(jobs, 4, function (j) {
      var type = typeof cpShootType === 'function' ? cpShootType(j.name) : null;
      var codes = {}, found = false;
      var take = function (c) { if (!c) return; found = true; Object.keys(c).forEach(function (k) { codes[k] = codes[k] || c[k]; }); };
      var problems = issues[j.key] = issues[j.key] || Object.create(null);
      /* папки в старых датах «Сайта» — из запомненного, без запросов к Диску */
      var live = [];
      j.paths.forEach(function (p) {
        var ent = j.key === 'site' && oldOf[p] ? oldCache[oldOf[p]] : null;
        if (ent && ent.arts && ent.arts[p] !== undefined) take(ent.arts[p]);
        else live.push(p);
      });
      return cpPool(live, 2, function (p) {
        var read = j.key === 'site' && started && started.get(p);
        return (read || cpStageInventory(p, j.key, type, letters, false)).then(function (res) {
          var c = Object.keys(res.codes).length ? res.codes : null;
          take(c);
          if (res.unknown) problems[j.low] = 'unknown';
          var byName = dirsAll[j.key] = dirsAll[j.key] || Object.create(null);
          var dest = byName[j.low] = byName[j.low] || {};
          Object.keys(res.dirs).forEach(function (code) { dest[code] = (dest[code] || []).concat(res.dirs[code]); });
          var ent = j.key === 'site' && oldOf[p] ? oldCache[oldOf[p]] : null;
          if (ent) { (ent.arts = ent.arts || {})[p] = c; oldDirty = true; }
        });
      }).then(function () {
        (fresh[j.key] = fresh[j.key] || Object.create(null))[j.low] = found ? codes : null;
      }, function () {
        problems[j.low] = 'failed';
        var old = CP.stageArtsFor === archive && j.key !== 'site' && (CP.stageArts[j.key] || {})[j.low];
        (fresh[j.key] = fresh[j.key] || Object.create(null))[j.low] = old || null;
      }).then(function () {
        /* Не ждём самую медленную съёмку, чтобы показать счёт остальных. */
        if (j.key !== 'site' || _cpArtsRunOf.site !== run || CP.archive !== archive || CP.stageArtsFor !== archive) return;
        (CP.stageArts.site = CP.stageArts.site || Object.create(null))[j.low] = fresh.site[j.low];
        (CP.stageIssues.site = CP.stageIssues.site || Object.create(null))[j.low] = problems[j.low];
        if (!paint) paint = setTimeout(function () { paint = null; if (CP.archive === archive) cpRenderShoots(); }, 80);
      });
    });
  }).then(function () {
    if (CP.archive !== archive) return;
    clearTimeout(paint);
    /* этап пересчитали ещё раз, пока считался этот, — берём более свежий счёт */
    var mine = want.filter(function (k) { return _cpArtsRunOf[k] === run; });
    if (!mine.length) return;
    if (oldDirty && typeof cpSiteOldSave === 'function') cpSiteOldSave(archive, oldCache);
    var same = CP.stageArtsFor === archive, arts = same ? Object.assign({}, CP.stageArts) : {};
    mine.forEach(function (k) { if (fresh[k]) arts[k] = fresh[k]; else delete arts[k]; });
    CP.stageArts = arts;
    if (!same) CP.stageIssues = {};
    mine.forEach(function (k) { CP.stageIssues[k] = issues[k] || {}; });
    var dmap = same && CP.stageDirs ? Object.assign({}, CP.stageDirs) : {};
    mine.forEach(function (k) { if (dirsAll[k]) dmap[k] = dirsAll[k]; else delete dmap[k]; });
    CP.stageDirs = dmap;
    CP.stageArtsFor = archive;
    if (typeof cpStageRecentApply === 'function') cpStageRecentApply();   /* только что отправленное — в счёте, пока Диск не покажет сам */
    cpRenderShoots();
  });
}

/* Артикул считается там, куда он дошёл дальше всего (Маша, 10.11.2026: «в ретуши 18, сдано 11 —
   эти 11 должны отфильтроваться из ретуши: в ретуши сейчас 7, которые не разобрали»). Папка
   артикула в 03 лежит, пока артикул не уйдёт на сайт, поэтому сданное в 04 считалось дважды. */
var CP_PHYS_ORDER = ['approval', 'retouch', 'review', 'site'];

/** Коды артикулов съёмки, которые лежат на этапах дальше этого: {код: true}. */
function cpArtsAhead(low, key) {
  var ahead = {};
  CP_PHYS_ORDER.slice(CP_PHYS_ORDER.indexOf(key) + 1).forEach(function (k2) {
    if (!(CP.stagePresence[k2] && CP.stagePresence[k2][low])) return;
    var c2 = (CP.stageArts[k2] || {})[low];
    if (c2) Object.keys(c2).forEach(function (code) { ahead[code] = true; });
  });
  return ahead;
}

/** Сколько артикулов съёмки лежит в папке этапа и дальше ещё не ушло; -1 — неизвестно (нет папок артикулов или ещё не считали). */
function cpArtsLeft(d, key) {
  if (!cpCatalog() || CP.stageArtsFor !== CP.archive) return -1;
  var low = d.name.toLowerCase(), c = (CP.stageArts[key] || {})[low];
  if (!c) return -1;
  var ahead = cpArtsAhead(low, key);
  return Object.keys(c).filter(function (code) { return !ahead[code]; }).length;
}

/* Готовность именно папки ретуши. Равные размеры двух списков недостаточны. */
function cpRetouchProgress(name) {
  var low = name.toLowerCase(), paths = CP.stagePaths || {}, read = CP.stageReadFor || {};
  if (!(CP.settings || {}).site || !cpCatalog() || CP.stageFor !== CP.archive ||
      !((paths.retouch || {})[low] || []).length) return null;
  var rt = (CP.stageArts.retouch || {})[low];
  var site = (CP.stagePresence.site || {})[low] ? (CP.stageArts.site || {})[low] : null;
  var source = (CP.shoots || []).find(function (d) { return d.name.toLowerCase() === low; });
  var checked = source && source.cpArchCheck;
  var count = checked || (source && cpArchCount(source));
  var retouchCodes = Object.keys(rt || {});
  var codes = Array.from(new Set(retouchCodes.concat(checked && checked.expected || [])));
  var total = Math.max(codes.length, count ? count.n - count.brak : 0);
  var found = codes.filter(function (c) { return site && Object.hasOwn(site, c); });
  var rtIssue = (CP.stageIssues.retouch || {})[low];
  var failed = rtIssue === 'failed' || (CP.stageIssues.site || {})[low] === 'failed' ||
    (CP.stageFailed || []).some(function (k) { return k === 'site' || k === 'retouch'; });
  var pending = CP.stageArtsFor !== CP.archive || read.site !== CP.archive || read.retouch !== CP.archive ||
    rt === undefined || site === undefined;
  var message = failed ? 'Не удалось сверить с сайтом' : pending ? 'Сверяю с сайтом…' :
    !retouchCodes.length ? 'Не нашёл артикулов для сверки' : rtIssue === 'unknown' ? 'Есть кадры без артикула в ретуши' : '';
  var sourceReady = !source || (checked && !checked.busy && !checked.rest);
  return { retouchCodes: retouchCodes, total: total, found: found, message: message,
    complete: !message && sourceReady && found.length === total && !!((paths.site || {})[low] || []).length };
}

/** Где лежат артикулы съёмки: [{key, label, n (-1 — есть, но без папок артикулов), took}] или null. */
function cpArtPhys(d) {
  if (!cpCatalog() || CP.stageArtsFor !== CP.archive) return null;
  var low = d.name.toLowerCase(), out = [];
  var progress = cpRetouchProgress(d.name);
  CP_PHYS_ORDER.forEach(function (key) {
    if (!(CP.settings && CP.settings[CP_STAGE_SETTING[key]])) return;
    var pres = CP.stagePresence[key] && CP.stagePresence[key][low];
    if (key === 'site' && progress) {
      out.push({ key: key, label: 'На сайте', n: progress.message ? -1 : progress.found.length,
        codes: progress.found, total: progress.total, message: progress.message,
        paths: (CP.stagePaths.site || {})[low] || [] });
      return;
    }
    if (!pres) return;
    var c = (CP.stageArts[key] || {})[low];
    var ahead = c ? cpArtsAhead(low, key) : {};
    var codes = c ? Object.keys(c).filter(function (k) { return !ahead[k]; }) : [];
    var n = c ? codes.length : -1;
    if (key === 'site') {
      var sum = cpSumOf(d), total = sum && sum.k.reduce(function (a, b) { return a + b; }, 0) - (sum.k[6] || 0);
      var issue = (CP.stageIssues.site || {})[low] || (CP.stageFailed || []).indexOf('site') >= 0;
      out.push({ key: key, label: 'На сайте', n: issue || c === undefined ? -1 : codes.length, total: total,
        message: issue ? 'Не удалось сверить с сайтом' : c === undefined ? 'Сверяю с сайтом…' : '',
        codes: codes, paths: (CP.stagePaths.site || {})[low] || [] });
      return;
    }
    if (n === 0) {
      /* всё, что лежит в папке этапа, уже ушло дальше; про ретушь всё равно говорим — папка-то лежит */
      if (key === 'retouch' && c) out.push({ key: key, label: cpStageLabel(key), n: 0, took: 0, all: !progress || (!progress.message && progress.found.length === progress.total) ? Object.keys(c).length : 0, codes: Object.keys(c), paths: ((CP.stagePaths[key] || {})[low] || []) });
      return;
    }
    out.push({ key: key, label: cpStageLabel(key), n: n, took: c ? codes.filter(function (k) { return c[k]; }).length : 0,
      codes: codes, paths: ((CP.stagePaths[key] || {})[low] || []) });
  });
  return out;
}

var CP_PHYS_CLS = { approval: 'k2', retouch: 'k3', review: 'k7', site: 'k5' };

function cpArtBarPhys(sum, phys) {
  var n = sum ? sum.k.reduce(function (a, b) { return a + b; }, 0) : 0;
  /* В 03 знаменатель и вся полоска относятся к одной и той же папке. */
  var site = phys.find(function (x) { return x.key === 'site'; });
  var retouch = CP.stageFilter === 'retouch' && site && site.total;
  if (retouch) {
    n = site.total;
    if (site.n === n) phys = phys.filter(function (x) { return x.key === 'site' || x.key === 'retouch'; });
  }
  var placed = phys.reduce(function (a, x) { return a + Math.max(0, x.n); }, 0);
  var brak = !retouch && sum ? sum.k[6] : 0;
  var line = '';
  if (n || placed) {
    var rest = Math.max(0, n - placed - brak);
    line = '<div class="cp-artbar-line">' + (rest ? '<i class="cp-k1" style="flex:' + rest + '" title="только в исходниках: ' + rest + '"></i>' : '')
      + phys.map(function (x) { return x.n > 0 ? '<i class="cp-' + CP_PHYS_CLS[x.key] + '" style="flex:' + x.n + '" title="' + cbEsc(x.label) + ': ' + x.n + '"></i>' : ''; }).join('')
      + (brak ? '<i class="cp-k6" style="flex:' + brak + '" title="брак: ' + brak + '"></i>' : '') + '</div>';
  }
  var leg = [], headline = '';
  if (n && !retouch) leg.push('артикулов ' + n);
  if (sum && sum.filled) leg.push('<span><i class="cp-k1"></i>отобрано <b>' + sum.filled + '</b></span>');
  if (sum && sum.empty) leg.push('<span class="cp-warn" title="Карточка заведена по папке артикула, но кадров JPG в папке нет (пустая, только видео или другой формат). Откройте съёмку — такая карточка помечена «нет кадров».">пустых карточек <b>' + sum.empty + '</b></span>');
  phys.forEach(function (x) {
    /* наведите — что именно посчитано: какие артикулы и в каких папках программа их нашла */
    var tip = (x.codes && x.codes.length ? 'артикулы: ' + x.codes.slice().sort().slice(0, 60).join(', ') + (x.codes.length > 60 ? '…' : '') : 'папок артикулов не нашлось')
      + (x.paths && x.paths.length ? '\nпапки: ' + x.paths.slice(0, 12).map(function (pth) { return CPDisk.showPath(pth); }).join('\n') + (x.paths.length > 12 ? '\n…' : '') : '');
    if (x.key === 'site') {
      var value = x.message ? cbEsc(x.message) : 'На сайте <b>' + x.n + (x.total ? ' из ' + x.total : '') + '</b>';
      var label = '<span title="' + cbEsc(tip) + '"' + (x.n && x.n === x.total ? ' style="color:#a6d6ad"' : '') + '>' + value + '</span>';
      if (CP.stageFilter === 'retouch') headline = '<div class="cp-site-progress">' + label + '</div>';
      else leg.push(label);
      return;
    }
    if (x.key === 'retouch' && ((!x.n && !x.all) || (x.n < 0 && site && site.message))) return;
    if (x.n === 0 && x.all) {
      leg.push('<span title="' + cbEsc(tip) + '" style="color:#8a877f">' + cbEsc(x.label) + ': всё сдано</span>');
      return;
    }
    leg.push('<span title="' + cbEsc(tip) + '"><i class="cp-' + CP_PHYS_CLS[x.key] + '"></i>' + cbEsc(x.label) + ' <b>' + (x.n < 0 ? 'есть' : x.n) + '</b>' + (x.took ? ' (забрали ' + x.took + ')' : '') + '</span>');
  });
  if (brak) leg.push('<span><i class="cp-k6"></i>брак <b>' + brak + '</b></span>');
  if (!leg.length && !headline) return '';
  return '<div class="cp-artbar">' + line + headline + '<div class="cp-artbar-leg">' + leg.join(' · ') + '</div></div>';
}

/* Папки этапа без пары в исходниках тоже видны на витрине. */
cpRenderShoots = (function (orig) {
  return function () {
    var r = orig.apply(this, arguments);
    var list = document.getElementById('cpShelfList'), key = CP.stageFilter;
    if (!list || key === 'retouch' || !cpCatalog() || CP.stageFor !== CP.archive || !CP_STAGE_SETTING[key] || !CP.shoots) return r;
    var have = Object.create(null), paths = (CP.stagePaths || {})[key] || {};
    CP.shoots.forEach(function (d) { have[d.name.toLowerCase()] = true; });
    var q = document.getElementById('cpShelfSearch').value.trim().toLowerCase(), listed = Object.create(null);
    var unmatched = [];
    Object.keys(paths).forEach(function (low) {
      paths[low].forEach(function (path) {
        listed[path] = true;
        if (!have[low]) unmatched.push(path);
      });
    });
    ((CP.stageTop || {})[key] || []).forEach(function (path) { if (!listed[path]) unmatched.push(path); });
    unmatched = unmatched.filter(function (path) { return !q || cpFolderBase(path).toLowerCase().indexOf(q) !== -1; }).sort();
    if (unmatched.length) list.insertAdjacentHTML('beforeend', '<div class="cp-rt-note"><b>Другие папки на Диске</b>'
      + unmatched.map(function (path) {
        return '<div title="' + cbEsc(CPDisk.showPath(path)) + '">' + cbEsc(cpFolderBase(path)) + '</div>';
      }).join('') + '</div>');
    return r;
  };
})(cpRenderShoots);
(function () {
  var st = document.createElement('style');
  st.textContent = '.cp-rt-note{grid-column:1/-1;font-size:12px;color:#cfcac2;line-height:1.6;border:1px solid #3a3a37;border-radius:4px;padding:8px 12px;background:#1a1a18}.cp-rt-note b{color:#f2f2f1}.cp-rt-note a{color:#C9956B}';
  document.head.appendChild(st);
})();

/* В каталоге фильтр этапа — только то, что лежит в его папке сейчас (не отметки программы):
   удалили папку с Диска — съёмка из фильтра пропадает. */
cpStagesFor = (function (orig) {
  return function (d) {
    var st = orig.apply(this, arguments);
    if (!cpCatalog() || !st) return st;
    var low = d.name.toLowerCase();
    Object.keys(CP_STAGE_SETTING).forEach(function (key) {
      st[key] = !!(CP.settings && CP.settings[CP_STAGE_SETTING[key]] && CP.stagePresence[key] && CP.stagePresence[key][low]);
    });
    return st;
  };
})(cpStagesFor);

/* Витрина сама сверяется с Диском: раз в 45 секунд и когда вернулись на вкладку —
   что добавили или удалили другие, видно без «Обновить» (Маша, 06.11). */
CP.stageScanAt = 0;
/* Одна сверка за раз (17.11.2026): пока идёт прошлая, следующая не начинается параллельно, а ждёт её конца
   (одна в очереди) — иначе на большом «Сайте» сверки наслаивались и Диск отвечал «слишком много запросов».
   Сверка дольше трёх минут считается зависшей — новая начинается, не дожидаясь. */
cpScanStages = (function (orig) {
  var cur = null, next = null;
  function run(self, args) {
    CP.stageScanAt = Date.now();
    var p = Promise.resolve().then(function () { return orig.apply(self, args); });
    var mine = p.then(function () { if (cur === mine) cur = null; }, function (e) { if (cur === mine) cur = null; if (window.console) console.warn('[CP] сверка этапов', e); });
    mine.at = Date.now();
    cur = mine;
    return mine;
  }
  return function () {
    var self = this, args = arguments;
    if (!cur || Date.now() - cur.at > (CP.stageScanStuckMs || 180000)) { next = null; return run(self, args); }
    if (CP.stageFilter === 'retouch' && (CP.settings || {}).retouch && Date.now() - _cpRetouchReadAt > 5000) cpScanRetouch(CP.archive, CP.settings);
    if (!next) {
      var pending = cur.then(function () {
        if (next !== pending) return cur;
        next = null;
        return run(self, args);
      });
      next = pending;
    }
    return next;
  };
})(cpScanStages);
function cpShelfLive() {
  var shelf = document.getElementById('cpShelf');
  return cpCatalog() && CP.shoots && shelf && shelf.classList.contains('cp-open') && document.visibilityState !== 'hidden';
}
setInterval(function () { if (cpShelfLive() && Date.now() - CP.stageScanAt > 40000) cpScanStages(); }, 15000);
/* вернулись на витрину из съёмки — показываем, что знаем, и сверяемся с Диском сразу, а не по таймеру */
cpShowShelf = (function (orig) {
  return function () {
    var r = orig.apply(this, arguments);
    if (cpCatalog() && CP.shoots && CPDisk.hasToken()) {
      if (typeof cpStageRecentApply === 'function') cpStageRecentApply();
      cpRenderShoots();
      if (Date.now() - CP.stageScanAt > 5000) setTimeout(function () { if (cpShelfLive()) cpScanStages(); }, 400);
    }
    return r;
  };
})(cpShowShelf);
document.addEventListener('visibilitychange', function () { if (cpShelfLive() && Date.now() - CP.stageScanAt > 8000) cpScanStages(); });

/* ---------- шестерёнка: папки каталога и что они значат ---------- */

function cpCatRender() {
  var box = document.getElementById('cpCatBox');
  var settings = document.getElementById('cpSettings');
  var cat = cpCatalog();
  if (settings) settings.classList.toggle('cp-cat', !!(cat && CP.catalogList));
  var sd = document.getElementById('cpSetServiceDir');
  if (sd) {
    sd.textContent = CPDisk.showPath(CP_CONFIG.serviceDir);
    if (sd.nextSibling && sd.nextSibling.nodeType === 3) sd.nextSibling.textContent = cat ? ' — внутри каталога' : ' — рядом с архивом';
  }
  var plan = cat && CP.catalogList ? cpCatPlan() : { create: [], rename: [] };
  cpCatNotice(plan);
  if (!box) return;
  if (!cat || !CP.catalogList) {
    box.innerHTML = '<div class="cp-set-dir">Укажите выше папку, где лежат все этапы (01_ИСХОДНИКИ, 02…, 05_САЙТ), — программа прочитает их сама</div>';
    return;
  }
  var opts = CP_CAT_ROLES.concat([CP_CAT_ARCHIVE]).map(function (r) { return r.word; }).concat([CP_CAT_SKIP_WORD]);
  var html = CP.catalogList.map(function (d) {
    var role = cpCatRoleOf(d.name);
    var cur = role === 'skip' ? CP_CAT_SKIP_WORD : cpCatRoleDef(role).word;
    return '<div class="cp-cat-row"><span class="cp-cat-name">' + cbEsc(d.name) + '</span><select data-cp-cat="' + cbEsc(d.name) + '">'
      + opts.map(function (w) { return '<option' + (w === cur ? ' selected' : '') + '>' + cbEsc(w) + '</option>'; }).join('') + '</select></div>';
  }).join('');
  if (plan.create.length || plan.rename.length) {
    html += '<div class="cp-set-dir">' + cpCatPlanText(plan) + '</div><div class="cp-set-line"><button data-cp-cat-make="1">Исправить папки</button></div>';
  }
  box.innerHTML = html;
}

/**
 * Порядок этапов: каких папок нет и у каких неверный номер.
 * Маша, 06.11: «если какой-то этап пропущен, мы его создаём, но при этом
 * следующий нужно переименовать, чтобы он был не 04, а 05».
 * Номер — место роли в цепочке: 01 исходники, 02 согласование (отбор),
 * 03 ретушь, 04 отретушировано, 05 сайт. Папки без номера и «не показывать»
 * не трогаем. Если папка с нужным именем уже есть — не переименовываем.
 * -> {create:[{role, name}], rename:[{dir, to, role}]}
 */
function cpCatPlan() {
  var plan = { create: [], rename: [] };
  if (!CP.catalogList) return plan;
  var taken = {};
  CP.catalogList.forEach(function (d) { taken[d.name.toLowerCase()] = true; });
  CP_CAT_ROLES.forEach(function (r, i) {
    var num = (i + 1 < 10 ? '0' : '') + (i + 1);
    var d = cpCatDirs(r.role)[0];
    if (!d) { if (!taken[r.def.toLowerCase()]) plan.create.push({ role: r, name: r.def }); return; }
    var m = CP_CAT_RE.exec(d.name);
    if (!m || m[1] === num) return;
    var to = num + d.name.slice(2);
    if (taken[to.toLowerCase()]) return;
    plan.rename.push({ dir: d, to: to, role: r });
  });
  if (!cpCatDirs('archive').length && !taken[CP_CAT_ARCHIVE.def.toLowerCase()]) plan.create.push({ role: CP_CAT_ARCHIVE, name: CP_CAT_ARCHIVE.def });
  return plan;
}

function cpCatPlanText(plan) {
  var parts = [];
  if (plan.create.length) parts.push('нет: ' + plan.create.map(function (c) { return cbEsc(c.name); }).join(', '));
  if (plan.rename.length) parts.push('номер не по порядку: ' + plan.rename.map(function (x) { return cbEsc(x.dir.name) + ' → ' + cbEsc(x.to); }).join(', '));
  return 'В каталоге ' + parts.join('; ');
}

/** Строка на витрине: каких этапов нет, какие не по порядку. */
function cpCatNotice(plan) {
  var el = document.getElementById('cpCatMissing');
  if (!plan.create.length && !plan.rename.length) { if (el) el.remove(); return; }
  if (!el) {
    var bar = document.getElementById('cpShelfBar');
    if (!bar) return;
    el = document.createElement('span');
    el.id = 'cpCatMissing';
    el.className = 'cp-cat-miss';
    bar.appendChild(el);
    el.addEventListener('click', function (e) { if (e.target.closest('[data-cp-cat-make]')) cpCatMake(); });
  }
  el.innerHTML = cpCatPlanText(plan) + ' <button class="cp-link" data-cp-cat-make="1">Исправить</button>';
}

/** Создать недостающие папки этапов и переименовать те, что с неверным номером. */
function cpCatMake() {
  var cat = cpCatalog();
  if (!cat) return;
  var plan = cpCatPlan();
  if (!plan.create.length && !plan.rename.length) return;
  var lines = plan.rename.map(function (x) { return 'переименовать ' + x.dir.name + ' → ' + x.to; })
    .concat(plan.create.map(function (c) { return 'создать ' + c.name; }));
  if (!window.confirm('Папки каталога:\n' + lines.join('\n') + '\n\nВсё, что лежит внутри, остаётся на месте. Продолжить?')) return;
  var done = [], failed = [];
  var renames = plan.rename.slice().sort(function (a, b) { return a.to < b.to ? 1 : -1; });   /* с конца — не наступаем друг на друга */
  var cfg = (CP.settings && CP.settings.stageRoles) || {};
  cbBusyShow('Привожу папки каталога в порядок...', 0.3);
  var chain = renames.reduce(function (p, x) {
    return p.then(function () {
      return CPDisk.proxyMove([{ from: x.dir.path, path: cat + '/' + x.to }]).then(function (r) {
        var st = r && r.results && r.results[0];
        if (st && st.status === 'done') {
          done.push(x.dir.name + ' → ' + x.to);
          /* в настройках папка была записана по старому имени — переносим строку */
          if (cfg[x.dir.name.toLowerCase()]) return cpSaveSetting('этап ' + x.to, x.role.word);
        } else failed.push(x.dir.name + ': ' + ((st && (st.error || st.status)) || 'не переименована'));
      });
    });
  }, Promise.resolve());
  chain.then(function () {
    return plan.create.reduce(function (p, c) {
      return p.then(function () { return CPDisk.ensureDir(cat + '/' + c.name).then(function () { done.push('создана ' + c.name); }); });
    }, Promise.resolve());
  }).then(function () {
    cbBusyHide();
    if (window.console) console.info('[CP] папки каталога:', done, failed);
    cbToast((done.length ? 'Готово: ' + done.join(', ') : '') + (failed.length ? (done.length ? '. ' : '') + 'Не получилось: ' + failed.join(', ') : ''));
    return cpLoadShoots();
  }).catch(function (e) { cbBusyHide(); cpHandleError(e, 'Не удалось привести папки каталога в порядок'); });
}

(function cpCatSettingsDom() {
  var box = document.getElementById('cpSettings');
  var arch = document.getElementById('cpSetArchive');
  if (!box || !arch) return;
  var h = arch.previousElementSibling;
  if (h && h.tagName === 'H5') h.textContent = 'Папка съёмок (КАТАЛОГ со всеми этапами)';
  arch.insertAdjacentHTML('afterend', '<h5>Папки каталога — что показывать</h5><div id="cpCatBox"></div>');
  /* отдельные папки этапов в каталоге не нужны — берутся из него */
  ['cpRetouchInput', 'cpSet_approve', 'cpSet_retouched', 'cpSiteInput'].forEach(function (id) {
    var inp = document.getElementById(id);
    var line = inp && inp.closest('.cp-set-line');
    if (!line) return;
    line.classList.add('cp-stage-row');
    if (line.previousElementSibling && line.previousElementSibling.tagName === 'H5') line.previousElementSibling.classList.add('cp-stage-row');
  });
  box.addEventListener('change', function (e) {
    var sel = e.target.closest('[data-cp-cat]');
    if (!sel) return;
    var name = sel.getAttribute('data-cp-cat');
    sel.disabled = true;
    cpSaveSetting('этап ' + name, sel.value).then(function () {
      cbToast(name + ': ' + sel.value);
      return cpLoadShoots();
    }).catch(function (err) { cpHandleError(err, 'Не удалось сохранить настройку'); }).then(function () { sel.disabled = false; });
  });
  box.addEventListener('click', function (e) { if (e.target.closest('[data-cp-cat-make]')) cpCatMake(); });

  /* «Сохранить» у папки съёмок: сначала смотрим, каталог ли это */
  var btn = document.getElementById('cpArchiveApply');
  var applyOrig = btn && btn.onclick;
  if (!btn || !applyOrig) return;
  btn.onclick = function () {
    var self = this;
    var v = cpNormArchive(document.getElementById('cpArchiveInput').value);
    if (!v) return;
    btn.disabled = true;
    CPDisk.listDir(v).then(function (items) {
      cpSet('cp_catalog', cpCatLike(items) ? v.replace(/\/+$/, '') : '');
    }, function () { cpSet('cp_catalog', ''); }).then(function () {
      btn.disabled = false;
      applyOrig.call(self);
    });
  };
})();

(function cpCatCss() {
  var st = document.createElement('style');
  st.textContent = '#cpSettings.cp-cat .cp-stage-row{display:none}'
    + '.cp-cat-row{display:flex;align-items:center;gap:8px;margin:3px 0}.cp-cat-name{flex:1;font-size:12px}'
    + '.cp-cat-row select{background:#1d1d1b;color:inherit;border:1px solid #3a3a37;border-radius:4px;font:inherit;font-size:12px;padding:2px 4px}'
    + '.cp-cat-miss{font-size:12px;color:#d9a441}';
  document.head.appendChild(st);
})();
