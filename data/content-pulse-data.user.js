// ==UserScript==
// @name         Content Pulse · Данные
// @version      1.0.1
// @match        https://barinskim-cmyk.github.io/content-pulse/*
// @run-at       document-idle
// @grant        none
// @inject-into  page
// ==/UserScript==
(()=>{
'use strict';
if(location.origin!=='https://barinskim-cmyk.github.io'||!location.pathname.startsWith('/content-pulse/'))return;
// Даты съёмок — календарные, независимо от часового пояса компьютера и времени изменения папок.
const stages = {
  source: 'Отбор', approval: 'Согласование', retouch: 'Ретушь',
  review: 'Проверка', rework: 'Доработка', site: 'На сайте', reject: 'Брак'
};
const stageKeys = Object.keys(stages);
const statusText = { ...stages, partial: 'Частично сдана', done: 'Сдана', closed: 'Закрыта',
  empty: 'Нет артикулов', error: 'Неполные данные', pending: 'Загрузка…' };
const compare = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' }).compare;
const monthLabel = new Intl.DateTimeFormat('ru', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortDate = day => day ? day.split('-').reverse().join('.') : 'Без даты';
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const norm = text => String(text).normalize('NFC').trim().toLowerCase();
function shootName(raw) {
  return raw.replace(/^(?:!|\d{1,2})_/, '').replace(/\s*\+\s*$/, '').trim() || raw;
}
function shootDay(name) {
  let m = /^((?:19|20)\d{2})[-._](\d{1,2})[-._](\d{1,2})(?!\d)/.exec(name);
  if (!m) {
    const d = /^(\d{1,2})[.-](\d{1,2})[.-](\d{4}|\d{2})(?!\d)/.exec(name);
    if (!d) return '';
    m = ['', d[3].length === 2 ? '20' + d[3] : d[3], d[2], d[1]];
  }
  const day = [m[1], m[2].padStart(2, '0'), m[3].padStart(2, '0')].join('-');
  return iso(Date.UTC(+m[1], +m[2] - 1, +m[3])) === day ? day : '';
}
function periodOf(day, mode) {
  if (mode === 'day') return day;
  if (!day || mode === 'all' || mode === 'undated') return '';
  if (mode === 'month') return day.slice(0, 7);
  const d = new Date(day + 'T00:00:00Z');
  return iso(+d - ((d.getUTCDay() + 6) % 7) * 86400000);
}
function periodText(p) {
  if (p.length === 7) {
    const label = monthLabel.format(new Date(p + '-01T00:00:00Z'));
    return label[0].toUpperCase() + label.slice(1).replace(/ г\.$/, '');
  }
  const end = iso(Date.parse(p + 'T00:00:00Z') + 6 * 86400000);
  return shortDate(p).slice(0, p.slice(0,4) === end.slice(0,4) ? 5 : 10) + ' — ' + shortDate(end);
}
function inPeriod(row, f) {
  if (f.mode === 'all') return true;
  if (f.mode === 'undated') return !row.day;
  return !!row.day && periodOf(row.day, f.mode) === f.period;
}
function matches(row, f) {
  if (!inPeriod(row, f) || (f.type && row.type !== f.type)) return false;
  if (f.stage && !(row.counts[f.stage] || row.preview?.[f.stage] || row.status === f.stage ||
    (f.stage === 'active' && row.active) || (f.stage === 'finished' && row.finished))) return false;
  return !f.q || row.id.includes(f.q) || row.items.some(item => norm(item.code).includes(f.q));
}
function shootType(name) {
  const rule = typeof window !== 'undefined' && window.cpShootType?.(name);
  if (rule?.name) return rule.name;
  const known = { модель:'Модельная', модельная:'Модельная', моделька:'Модельная', предметка:'Предметка',
    оптика:'Оптика', обувь:'Обувь', аксессуары:'Аксессуары', имидж:'Имидж', видео:'Видео' };
  const part = norm(name).split(/[\s_.-]+/).find(s=>Object.hasOwn(known,s));
  return part ? known[part] : 'Без типа';
}
function makeRow(name) {
  return { id: norm(name), name, type:shootType(name), day: shootDay(name), times:{}, roots: [], items: [], counts: {},
    status: 'pending', active: false, finished: false, issues: new Set() };
}
// Единица учёта — один код внутри съёмки. Один код в разных съёмках считается в каждой.
function collectArticles() {
  const index = new Map();
  function note(code, stage, source, letter = '', key = 'sku:' + norm(code)) {
    if (!code) return;
    if (!index.has(key)) index.set(key, { code, seen: new Map(), card: key.startsWith('card:') });
    const seen = index.get(key).seen;
    if (!seen.has(stage)) seen.set(stage, { sources: new Set(), letters: new Set() });
    seen.get(stage).sources.add(source);
    if (letter) seen.get(stage).letters.add(letter);
  }
  function cards(data, letters) {
    if (!data) return;
    const cp = data.meta?.cp || {};
    const groups = new Map();
    for (const card of data.cards || []) {
      if (card.cpFolderMissing) continue;
      const ids = card.mode === 'auto' ? card.pids || [] : (card.slots || []).map(s => s?.pid).filter(Boolean);
      const status = cp.cardStatus?.[card.id]?.s;
      if (!ids.length && !card.cpArticle && status !== 'reshoot') continue;
      const versions = cp.rv?.[card.id] || [], last = versions[versions.length - 1];
      const letter = last?.letter || cp.delivered?.[card.id]?.letter || (card.tags || []).find(t => letters.includes(t)) || '';
      const state = status === 'reshoot' ? 'reject' : last?.status === 'rework' ? 'rework' :
        last?.status === 'review' ? 'review' :
        status === 'retouch' || letter ? 'retouch' : status === 'approval' ? 'approval' : 'source';
      const codes = String(card.cpArticle || '').split(',').map(s => s.trim()).filter(Boolean);
      // Свободные карточки считаем только для съёмок без товарных артикулов.
      for (const code of (codes.length ? codes : [card.title || card.id])) {
        const key = codes.length ? 'sku:' + norm(code) : 'card:' + card.id;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ code, state, letter, delivered: !!cp.delivered?.[card.id] });
      }
    }
    for (const [key, entries] of groups) {
      for (const entry of entries) {
        if (entry.state === 'reject' && entries.some(e => e.state !== 'reject')) continue;
        note(entry.code, entry.state, 'Карточка', entry.letter, key);
        if (entry.delivered) note(entry.code, 'marked', 'Отметка в карточке', entry.letter, key);
      }
    }
  }
  function hasSite(code) {
    return index.get('sku:' + norm(code))?.seen.has('site');
  }
  function list() {
    const all = [...index.values()], products = all.filter(x => !x.card);
    return (products.length ? products : all).map(({ code, seen, card }) => {
      // Не принимаем прошлую отметку в карточке за файл в папке сайта.
      const order = ['reject', 'rework', 'site', 'review', 'retouch', 'approval', 'source'];
      const stage = order.find(k => seen.has(k));
      const from = seen.get(stage);
      const assigned = order.map(k => seen.get(k)?.letters).find(set => set?.size);
      return { code, stage, card, letter: assigned ? [...assigned].sort(compare).join(', ') : '',
        source: [...from.sources].join(' · '), unconfirmed: seen.has('marked') && !seen.has('site') };
    }).sort((a,b) => stageKeys.indexOf(a.stage) - stageKeys.indexOf(b.stage) || compare(a.code, b.code));
  }
  return { note, cards, list, hasSite };
}
function finish(row, items) {
  const counts = Object.fromEntries(stageKeys.map(k => [k, 0]));
  for (const a of items) counts[a.stage]++;
  row.counts = counts;
  row.items = items;
  const n = items.length;
  row.finished = !!n && !row.issues.size && counts.site + counts.reject === n;
  row.active = !!n && !row.finished && !row.issues.size;
  row.status = row.issues.size ? 'error' : !n ? 'empty' : counts.site === n ? 'done' :
    counts.reject === n ? 'reject' : row.finished ? 'closed' : counts.rework ? 'rework' :
    counts.site ? 'partial' : ['review', 'retouch', 'approval', 'source'].find(k => counts[k]);
}
function totals(rows) {
  const t = { total: rows.length, active: 0, finished: 0, pending: 0, errors: 0, cards: 0, n: 0, empty: 0,
    estimates: { rows:0, n:0, source:0, approval:0, retouch:0, review:0, reject:0 },
    stages: Object.fromEntries(stageKeys.map(k => [k, 0])) };
  for (const row of rows) {
    if (row.status === 'pending') {
      t.pending++;
      if (row.preview) {
        t.estimates.rows++;
        for (const key of ['n','source','approval','retouch','review','reject']) t.estimates[key] += row.preview[key] || 0;
      }
      continue;
    }
    if (row.status === 'error') { t.errors++; continue; }
    if (row.status === 'empty') t.empty++;
    if (row.active) t.active++;
    if (row.finished) t.finished++;
    t.n += row.items.length;
    if (row.items[0]?.card) t.cards += row.items.length;
    for (const k of stageKeys) t.stages[k] += row.counts[k];
  }
  return t;
}

// Узкая граница с Content Pulse. Не вызываем загрузку витрины, сверку или запись сводок.
function catalogAPI(fresh) {
  const cp = window.CP, disk = window.CPDisk;
  if (!disk?.hasToken() || !cp || !window.cpCatalog?.() || !cp.catalogList) return null;
  const catalog = cp.archive;
  const user = cp.user;
  const current = () => disk.hasToken() && cp.user === user && cp.archive === catalog && window.cpCatalog() === catalog;
  const roots = cp.catalogList.filter(d => d.path.startsWith(catalog.replace(/\/+$/, '') + '/'))
    .map(d => ({ path: d.path, role: window.cpCatRoleOf(d.name) }))
    .filter(x => ['archive', 'source', 'approval', 'retouch', 'review', 'site'].includes(x.role));
  const letters = window.cpRetoucherTags();
  // Видимый отчёт использует общую очередь и её ограничение при 429. Не держим
  // его за всем фоновым архивом (3). У открытой ретуши остаётся приоритет 0.
  let closed = false;
  const request = fn => disk.bg(1, () => {
    if (closed || !current()) throw stopped;
    return fn();
  });
  return {
    catalog, roots, current, letters,
    close() { closed = true; },
    slow: () => !!disk.bgStat?.().slow,
    snapshot({role, path}) {
      const dirs = role === 'source' ? cp.shoots : cp.archRoot === path ? cp.archShoots : [];
      return (dirs || []).filter(d => d.path?.slice(0, d.path.lastIndexOf('/')) === path);
    },
    list(path) { return request(() => disk.listDir(path, null)); },
    state(path) {
      // Наличие файла уже проверено списком папки. Для отчёта версия записи не нужна.
      return request(async () => {
        let timer;
        try {
          const read = disk.hasProxy?.() && disk.proxyFile
            ? disk.proxyFile(path+'/_contentpulse.json').then(blob => blob.text()).then(JSON.parse)
            : disk.readState(path).then(result => result.data);
          const data = await Promise.race([read, new Promise((_, reject) => {
            timer = setTimeout(()=>reject(new Error('Нет ответа при чтении карточек')), 25000);
          })]);
          if (!data || typeof data !== 'object') throw new Error('Пустой отбор');
          return data;
        } finally { clearTimeout(timer); }
      });
    },
    parse(name, folder) {
      const match = /^([a-zа-яё]{1,3})_(.+)$/i.exec(folder);
      const letter = match ? window.cpLetterOf(match[1], letters) || match[1] : '';
      const code = window.cpArtCode(window.cpShootType(name), match ? match[2] : folder);
      return { code, letter };
    },
    // Снимок витрины содержит пути артикулов 02–04. Используем их, пока снимок свежий.
    // 05 читаем отдельно, чтобы проверить типы файлов и пустые папки.
    articleDirs(role, path, id) {
      if (fresh || !['approval','retouch','review'].includes(role) || cp.stageArtsFor !== catalog ||
          cp.stageFailed?.includes(role) || !cp.stageScanAt || Date.now()-cp.stageScanAt > 60000) return [];
      const dirs = cp.stageDirs?.[role]?.[id] || {};
      return Object.values(dirs).flat().filter(p => p.startsWith(path + '/'));
    },
    // При первом открытии берём уже прочитанное оглавление этапа, только из того же каталога.
    // Явное обновление всегда заново читает пути, даже если витрина помнит прежнюю сводку.
    indexed({ role, path }) {
      if (fresh || !cp.stageScanAt || Date.now()-cp.stageScanAt > 60000 || cp.stageFor !== catalog || cp.stageReadFor?.[role] !== catalog ||
          cp.stageFailed?.includes(role) || !cp.stagePaths?.[role] ||
          roots.filter(r => r.role === role).length !== 1) return null;
      const paths = Object.values(cp.stagePaths[role]).flat().filter(p => p.startsWith(path + '/'));
      return paths.length ? paths : null;
    }
  };
}
const leaf = path => path.split('/').pop();
const readyName = name => /^(?:(?:\d{1,2})[_. -]+)?готово$/i.test(name.trim());
const skip = name => /^[._]/.test(name) || readyName(name);
const folders = entries => entries.filter(x => x.type === 'dir' && !skip(x.name));
const media = item => item.type === 'file' && !/^[._]/.test(item.name) && item.size !== 0 &&
  (/^(image|video)\//.test(item.mime_type || '') || /\.(?:jpg|jpeg|png|tiff?|webp|heic|gif|psd|avif|bmp|mp4|mov|avi|mkv|m4v|webm)$/i.test(item.name));
const rootText = { source: 'Исходники', archive: 'Архив', approval: 'Согласование', retouch: 'Ретушь',
  review: 'Проверка', site: 'Сайт', ready: 'Архив · Готово', reject: 'Архив · Брак' };
const stopped = Symbol('closed');
// k в cp_sum v5 содержит семь взаимоисключающих счётчиков. Отметка о выдаче
// не подтверждает наличие фотографий. Используем её только в оценке общего числа.
function savedCounts(value) {
  if (typeof value !== 'string' || !value.startsWith('v5;')) return null;
  const match = /;k=(\d+(?:,\d+){6})(?:;|$)/.exec(value);
  if (!match) return null;
  const [source,approval,retouch,assigned,review,marked,reject] = match[1].split(',').map(Number);
  const n = source+approval+retouch+assigned+review+marked+reject;
  if (!Number.isSafeInteger(n) || !n) return null;
  return { n, source, approval, retouch:retouch+assigned, review, marked, reject };
}
function catalogReader(api, changed, priority) {
  const rows = new Map(), warnings = new Set(), cache = new Map(), work = new WeakMap();
  const progress = { folders:0, cards:0, last:Date.now() };
  const history = [];
  let readingHistory = false;
  function tick(key) { progress[key]++; progress.last = Date.now(); changed(); }
  let canceled = false, phase = 'Ищу съёмки';
  function check() { if (canceled || !api.current()) throw stopped; }
  async function list(path) {
    check();
    if (!cache.has(path)) {
      // Храним только имена и пути. Ссылки на фото и сами файлы для таблицы не нужны.
      const read = api.list(path).then(entries => {
        check();
        tick('folders');
        return entries.map(({ name, type, path, size, mime_type, custom_properties }) =>
          ({name, type, path, size, mime_type, summary:savedCounts(custom_properties?.cp_sum), downloaded:custom_properties?.cp_dl}));
      });
      cache.set(path, read);
    }
    const items = await cache.get(path);
    check();
    return items;
  }
  function add(role, path, summary) {
    const name = shootName(leaf(path)), id = norm(name);
    if (!name || skip(name)) return;
    if (!rows.has(id)) rows.set(id, makeRow(name));
    const row = rows.get(id);
    if (!row.roots.some(r => r.path === path && r.role === role)) {
      row.roots.push({ role, path });
      if (readingHistory && row.status !== 'pending') {
        row.status = 'pending';
        row.finished = row.active = false;
        row.preview = row.items.length ? {n:row.items.length} : null;
        row.counts = {};
      }
    }
    if (summary && (!row.preview || summary.n > row.preview.n)) row.preview = summary;
    return row;
  }
  function safeIndex(role, path) {
    return list(path).catch(e => {
      if (e === stopped) throw e;
      warnings.add(rootText[role]);
      return [];
    });
  }
  // Дата сдачи / буква / дроп — группы, а не названия съёмок.
  function group(name) {
    return /^(?:\d{1,2}\.\d{1,2}(?:\.\d{2,4})?|\d{4}[-.]\d{1,2}[-.]\d{1,2}|[a-zа-яё]{1,3}(?:[_ -]\d+)?|(?:дроп[_ -]?)?\d+)$/i.test(name);
  }
  async function pool(queue, width, visit) {
    async function worker() {
      while (queue.length) {
        check();
        await visit(queue.shift());
      }
    }
    await Promise.all(Array.from({length:Math.min(width,queue.length)}, worker));
  }
  async function discover(roots) {
    const unknownNames = [...rows.values()].some(r => !r.day && !r.roots.some(x => x.role==='source'));
    let level = [];
    for (const root of roots) {
      if (!readingHistory && root.role === 'site') {
        // Витрина отбрасывает «Готово» на любом этапе. У 05 это история сдач.
        // Обход истории выполняется отдельно, после выдачи текущих результатов.
        for (const dir of await safeIndex('site',root.path)) {
          if (dir.type === 'dir' && readyName(dir.name)) history.push({role:'site',path:dir.path});
        }
      }
      // У отдельной съёмки из 03 без даты на витрине может не быть пары в 04 и 05.
      const paths = readingHistory ? null : api.indexed(root);
      if (paths && (root.role === 'retouch' || !unknownNames)) paths.forEach(p => add(root.role, p));
      else level.push(root);
    }
    // Два места для соседних веток. Третье оставляем выбранной съёмке.
    for (let depth=0; level.length; depth++) {
      const next = [];
      await pool(level, 2, async ({role,path,probe}) => {
        const children = folders(await safeIndex(role,path));
        if (probe && !children.some(x => rows.has(norm(shootName(x.name))) || shootDay(shootName(x.name)))) {
          add(role,path);
          return;
        }
        for (const dir of children) {
          const name = shootName(dir.name);
          if (rows.has(norm(name)) || (shootDay(name) && !group(name))) { add(role,dir.path); continue; }
          if (depth >= 7) { warnings.add(rootText[role]); continue; }
          const checkName = role === 'retouch' || role === 'approval';
          if (checkName || !api.parse('',dir.name).code)
            next.push({role, path:dir.path, probe:checkName || !group(dir.name)});
        }
      });
      level = next;
    }
  }
  async function details(row) {
    // Индекс сдачи может найти ещё один дроп, пока уже читается отбор.
    // Дочитываем только новые пути и завершаем строку после окончания поиска.
    if (!work.has(row)) work.set(row,{ facts:collectArticles(), cursor:0 });
    const job = work.get(row), facts = job.facts;
    let rootPath;
    async function read(path, role, depth, unit, origin, downloaded) {
      if (depth > 12) { row.issues.add(rootText[role]); return; }
      let entries;
      try { entries = await list(path); }
      catch (e) { if (e === stopped) throw e; row.issues.add(rootText[role]); return; }
      cache.delete(path);
      const base = role === 'archive' || role === 'source';
      const stage = role === 'archive' ? 'source' : role === 'ready' ? 'site' : role;
      const onlyRetouch = role === 'retouch' && !row.roots.some(r=>r.role === 'source' || r.role === 'archive');
      if ((base || onlyRetouch) && !depth && entries.some(x => x.name === '_contentpulse.json' && x.type === 'file')) {
        try {
          const data = await api.state(path);
          check();
          tick('cards');
          readTimes(row.times, data);
          if (base) facts.cards(data, api.letters);
        } catch (e) {
          if (e === stopped) throw e;
          row.issues.add('Карточки');
        }
      }
      if (stage === 'site') {
        if (role === 'site' && entries.some(media)) {
          datedDrop(row.times,'site',rootPath);
          stamp(row.times,'download',downloaded);
        }
        if (unit && entries.some(media)) {
          facts.note(unit.code, 'site', origin, unit.letter);
          return;
        }
        if (!unit) for (const file of entries.filter(media)) {
          if (/^(IMG|DSC|DSCF|DSCN)_/i.test(file.name)) continue;
          const f = api.parse(row.name, file.name);
          if (f.code) facts.note(f.code, 'site', origin, f.letter);
        }
      }
      for (const dir of entries) {
        if (dir.type !== 'dir') continue;
        if (role === 'archive' && !depth && /^(готово|брак)$/i.test(dir.name)) {
          const kind = /^готово$/i.test(dir.name) ? 'ready' : 'reject';
          await read(dir.path, kind, 1, null, rootText[kind]);
          continue;
        }
        if (skip(dir.name) || /^лишние кадры$/i.test(dir.name)) continue;
        const item = unit || api.parse(row.name, dir.name.replace(/^(?:!|\d{1,2})_(?=\D)/, ''));
        if (!item.code) { await read(dir.path, role, depth + 1, null, origin, dir.downloaded || downloaded); continue; }
        if (stage === 'site') {
          if (role === 'site' || !facts.hasSite(item.code)) await read(dir.path, role, depth + 1, item, origin, dir.downloaded || downloaded);
        } else {
          const key = base && /_брак$/i.test(dir.name) ? 'reject' :
            role === 'review' && /_доработка$/i.test(dir.name) ? 'rework' : stage;
          if (role === 'review') datedDrop(row.times,'review',rootPath);
          facts.note(item.code, key, origin, item.letter);
        }
      }
    }
    while (job.cursor < row.roots.length) {
      const { role, path } = row.roots[job.cursor++];
      rootPath = path;
      const known = api.articleDirs?.(role, path, row.id);
      if (known?.length) {
        if (role === 'review') datedDrop(row.times, 'review', path);
        for (const dir of known) {
          const item = api.parse(row.name, leaf(dir).replace(/^(?:!|\d{1,2})_(?=\D)/, ''));
          const key = role === 'review' && /_доработка$/i.test(dir) ? 'rework' : role;
          facts.note(item.code, key, rootText[role], item.letter);
        }
        continue;
      }
      const origin = role === 'site' && history.some(d=>path.startsWith(d.path+'/')) ? 'Сайт · Готово' : rootText[role];
      try { await read(path, role, 0, null, origin); }
      catch (e) { if (e === stopped) throw e; row.issues.add(rootText[role]); }
    }
    check();
    if (!phase) {
      finish(row, facts.list());
      if (readingHistory || !history.length) work.delete(row);
      delete row.preview;
    } else {
      // Список артикулов можно раскрыть ещё до окончания поиска поздних сдач.
      row.items = facts.list();
      if (row.items.length && !row.issues.size && (!row.preview || row.items.length >= row.preview.n)) {
        row.preview = {n:row.items.length};
        for (const {stage} of row.items) {
          if (stage !== 'site') row.preview[stage] = (row.preview[stage] || 0) + 1;
        }
      }
    }
  }
  const inFlight = new Set();
  // Архив иногда содержит промежуточную папку с именем каталога. Раскрываем
  // её только при наличии отдельных съёмок. Обычные папки без даты сохраняем.
  function archiveGroup(dir) {
    const name = leaf(dir.path);
    return !dir.summary && !shootDay(shootName(name)) &&
      (norm(name) === norm(leaf(api.catalog || '')) || norm(name)==='каталог');
  }
  async function archiveEntries(dirs) {
    const result = dirs.filter(d=>!archiveGroup(d));
    for (const dir of dirs.filter(archiveGroup)) {
      const entries = await safeIndex('archive',dir.path);
      const nested = folders(entries);
      if (!entries.some(x => x.name === '_contentpulse.json' || media(x)) &&
          nested.length && nested.every(x => shootDay(shootName(x.name)) && !group(shootName(x.name)))) {
        result.push(...nested);
      } else result.push(dir);
    }
    return result;
  }
  async function readRows() {
    while (true) {
      check();
      const available = [...rows.values()].filter(r => r.status === 'pending' && !inFlight.has(r) &&
        (!phase || work.get(r)?.cursor !== r.roots.length));
      if (!available.length) return;
      available.sort((a,b) => b.day.localeCompare(a.day) || compare(a.name,b.name));
      const row = available[priority?.(available) || 0];
      inFlight.add(row);
      try { await details(row); }
      finally { inFlight.delete(row); }
      changed();
    }
  }
  async function run() {
    try {
      check();
      const initial = api.roots.filter(r => r.role === 'archive' || r.role === 'source');
      const base = new Map(initial.map(r => [r, (api.snapshot?.(r) || []).map(d =>
        ({path:d.path, summary:savedCounts(d.custom_properties?.cp_sum)}))
        .filter(d=>r.role !== 'archive' || !archiveGroup(d))]));
      // Заменяем предварительные списки целиком. Удалённая папка не останется в отчёте.
      const showBase = () => {
        rows.clear();
        for (const [root, dirs] of base) for (const d of dirs) add(root.role,d.path,d.summary);
        changed();
      };
      showBase();
      await pool(initial.slice(),3,async root => {
        const entries = await safeIndex(root.role,root.path);
        check();
        const dirs = folders(entries);
        base.set(root, root.role === 'archive' ? await archiveEntries(dirs) : dirs);
        check();
        showBase();
      });
      const stageRoots = api.roots.filter(r => !base.has(r));
      phase = 'Читаю этапы';
      const index = async () => {
        await discover(stageRoots.filter(r => r.role === 'retouch' || r.role === 'approval'));
        phase = 'Ищу папки сдачи';
        changed();
        await discover(stageRoots.filter(r => r.role === 'review' || r.role === 'site'));
        check();
        phase = '';
        changed();
        // Если считывание первых строк завершилось раньше поиска, всё равно
        // используем все три места очереди на большом архиве.
        await Promise.all(inFlight.size ? [readRows(),readRows()] : [readRows(),readRows(),readRows()]);
      };
      await Promise.all([index(),readRows()]);
      if (history.length) {
        check();
        readingHistory = true;
        phase = 'Проверяю историю сдач';
        changed();
        await discover(history);
        check();
        phase = '';
        changed();
        await Promise.all([readRows(),readRows(),readRows()]);
      }
    } catch (e) {
      cancel();
      throw e;
    } finally {
      cache.clear();
      for (const row of rows.values()) work.delete(row);
    }
  }
  function cancel() { canceled = true; cache.clear(); api.close?.(); }
  return { rows, warnings, progress, inFlight, run, get phase() { return phase; },
    get hasHistory() { return history.length > 0; }, cancel };
}

// На Диске modified может быть датой любого исправления. Для интервалов берём только записи действий.
const dayMS = 86400000;
const moscow = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
});
function inMoscow(ms) {
  const part = Object.fromEntries(moscow.formatToParts(ms).map(x=>[x.type,x.value]));
  return {day:part.year+'-'+part.month+'-'+part.day, clock:part.hour+':'+part.minute};
}
function stamp(t, key, value) {
  if (!key || !value || !/^\d{4}-\d\d-\d\dT\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/i.test(value)) return;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return;
  t[key] = Math.min(t[key] ?? ms, ms);
  t[key+'Last'] = Math.max(t[key+'Last'] ?? ms, ms);
}
function readTimes(t, data) {
  const m = data?.meta?.cp || {};
  const actions = new Map(Object.entries({
    to_approval:'approval',to_retouch:'retouch',download_retouch:'taken',
    rt_upload:'review',rt_upload_card:'review',rt_rework:'rework',rt_approve:'site',to_archive:'archive'
  }));
  for (const e of m.events || []) {
    if (e.actor !== 'Диск') stamp(t, actions.get(e.action), e.ts);
  }
  for (const entry of Object.values(m.cardStatus || {})) {
    if (entry.by !== 'Диск' && ['approval','retouch'].includes(entry.s)) stamp(t,entry.s,entry.ts);
  }
  for (const entry of Object.values(m.rtdl || {})) {
    if (entry.n === 1) stamp(t,'taken',entry.ts);
  }
  for (const versions of Object.values(m.rv || {})) {
    for (const v of versions || []) {
      if (!v.byArt && v.by !== 'Диск' && v.batch !== 'Диск') stamp(t,'review',v.ts);
      if (v.rby && v.rby !== 'Диск') {
        if (v.status === 'approved') stamp(t,'site',v.rts);
        if (v.status === 'rework') stamp(t,'rework',v.rts);
      }
    }
  }
  // delivered.ts может быть лишь временем сверки. Уточняем по журналу rt_approve и rts принятой версии.
}
function datedDrop(t, key, path) {
  const day = path.split('/').slice(0,-1).reverse()
    .find(x=>/^(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.(?:\d{4}|\d{2}))$/.test(x) && shootDay(x));
  if (!day) return;
  const d = shootDay(day);
  if (!t[key+'Day'] || d < t[key+'Day']) t[key+'Day'] = d;
  if (!t[key+'LastDay'] || d > t[key+'LastDay']) t[key+'LastDay'] = d;
}
function when(t,k) {
  const ms = t[k];
  if (Number.isFinite(ms)) return {...inMoscow(ms), ms};
  if (t[k+'Day']) return { day:t[k+'Day'], drop:true };
  return null;
}
function span(t, a, b) {
  if (!Number.isFinite(t[a]) || !Number.isFinite(t[b]) || t[b]<t[a]) return null;
  return t[b]-t[a];
}
function days(from,to) {
  if (!from || !to || from>to) return null;
  return (Date.parse(to)-Date.parse(from))/dayMS;
}
function duration(ms) {
  if (ms == null) return '—';
  if (ms < 60000) return '< 1 мин';
  const min = Math.round(ms/60000), hours = Math.floor(min/60);
  if (hours>=24) return Math.floor(hours/24)+' дн.'+(hours%24?' '+hours%24+' ч':'');
  return (hours ? hours+' ч' : '')+(min%60 ? (hours?' ':'')+min%60+' мин' : '');
}
function median(values) {
  const v=values.filter(Number.isFinite).sort((a,b)=>a-b), i=Math.floor(v.length/2);
  return !v.length ? null : v.length%2 ? v[i] : (v[i-1]+v[i])/2;
}
function timing(row) {
  const t = row.times;
  return {
    wait:span(t,'retouch','taken'), work:span(t,'retouch','review'),
    acceptance:span(t,'review','site'), handoff:span(t,'site','download'),
    cycle:row.finished && row.counts.site ? days(row.day,when(t,'siteLast')?.day) : null
  };
}

// Переход на выбранный этап, с сохранением стандартных проверок самого редактора.
function destination(row, selected) {
  const role = key => row.roots.find(x => x.role === key);
  const primary = role('source') || role('retouch') || role('archive');
  const map = {reject:'source', rework:'review'};
  const stage = key => map[key] || key;
  const candidates = [selected,row.status,'rework','review','retouch','approval','source','site','reject'];
  const chosen = candidates.find(k=>row.counts[k] && role(stage(k)));
  const target = role(stage(chosen)) || primary || row.roots[0];
  if (!target) return null;
  const view = target.role === 'archive' ? 'source' : target.role;
  // Не передаём 02/04/05 редактору в качестве пути для сохранения отбора.
  return { path:primary?.path, base:primary?.role, view, folder:target.path,
    label:view === 'source' ? rootText[primary?.role] : rootText[view] };
}
function folderURL(path) {
  const m = /^(?:vd:([A-Za-z0-9_-]+):)?disk:\/(.+)$/.exec(path || '');
  if (!m || m[2].split('/').some(s=>s === '.' || s === '..')) return '';
  return 'https://disk.yandex.ru/client/' + (m[1] ? 'aa/d_' + m[1] : 'disk') + '/' + m[2].split('/').map(encodeURIComponent).join('/');
}
async function openNative(row, dest, api) {
  const cp = window.CP, shelf = document.getElementById('cpShelf');
  if (!dest?.path || !api.current() || !shelf.classList.contains('cp-open') ||
      !api.roots.some(r=>r.role===dest.base && dest.path.startsWith(r.path+'/'))) return false;
  if (typeof window.cpOpenShoot !== 'function' || window.cpBusyNow?.()) return false;
  if (dest.base==='retouch' && !window.cpIsRetouchPath?.(dest.path)) return false;
  // Повторный переход в открытую съёмку не должен заново загрузить её поверх правок.
  if (cp.shoot?.path === dest.path) {
    document.getElementById('cpShelfClose').click();
  } else {
    await window.cpOpenShoot(dest.path, row.name, dest.view === 'source' ? '' : dest.view);
  }
  if (!api.current() || cp.shoot?.path !== dest.path || shelf.classList.contains('cp-open')) return false;
  // Для съёмок без исходников редактор сначала открывает 03.
  if (window.CP_SHOOT_VIEW?.key !== dest.view) {
    const tab = document.querySelector('#cpShootStageTabs [data-cp-shoot-stage="'+dest.view+'"]');
    if (tab) tab.click();
  }
  return true;
}

const intervalLabels = {wait:'03 → забрали', work:'03 → сдача в 04', acceptance:'04 → выгрузка в 05',
  handoff:'05 → скачали', cycle:'Съёмка → сдача в 05'};
const timeColumns = [['day','Дата'],['name','Съёмка'],['retouchAt','В ретушь'],['reviewAt','Первая сдача в 04'],
  ['work','03 → 04'],['siteAt','Первая выгрузка в 05'],['acceptance','04 → 05'],['cycle','Весь цикл']];
function timingValue(r, k) {
  if (k.endsWith('At')) {
    const at = when(r.times,k.slice(0,-2));
    return at?.ms ?? (at ? Date.parse(at.day) : null);
  }
  return timing(r)[k] ?? null;
}
function timingStats(rows,metric,esc) {
  const values = rows.filter(r=>!['error','pending'].includes(r.status)).map(timing);
  return Object.entries(intervalLabels).map(([k,label])=>{
    const v = values.map(x=>x[k]).filter(Number.isFinite), med = median(v);
    const display = med == null ? '—' : k === 'cycle' ? med.toLocaleString('ru-RU')+' дн.' : duration(med);
    const pending = !values.length && rows.some(r=>r.status==='pending');
    return metric(label,pending ? '…' : esc(display),pending ? 'Идёт сверка' : 'Медиана · '+v.length+' из '+rows.length,k==='cycle'?'positive':'');
  }).join('');
}
function planText(row,key,limit) {
  if (limit === '' || !row.day || ['pending','error','reject'].includes(row.status)) return '';
  const end = iso(Date.parse(row.day) + Number(limit)*dayMS);
  const closed = key === 'review' ? !!when(row.times,'review') || !!row.counts.site || !!row.counts.review || !!row.counts.rework : row.finished;
  const fact = closed && when(row.times,key==='review'?'review':'siteLast');
  const current = inMoscow(Date.now()).day;
  const verdict = closed && (!fact || fact.day<row.day) ? 'нет даты' :
    closed ? fact.day<=end ? 'в срок' : 'позже срока' : current>end ? 'срок прошёл' : current===end ? 'сегодня' : 'в работе';
  const late = verdict==='позже срока' || verdict==='срок прошёл';
  return '<small class="'+(late?'late':'')+'">До '+shortDate(end)+' · '+verdict+'</small>';
}
function stampText(t,key) {
  const at = when(t,key);
  if (!at) return '<span class="dash">—</span>';
  return shortDate(at.day) + '<small>'+(at.drop ? 'по папке' : at.clock+' МСК')+'</small>';
}
function timingCells(r,limits,esc) {
  const speed = timing(r);
  return '<td>'+stampText(r.times,'retouch')+'</td>'+
    '<td>'+stampText(r.times,'review')+planText(r,'review',limits.review)+'</td>'+
    '<td>'+esc(duration(speed.work))+'</td>'+
    '<td>'+stampText(r.times,'site')+planText(r,'site',limits.site)+'</td>'+
    '<td>'+esc(duration(speed.acceptance))+'</td>'+
    '<td>'+(speed.cycle==null ? '—' : speed.cycle+' дн.')+'</td>';
}
function timingDetails(row,esc) {
  const speed = timing(row);
  const steps = [['approval','Согласование'],['retouch','В ретушь'],['taken','Забрали в ретушь'],
    ['review','Первая сдача в 04'],['rework','На доработку'],['reviewLast','Последняя сдача в 04'],
    ['site','Первая выгрузка в 05'],['siteLast','Последняя выгрузка в 05'],['downloadLast','Отметка скачивания из 05'],['archive','В архив']];
  return '<div class="timeline">'+steps.map(([k,label])=>'<div><span>'+label+'</span>'+stampText(row.times,k)+'</div>').join('')+
    '</div><p>До скачивания ретушёром — '+esc(duration(speed.wait))+
    ' · От выгрузки до первой доступной отметки скачивания — '+esc(duration(speed.handoff))+'</p>';
}

const styleText = ":host{all:initial;display:block;--ink:#f2f1ed;--muted:#adaea9;--copper:#e0ac81;--line:#343431;--base:#141413;--field:#1c1c1a;--green:#94cea8;color:var(--ink);font:13px/1.45 Manrope,-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;font-variant-numeric:tabular-nums;color-scheme:dark}\n:host([hidden]),[hidden]{display:none!important}\n*{box-sizing:border-box}\nbutton,input,select{font:inherit;color:inherit}\nbutton,select,.search{border:1px solid var(--line);border-radius:6px;background:var(--field);min-height:34px;padding:6px 12px}\nbutton,select{cursor:pointer}\nbutton{display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;gap:7px}\nbutton:disabled,select:disabled{opacity:.55;cursor:default}\nbutton:hover:not(:disabled),select:hover,.search:focus-within{color:white;border-color:#716251;background:#272621}\nbutton:focus-visible,select:focus-visible,.search:focus-within{outline:2px solid var(--copper);outline-offset:1px}\nnav,.modes{display:flex;align-items:center;padding:3px;background:#1a1a18;border:1px solid var(--line);border-radius:7px;gap:1px}\nnav{margin-right:12px}\nnav button,.modes button,.picks button{min-height:28px;padding:4px 11px;background:transparent;color:var(--muted);border:1px solid transparent;font-size:12px;font-weight:550;border-radius:4px}\nnav button[aria-pressed=true],.modes button[aria-pressed=true],.picks button[aria-pressed=true]{color:#f3c7a2;background:#382c22;border-color:#674d37}\n#panel{position:fixed;inset:62px 0 0;background:var(--base);z-index:90;overflow:auto;overscroll-behavior:contain;color:var(--ink);text-align:left;letter-spacing:normal}\n.page{max-width:1750px;margin:auto;padding:28px clamp(18px,3vw,54px) 25px}\n.heading,.controls,.sync,.metric,.legend,.picks,.search{display:flex;align-items:center;gap:10px}\n.heading{justify-content:space-between;margin-bottom:23px}\nh1{font-size:clamp(22px,2.1vw,30px);letter-spacing:-.03em;line-height:1.26;font-weight:600;margin:0}\np,footer,#feedback,#catalog{color:var(--muted);font-size:12px;margin:6px 0 0}\n#feedback{margin:0 6px 0 0;text-align:right;white-space:pre-line;font-variant-numeric:tabular-nums}\n.estimate{color:#d9bb9e;font-weight:500;white-space:nowrap;font-size:12px}\n#catalog{max-width:65vw;overflow-wrap:anywhere}\n#refresh{font-size:12px}\n.controls{flex-wrap:wrap;margin-bottom:18px}\nselect{max-width:100%;padding-right:7px;font-size:12.5px;height:36px}\n#stage{width:156px}\n#reset{border:none;background:none;color:var(--copper);font-size:12px}\n.space{flex:1}\n.search{width:215px;gap:8px;height:36px;padding:5px 10px;color:var(--muted)}\n.search input{min-width:0;width:100%;background:none;color:var(--ink);border:0;outline:0;font-size:12.5px}\n.search input::placeholder{color:#999992}\n#metrics{display:grid;grid-template-columns:repeat(5,1fr);background:#1b1b19;border:1px solid var(--line);border-radius:9px 9px 0 0;padding:19px 0}\n.metric{padding:0 clamp(12px,1.7vw,34px);align-items:flex-start;flex-direction:column;gap:4px}\n.metric+.metric{border-left:1px solid var(--line)}\n.metric span{font-size:13px;color:#c9c8c0;font-weight:500}\n.metric strong{font:550 clamp(25px,2.5vw,36px)/1.3 Manrope,-apple-system,system-ui,sans-serif;letter-spacing:-.035em}\n.metric small{font-size:11.5px;color:var(--muted)}\n.metric em{font-size:65%;font-style:normal;color:var(--muted);font-weight:450}\n.positive strong{color:var(--green)}\n#info{background:#1b1b19;border:1px solid var(--line);border-top:none;border-radius:0 0 9px 9px;overflow:hidden}\n.strip{display:flex;height:5px;gap:2px;margin:0 clamp(12px,1.7vw,34px);border-radius:3px;overflow:hidden}\n.strip i{height:100%;border-radius:0;min-width:1px}\n.legend{gap:4px 16px;flex-wrap:wrap;padding:9px clamp(12px,1.7vw,34px) 10px}\n.legend button{font-size:12px;min-height:27px;color:#cccac5;background:transparent;padding:3px 0;border:0}\n.legend button[aria-pressed=true]{color:var(--copper);text-decoration:underline;text-underline-offset:4px}\n.legend b,.picks b{color:var(--ink);font-weight:600}\n.tone-source{--tone:#b4ad9e}.tone-approval{--tone:#bab0e5}.tone-retouch{--tone:#e1b273}.tone-review{--tone:#86b8e4}.tone-site,.tone-done,.tone-closed{--tone:var(--green)}.tone-reject,.tone-error{--tone:#ec968a}.tone-rework{--tone:#e98f60}.tone-partial{--tone:#a6cfd1}\ni{display:inline-block;background:var(--tone,#a5a59f);width:7px;height:7px;border-radius:50%;flex:none}\n.table-wrap{overflow:auto;margin-top:22px;border:1px solid var(--line);border-radius:8px;background:#191918}\ntable{width:100%;border-spacing:0;border-collapse:separate;text-align:right;font-size:13px}\nth,td{border-bottom:1px solid #30302d;vertical-align:middle;padding:13px 10px}\nth{padding:0 10px;background:#222220;color:#aaa9a1;font-size:11.5px;font-weight:500;white-space:nowrap}\nth button,td button[data-toggle]{padding:0;min-height:39px;background:transparent;color:inherit;border:0}\nth button:hover:not(:disabled),td button[data-toggle]:hover:not(:disabled){background:transparent;color:var(--copper)}\nth[aria-sort]{color:var(--copper)}\n.c-day,.c-name,.c-status,.c-site{text-align:left}\n.c-day{width:120px;padding:0 8px 0 16px;color:#b9b8b2;font-size:12px}\nth.c-day{padding-left:37px}\n.c-day svg{stroke:#adaba4}\n.opened .c-day svg{transform:rotate(90deg);stroke:var(--copper)}\n.c-name{min-width:182px;max-width:28vw;overflow-wrap:anywhere;font-weight:550}\n.c-name small{display:block;color:var(--muted);font-size:11px;font-weight:400;margin-top:3px}\n.c-status{width:159px}\n.status{color:var(--tone,#b3b3aa);display:inline-flex;gap:7px;align-items:center;font-size:12px;white-space:nowrap}\n.c-n{font-weight:650}\n.dash{color:#666660}\n.c-site{width:120px;min-width:104px;white-space:nowrap;padding-right:19px;color:#aaa9a3;font-size:12px}\n.c-site b{color:var(--ink);font-weight:600}\n.meter{height:4px;border-radius:2px;overflow:hidden;background:#3a3a36;margin-top:5px}\n.meter div{height:100%;background:var(--green)}\n.shoot{cursor:pointer}\n.shoot:hover{background:#22221f}\n.shoot.opened{background:#2b251f}\n.opened .c-day{box-shadow:inset 3px 0 var(--copper)}\ntbody>tr:last-child>td{border-bottom:0}\n.detail{background:#161614;text-align:left;padding:15px 26px 19px 37px}\n.picks{flex-wrap:wrap;gap:4px;margin-bottom:11px}\n.picks button{font-size:12px}\n.articles{font-size:12.5px;text-align:left;background:#1b1b19;border:1px solid #30302c;border-radius:6px;overflow:hidden}\n.articles th,.articles td{padding:8px 14px}\n.articles th{background:#21211f}\n.articles i{margin-right:8px}\n.articles td:first-child{width:21%;font-family:\"IBM Plex Mono\",ui-monospace,Menlo,monospace;overflow-wrap:anywhere}\n.articles td:nth-child(2){width:24%}\n.articles td:nth-child(3){width:17%}\n.articles td:last-child{color:var(--muted)}\n.hit td:first-child{color:#ffd69d;background:#443524}\n#nothing{text-align:center;padding:38px 12px;color:var(--muted)}\n#warning,.notice{margin:12px 0;padding:10px 14px;color:#ecd1a3;background:#30281e;border-radius:6px}\nfooter{padding-top:10px;font-size:11.5px;line-height:1.6}\n@media(max-width:1150px){\n  th,td{padding-left:7px;padding-right:7px}\n  .c-name{min-width:153px}\n  .c-site{min-width:90px;padding-right:12px}\n  .legend{column-gap:13px}\n  .space{display:none}\n}\n@media(max-width:960px){\n  .page{padding:18px 14px}\n  #metrics{grid-template-columns:repeat(5,minmax(0,1fr))}\n  .metric strong{font-size:22px}\n  .metric small{display:none}\n  .table-wrap>table>thead .c-source,.table-wrap>table>thead .c-approval,.table-wrap>table>thead .c-retouch,.table-wrap>table>thead .c-review,.table-wrap>table>thead .c-rework,.table-wrap>table>thead .c-reject,\n  .shoot td:nth-child(n+5):nth-child(-n+10){display:none}\n}\n@media(max-width:700px){\n  nav{margin-right:0}\n  nav button{padding:3px 7px}\n  .heading{align-items:flex-start;gap:7px;margin-bottom:16px}\n  .sync{flex-direction:column-reverse;align-items:flex-end;gap:4px}\n  #feedback{font-size:10px;margin:0;white-space:nowrap}\n  .controls{gap:7px}\n  .modes{width:100%}\n  .modes button{flex:1;padding:3px}\n  #stage{width:132px}\n  .search{flex:1;min-width:150px}\n  #metrics{display:flex;flex-wrap:wrap;gap:16px 0;padding:14px 0}\n  .metric span{font-size:12px}\n  .metric{width:33.33%;gap:0}\n  .metric:nth-child(n+4){width:50%}\n  .metric:nth-child(4){border:none}\n  .table-wrap{margin-top:15px}\n  .table-wrap>table,.table-wrap>table>tbody,.table-wrap>table>tbody>tr,.table-wrap>table>tbody>tr>td{display:block}\n  .table-wrap>table>thead{display:none}\n  .table-wrap>table>tbody>tr.shoot{display:grid;grid-template-columns:auto 1fr;gap:5px 10px;padding:10px 13px;border-bottom:1px solid var(--line)}\n  .table-wrap>table>tbody>tr.shoot>td{padding:0;width:auto;border:none;max-width:none;min-width:0}\n  .table-wrap>table>tbody>tr.shoot>td:nth-child(n+4):nth-child(-n+10){display:none}\n  .c-name{grid-column:1/3;grid-row:2}\n  .c-status{text-align:right}\n  .c-site{grid-column:1/3;display:flex!important;align-items:center;gap:4px}\n  .c-site:before{content:'На сайте'}\n  .meter{flex:1;margin:0 0 0 8px}\n  .c-day button[data-toggle]{min-height:22px}\n  .opened .c-day{box-shadow:none}\n  .detail{padding:10px}\n  .articles{font-size:11px;table-layout:fixed}\n  .articles th,.articles td{white-space:normal;overflow-wrap:anywhere;padding:6px 4px;font-size:11px}\n  .articles i{display:none}\n}\n\n.views{display:flex;gap:22px;border-bottom:1px solid var(--line);margin:-8px 0 16px}\n.views button{padding:9px 2px;border:0;border-bottom:2px solid transparent;border-radius:0;color:var(--muted);background:none;font-weight:600}\n.views button[aria-pressed=true]{border-bottom-color:var(--copper);color:var(--copper)}\n.open-name{display:inline;padding:0;border:0;min-height:0;text-align:left;background:none;color:#edc19e;line-height:1.55;white-space:normal;overflow-wrap:anywhere;cursor:pointer;text-underline-offset:3px;text-decoration:underline;text-decoration-color:#70543e}\n.open-name:hover:not(:disabled){background:none;color:#ffe4c5;text-decoration-color:currentColor}\n#type{max-width:180px}\n#plans{display:flex;flex-wrap:wrap;gap:8px 22px;align-items:center;margin:-3px 0 15px;color:var(--muted);font-size:12px}\n#plans input{width:63px;margin-left:6px;border:1px solid var(--line);border-radius:4px;padding:5px 6px;background:var(--field);color:var(--ink)}\n#metrics.time-summary{border-radius:9px}\n.time-summary .metric strong{font-size:clamp(16px,1.8vw,25px)}\n.time-table td small,.timeline small{display:block;color:var(--muted);font-size:11px;margin-top:3px}\n.time-table td small.late{color:#ef998b}\n.timeline{display:grid;grid-template-columns:repeat(5,1fr);gap:14px}\n.timeline span{display:block;color:var(--copper);font-size:12px;margin-bottom:4px}\n.timeline+p{margin-top:16px}\n@media(max-width:1150px){.time-table .shoot td{display:table-cell}.time-table>table{min-width:880px}}\n@media(max-width:700px){\n .modes button{font-size:11px}\n #type,#period{max-width:100%}\n .time-table>table{min-width:0}\n .time-table>table>tbody>tr.shoot>td:nth-child(n+3){display:block!important;grid-column:1/3;text-align:left;font-size:12px}\n .time-table>table>tbody>tr.shoot>td:nth-child(3){grid-row:3}\n .time-table>table>tbody>tr.shoot>td:nth-child(n+3)::before{display:inline-block;width:38%;color:var(--muted)}\n .time-table .shoot td:nth-child(3)::before{content:'В ретушь'}\n .time-table .shoot td:nth-child(4)::before{content:'Сдача в 04'}\n .time-table .shoot td:nth-child(5)::before{content:'03 → 04'}\n .time-table .shoot td:nth-child(6)::before{content:'Выгрузка в 05'}\n .time-table .shoot td:nth-child(7)::before{content:'04 → 05'}\n .time-table .shoot td:nth-child(8)::before{content:'Весь цикл'}\n .time-table .shoot td:nth-child(n+3) small{display:inline;margin-left:6px}\n .timeline{grid-template-columns:1fr 1fr}\n}\n";
// Изолированная панель внутри своей теневой разметки. Не подменяет функции витрины.
function mount({ getAPI, demo = false, autoOpen = false }) {
  const shelf = document.getElementById('cpShelf');
  const head = shelf?.querySelector('.cp-shelf-head');
  const anchor = head?.querySelector('#cpUser');
  if (!anchor) return;
  const previous = head.querySelector('cp-data-tab');
  if (previous) { previous.shadowRoot?.querySelector('#show').click(); return; }
  const host = document.createElement('cp-data-tab');
  const root = host.attachShadow({ mode: 'open' });
  const $ = sel => root.querySelector(sel);
  const esc = val => String(val ?? '').replace(/[&<>"']/g, c =>
    ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
  const fmt = n => n.toLocaleString('ru-RU');
  const pct = (n, whole) => whole ? Math.floor(n * 100 / whole) : 0;
  const opt = (key, label) => '<option value="' + esc(key) + '">' + esc(label) + '</option>';
  const svg = (d, size = 16) => '<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+d+'"/></svg>';
  const arrow = svg('M9 5l7 7-7 7', 14);
  const labels = { all:'Всё время', day:'Дата', week:'Неделя', month:'Месяц', undated:'Без даты' };
  const blank = () => ({ mode:'all', period:'', type:'', stage:'', q:'' });
  let filter = blank(), reader, api, busy = false, open = false, issue = '', updated = 0, timer, pulse;
  let order = 'day', direction = -1, times = false, jumping = false, returning = false;
  const limits = { review:'', site:'' };
  const expanded = new Map();
  const options = Object.keys(labels).map(k => '<button data-mode="'+k+'">'+labels[k]+'</button>').join('');
  root.innerHTML = '<style>' + styleText + '</style>' +
    '<nav aria-label="Разделы витрины"><button id="back" aria-pressed="true">Съёмки</button>' +
    '<button id="show" aria-controls="panel" aria-pressed="false">' + svg('M3 20h18M5 16v-5m7 5V4m7 12V8') + 'Данные</button></nav>' +
    '<section id="panel" aria-labelledby="title" hidden>' +
    '<div class="page"><div class="heading"><div><h1 id="title">Сводка съёмок</h1><p id="catalog"></p></div>' +
    '<div class="sync"><span id="feedback" role="status"></span>' +
    '<button id="refresh">'+svg('M20 5v5h-5M4 19v-5h5M5 9a7.5 7.5 0 0 1 13-2l2 3M4 14l2 3a7.5 7.5 0 0 0 13-2')+'Обновить</button></div></div>' +
    '<div class="views" role="group" aria-label="Отчёты"><button data-view="summary" aria-pressed="true">Сводка</button><button data-view="times" aria-pressed="false">Сроки</button></div>' +
    '<div class="controls"><div class="modes" role="group" aria-label="Период съёмки">'+options+'</div>' +
    '<select id="period" aria-label="Выбрать период" hidden></select>' +
    '<select id="type" aria-label="Тип съёмки"></select>' +
    '<div class="space"></div><label class="search">'+svg('M20 20l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0') +
    '<input type="search" aria-label="Поиск по съёмке или артикулу" placeholder="Съёмка или артикул"></label>' +
    '<select id="stage" aria-label="Статус или этап">'+opt('','Все статусы')+opt('active','В работе')+opt('finished','Завершены')+
      opt('done','Сдана полностью')+opt('closed','Сдана с браком')+opt('partial','Частично сдана')+opt('empty','Нет артикулов')+opt('error','Неполные данные')+
      '<optgroup label="Есть артикулы на этапе">'+stageKeys.map(k => opt(k,stages[k])).join('')+'</optgroup></select>' +
    '<button id="reset" title="Очистить все фильтры" hidden>Сбросить</button></div>' +
    '<div id="plans" hidden><span>План от даты съёмки, календарных дней</span>' +
    '<label>До первой сдачи в 04 <input id="due-review" type="number" min="0" max="3650" step="1" placeholder="—"></label>'+
    '<label>До полной сдачи в 05 <input id="due-site" type="number" min="0" max="3650" step="1" placeholder="—"></label></div>'+
    '<div id="warning" hidden></div><div id="metrics"></div><div id="info"></div>' +
    '<div class="table-wrap"><table aria-label="Съёмки"><thead><tr></tr></thead><tbody id="rows"></tbody></table>' +
    '<div id="nothing" hidden></div></div>' +
    '<footer id="time-note" hidden>Время московское. Интервалы в часах — между первыми зарегистрированными действиями по съёмке. Весь цикл — календарные дни от съёмки до последней выгрузки у завершённых съёмок. Даты по папкам не участвуют в расчёте часов. Прочерк означает, что надёжной пары дат нет.</footer>' +
    '<footer id="summary-note">Дата взята из названия съёмки. «На сайте» учитывает фото и видео в 05, включая «05_САЙТ/ГОТОВО», и в «Готово» внутри архива. В каждой съёмке артикул учитывается один раз.</footer></div></section>';
  head.insertBefore(host, anchor);
  const panel = $('#panel');
  const fit = () => { panel.style.top = Math.max(0, head.getBoundingClientRect().bottom) + 'px'; };
  const resize = new ResizeObserver(fit);
  resize.observe(head);
  const summaryColumns = [['day','Дата'],['name','Съёмка'],['status','Статус'],['n','Всего'],['source','Отбор'],
    ['approval','Соглас.'],['retouch','Ретушь'],['review','Проверка'],['rework','Дораб.'],['reject','Брак'],['site','На сайте']];
  let columns = summaryColumns;
  function tableHead() {
    $('thead tr').innerHTML = columns.map(([k,label]) => '<th scope="col" class="c-'+k+'" '+
      (k === order ? 'aria-sort="'+(direction === 1 ? 'ascending':'descending')+'"' : '')+'>'+
      '<button data-sort="'+k+'" title="'+esc(stages[k] || label)+'">'+label+(k === order ? direction === 1 ? ' ↑' : ' ↓' : '')+'</button></th>').join('');
  }
  tableHead();
  function sorted(rows) {
    const value = r => order === 'status' ? statusText[r.status] : order === 'n' ? r.preview?.n ?? r.items.length :
      order === 'site' ? r.items.length && r.status !== 'pending' ? r.counts.site / r.items.length : -1 :
      r[order] ?? r.counts[order] ?? r.preview?.[order] ?? -1;
    const numeric = times && !['day','name'].includes(order);
    return rows.sort((a,b) => {
      if (numeric) {
        const x = timingValue(a,order), y = timingValue(b,order);
        if (x==null || y==null) return (x==null)-(y==null) || compare(a.name,b.name);
        return (x-y)*direction || compare(a.name,b.name);
      }
      if (order === 'day' && !!a.day !== !!b.day) return a.day ? -1 : 1;
      const x = value(a), y = value(b);
      return (typeof x === 'string' ? compare(x,y) : x - y) * direction ||
        b.day.localeCompare(a.day) || compare(a.name, b.name);
    });
  }
  function metric(label, n, hint, cls = '') {
    return '<div class="metric '+cls+'"><span>'+label+'</span><strong>'+fmt(n)+'</strong><small>'+hint+'</small></div>';
  }
  function renderStats(t) {
    const s = t.stages, a = t.estimates;
    const checked = t.total - t.pending - t.errors;
    const waiting = busy && (!t.total || t.pending > 0);
    const missing = !checked && (waiting || t.errors || issue || reader?.warnings.size);
    const notYet = busy ? '…' : '—';
    const counted = n => missing ? notYet : fmt(n);
    const stageCount = k => a[k] ? '≈ '+fmt(s[k]+a[k]) : counted(s[k]);
    const scope = waiting || t.errors ? 'Проверено '+fmt(checked)+' из '+fmt(t.total) : '';
    const size = a.rows ? '≈ '+fmt(t.n+a.n) : counted(t.n);
    const note = a.rows ? 'Учтено '+fmt(checked+a.rows)+' из '+fmt(t.total)+' съёмок' :
      missing ? 'Сверка артикулов' : 'В ретуши · '+fmt(s.retouch)+' &nbsp; Брак · '+fmt(s.reject);
    const site = !t.n ? notYet : fmt(s.site)+'<em> / '+fmt(t.n)+'</em>';
    $('#metrics').innerHTML =
      metric('Съёмки', t.total || (missing ? notYet : 0), scope || (t.empty ? 'Без артикулов · '+t.empty : 'По текущему фильтру')) +
      metric('В работе', counted(t.active), scope ? 'По проверенным съёмкам' : 'Незавершённые съёмки') +
      metric('Завершены', counted(t.finished), scope ? 'По проверенным съёмкам' : 'Все сданы или в браке', missing ? '' : 'positive') +
      metric(t.cards ? 'Артикулы и карточки' : 'Артикулы', size, note) +
      metric('На сайте', site, t.n ? scope ? 'По проверенным съёмкам' : pct(s.site,t.n)+'% от общего числа' :
        waiting ? 'Проверяю файлы' : 'Нет данных', t.n ? 'positive' : '');
    const strip = stageKeys.filter(k=>s[k]).map(k => '<i class="tone-'+k+'" style="flex:'+s[k]+'" title="'+stages[k]+' · '+s[k]+'"></i>').join('');
    $('#info').innerHTML = (strip ? '<div class="strip">'+strip+'</div>' : '') + '<div class="legend">'+
      stageKeys.map(k => '<button data-stage="'+k+'" aria-pressed="'+(k === filter.stage)+'" title="Показать съёмки с артикулами на этапе «'+stages[k]+'»"><i class="tone-'+k+'"></i>'+stages[k]+' <b>'+stageCount(k)+'</b></button>').join('')+'</div>';
  }
  function detail(r, selected) {
    if (r.status === 'pending') {
      if (!r.items.length) return '<p>Съёмка в начале очереди. Читаю папки и карточки…</p>';
      return '<p>Найдены артикулы. Этапы уточняются.</p><p>'+r.items.map(a=>esc(a.code)).join(' · ')+'</p>';
    }
    let text = r.issues.size ? '<p class="notice">Не удалось прочитать все данные. Проверьте разделы «'+esc([...r.issues].join('», «'))+'». Съёмка исключена из итогов по артикулам.</p>' : '';
    if (!r.items.length) return text + '<p>Не нашлось папок с кодами артикулов или заполненных карточек.</p>';
    const list = selected ? r.items.filter(a=>a.stage===selected) : r.items;
    const chip = (k,label,n) => '<button data-pick="'+k+'" aria-pressed="'+(k===selected)+'">'+label+' <b>'+n+'</b></button>';
    return text+'<div class="picks">'+chip('','Все',r.items.length)+stageKeys.filter(k=>r.counts[k]).map(k=>chip(k,stages[k],r.counts[k])).join('')+'</div>' +
      '<table class="articles" aria-label="Артикулы съёмки '+esc(r.name)+'"><thead><tr><th>'+(r.items[0].card?'Карточка':'Артикул')+'</th><th>Текущий этап</th><th>Ретушёр</th><th>По каким данным</th></tr></thead><tbody>'+
      list.map(a=>'<tr'+(filter.q && norm(a.code).includes(filter.q)?' class="hit"':'')+'><td>'+esc(a.code)+'</td><td><i class="tone-'+a.stage+'"></i>'+stages[a.stage]+'</td><td>'+esc(a.letter || '—')+'</td><td>'+esc(a.source)+(a.unconfirmed?' · В карточке есть отметка о сдаче, файлы не подтверждены':'')+'</td></tr>').join('')+'</tbody></table>';
  }
  function nameLink(r,active) {
    const dest = destination(r,active || filter.stage);
    const text = esc(r.name);
    if (!dest || r.status === 'pending') return text;
    if (!dest.path && !demo) {
      const url = folderURL(dest.folder);
      return url ? '<a class="open-name" title="Открыть папку этапа на Диске" target="_blank" rel="noopener noreferrer" href="'+esc(url)+'">'+text+' ↗</a>' : text;
    }
    return '<button class="open-name" data-open title="Открыть съёмку · '+esc(dest.label)+'">'+text+'</button>';
  }
  async function jump(key) {
    const row = reader?.rows.get(key);
    if (!row || !api?.current() || jumping) return;
    const dest = destination(row,expanded.get(key) || filter.stage);
    if (demo) {
      expanded.set(key,dest.view==='source' ? '' : dest.view);
      issue = 'В примере раскрыты артикулы. На рабочей витрине откроется съёмка на этапе «'+dest.label+'».';
      render(); return;
    }
    jumping = true;
    returning = true;
    try {
      if (!await openNative(row,dest,api)) {
        returning = false;
        if (open) { issue = 'Съёмка не открылась. Проверьте доступ к папке и дождитесь завершения текущей операции.'; render(); }
      }
    } catch (e) {
      returning = false;
      if (open) { issue = 'Нет доступа к этой съёмке. Обновите сводку и повторите попытку.'; render(); }
    } finally { jumping = false; }
  }
  function rowHTML(r) {
    const n = r.items.length, done = r.counts.site || 0;
    const estimate = value => '<span class="estimate" title="Предварительно, идёт сверка">≈ '+fmt(value)+'</span>';
    const total = r.status !== 'pending' ? fmt(n) : r.preview ? estimate(r.preview.n) : '…';
    const status = r.status !== 'pending' ? statusText[r.status] : reader.inFlight.has(r) ? 'Сверяю…' :
      r.items.length ? 'Уточняю этапы…' : 'В очереди';
    const key = esc(r.id), visible = expanded.has(r.id), active = expanded.get(r.id);
    const count = k => '<td class="c-'+k+'">'+(r.preview?.[k] ? estimate(r.preview[k]) : r.counts[k] || '<span class="dash">—</span>')+'</td>';
    const group = r.roots.some(x=>x.role==='source') ? '' : r.roots.some(x=>x.role==='archive') ? 'В архиве' : 'Без исходников';
    const meter = r.status === 'pending' ? '…' : r.status === 'error' ? 'Не проверено' :
      n ? '<b>'+done+'</b> из '+n+'<div class="meter"><div style="width:'+pct(done,n)+'%"></div></div>' : '—';
    const common = '<tr class="shoot'+(visible?' opened':'')+'" data-key="'+key+'">' +
      '<td class="c-day"><button data-toggle aria-expanded="'+visible+'" aria-label="'+(times ? 'Даты этапов' : 'Артикулы')+' · '+esc(r.name)+'">'+arrow+shortDate(r.day)+'</button></td>' +
      '<td class="c-name">'+nameLink(r,active)+(group ? '<small>'+group+'</small>' : '')+'</td>';
    if (times) return common + timingCells(r,limits,esc)+'</tr>' +
      (visible ? '<tr data-key="'+key+'"><td class="detail" colspan="'+columns.length+'">'+timingDetails(r,esc)+'</td></tr>' : '');
    return common+'<td class="c-status"><span class="status tone-'+r.status+'"><i></i>'+status+'</span></td>'+
      '<td class="c-n">'+total+'</td>'+
      ['source','approval','retouch','review','rework','reject'].map(count).join('')+
      '<td class="c-site">'+meter+'</td></tr>' +
      (visible ? '<tr data-key="'+key+'"><td class="detail" colspan="'+columns.length+'">'+detail(r,r.counts[active]?active:'')+'</td></tr>' : '');
  }
  function feedback() {
    if (!busy) {
      $('#feedback').textContent = updated ? 'Обновлено в '+new Date(updated).toLocaleTimeString('ru-RU', {hour:'2-digit',minute:'2-digit'}) : '';
      return;
    }
    const {folders,cards,last} = reader.progress;
    const wait = Math.floor((Date.now()-last)/1000);
    const n = [...reader.rows.values()].filter(r=>r.status !== 'pending').length;
    const stage = reader.phase || 'Сверено съёмок · '+n+' из '+reader.rows.size;
    const details = api.slow?.() ? 'Диск ограничил скорость' : wait >= 10 ? 'Жду ответ Диска '+wait+' с' :
      'Прочитано папок · '+fmt(folders)+(cards ? '  ·  Отборов · '+cards : '');
    $('#feedback').textContent = stage+'\n'+details;
  }
  function render() {
    if (!open) return;
    if (api && !api.current()) { close(true); return; }
    const rows = reader ? [...reader.rows.values()] : [];
    const select = $('#period');
    const need = ['day','week','month'].includes(filter.mode);
    const types = [...new Set(rows.map(r=>r.type))].sort(compare);
    if (filter.type && !types.includes(filter.type)) {
      if (busy) types.push(filter.type);
      else filter.type = '';
    }
    const typeHTML = opt('','Все типы съёмки')+types.map(k=>opt(k,k)).join('');
    if ($('#type').innerHTML !== typeHTML) $('#type').innerHTML = typeHTML;
    $('#type').value = filter.type;
    select.hidden = !need;
    if (need) {
      const periods = [...new Set(rows.filter(r=>r.day).map(r=>periodOf(r.day, filter.mode)))].sort().reverse();
      if (!periods.includes(filter.period) && (!filter.period || !busy)) filter.period = periods[0] || '';
      const html = periods.map(p=>opt(p,filter.mode==='day'?shortDate(p):periodText(p))).join('') || opt('','Нет дат');
      if (select.innerHTML !== html) select.innerHTML = html;
      select.value = filter.period;
      select.disabled = !periods.length;
    }
    root.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed', b.dataset.mode===filter.mode));
    $('#stage').value = filter.stage;
    $('#reset').hidden = !(filter.q || filter.stage || filter.type || filter.mode !== 'all');
    const view = sorted(rows.filter(r => matches(r, filter)));
    const t = totals(view), pending = rows.filter(r=>r.status==='pending').length;
    const warnings = [...(reader?.warnings || [])];
    let warning = issue;
    if (busy && !issue && (pending || reader.hasHistory)) warning += times ? 'Даты и интервалы уточняются по мере чтения съёмок.' :
      '≈ означает предварительную оценку. '+(reader.hasHistory ? 'Итоги уточняются с учётом истории сдач в 05.' :
      'Сдачу подтверждаем по файлам.')+' Раскройте нужную съёмку, чтобы проверить её раньше.';
    if (warnings.length) warning += ' Не все папки прочитаны ('+warnings.join(', ')+'). Итоги предварительные.';
    if (t.errors) warning += ' Съёмок с неполными данными — '+t.errors+'. Их артикулы не входят в итоги.';
    $('#warning').textContent = warning;
    $('#warning').hidden = !warning;
    feedback();
    $('#refresh').disabled = busy;
    $('#plans').hidden = !times;
    $('#info').hidden = times;
    $('#time-note').hidden = !times;
    $('#summary-note').hidden = times;
    $('.table-wrap').classList.toggle('time-table',times);
    $('#metrics').classList.toggle('time-summary',times);
    $('#title').textContent = times ? 'Сроки по съёмкам' : 'Сводка съёмок';
    root.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String((b.dataset.view==='times')===times)));
    if (times) $('#metrics').innerHTML = timingStats(view,metric,esc);
    else renderStats(t);
    const focus = root.activeElement, key = focus?.closest('[data-key]')?.dataset.key;
    const target = focus?.closest('#rows') ? { key, pick:focus.dataset.pick } : null;
    const body = $('#rows');
    body.innerHTML = view.map(rowHTML).join('');
    if (target) {
      const btn = Array.from(body.querySelectorAll('[data-toggle],[data-pick]')).find(el=>
        el.closest('[data-key]').dataset.key === key && el.dataset.pick === target.pick);
      btn?.focus({preventScroll:true});
    }
    $('#nothing').hidden = !!view.length;
    $('#nothing').textContent = busy ? 'Читаю каталог…' : issue ? '' : rows.length ? 'По этим условиям съёмок нет. Измените период или сбросьте фильтры.' : 'В этом каталоге нет съёмок.';
  }
  function schedule() {
    if (!timer && open) timer = setTimeout(()=>{timer = null; render();}, 180);
  }
  async function load(fresh) {
    clearInterval(pulse);
    reader?.cancel();
    api = getAPI(fresh);
    issue = ''; updated = 0;
    if (!api || !api.roots.length) {
      $('#catalog').textContent = '';
      reader = null; busy = false;
      issue = 'Откройте каталог со съёмками на витрине и нажмите «Обновить».';
      render(); return;
    }
    $('#catalog').textContent = (demo ? 'Демонстрационные данные' : leaf(api.catalog))+'  /  '+ (demo ? 'Без подключения к Диску' : 'Только чтение');
    busy = true;
    const mine = reader = catalogReader(api, schedule, queue => {
      const i = queue.findIndex(r=>expanded.has(r.id));
      if (i>=0) return i;
      const p = queue.findIndex(r=>inPeriod(r, filter) && (!filter.type || filter.type === r.type) && (!filter.q || r.id.includes(filter.q)));
      return Math.max(p,0);
    });
    try {
      const run = mine.run();
      render();
      pulse = setInterval(feedback, 1000);
      await run;
      if (reader===mine) updated = Date.now();
    }
    catch (e) { if (reader === mine && e !== stopped) issue = 'Сверка прервалась. Обновите сводку.'; }
    finally { if (reader === mine) { clearInterval(pulse); busy = false; render(); } }
  }
  function reset() { filter = blank(); $('.search input').value = ''; expanded.clear(); }
  function close(clear = false) {
    open = false; panel.hidden = true;
    $('#show').setAttribute('aria-pressed','false');
    $('#back').setAttribute('aria-pressed','true');
    clearTimeout(timer); timer = null; clearInterval(pulse);
    if (clear || busy) {
      reader?.cancel(); api = reader = null; updated = 0; busy = false;
      $('#rows').replaceChildren(); $('#metrics').replaceChildren(); $('#info').replaceChildren();
    }
    if (clear) {
      for (const k of Object.keys(limits)) { limits[k] = ''; $('#due-'+k).value = ''; }
      returning = false;
      reset();
      $('#catalog').textContent = ''; $('#period').replaceChildren();
      $('#warning').textContent = ''; $('#feedback').textContent = '';
    }
  }
  function show() {
    if (open) return;
    if (api && !api.current()) close(true);
    open = true; fit(); panel.hidden = false;
    $('#show').setAttribute('aria-pressed','true');
    $('#back').setAttribute('aria-pressed','false');
    $('#show').focus({preventScroll:true});
    if (!reader || Date.now() - updated > 60000) load(false);
    else render();
  }
  root.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape' && open) { close(); $('#back').focus(); }
    if (e.key === 'Tab' && open) {
      const controls = [...root.querySelectorAll('button:not(:disabled), select:not(:disabled), input')].filter(el=>el.getClientRects().length);
      const first = controls[0], last = controls[controls.length-1];
      if (e.shiftKey && root.activeElement === first) { e.preventDefault(); last.focus(); }
      if (!e.shiftKey && root.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  root.addEventListener('click', e => {
    e.stopPropagation();
    const b = e.target.closest('button');
    if (b?.id==='show') return show();
    if (b?.id==='back') return close();
    if (b?.id==='refresh') return load(true);
    const row = e.target.closest('[data-key]'), key = row?.dataset.key;
    if (e.target.closest('a.open-name')) return;
    if (b?.hasAttribute('data-open')) return jump(key);
    if (b?.dataset.view) {
      times = b.dataset.view==='times';
      columns = times ? timeColumns : summaryColumns;
      if (!columns.some(([k])=>k===order)) { order = 'day'; direction = -1; }
      tableHead();
    } else if (b?.id==='reset') reset();
    else if (b?.dataset.mode) { filter.mode = b.dataset.mode; filter.period = ''; }
    else if (b?.dataset.stage) filter.stage = filter.stage === b.dataset.stage ? '' : b.dataset.stage;
    else if (b?.dataset.sort) {
      direction = order===b.dataset.sort ? -direction : b.dataset.sort==='name' ? 1 : -1;
      order = b.dataset.sort; tableHead();
    } else if (b?.hasAttribute('data-pick')) expanded.set(key, b.dataset.pick);
    else if (row?.classList.contains('shoot')) {
      if (expanded.has(key)) expanded.delete(key);
      else expanded.set(key, '');
    } else return;
    render();
  });
  for (const k of Object.keys(limits)) {
    $('#due-'+k).oninput = e=>{
      const field = e.target;
      limits[k] = field.validity.valid ? field.value : '';
      render();
    };
  }
  $('#type').onchange = e=>{ filter.type = e.target.value; render(); };
  $('#period').onchange = e=>{ filter.period = e.target.value; render(); };
  $('#stage').onchange = e=>{ filter.stage = e.target.value; render(); };
  $('.search input').oninput = e=>{ filter.q = norm(e.target.value); render(); };
  if (!demo) {
    const bar = shelf.querySelector('#cpShelfBar');
    const sync = () => {
      const logged = !!window.CPDisk?.hasToken();
      host.hidden = !logged;
      if (!logged || (api && !api.current())) close(true);
      else if (!shelf.classList.contains('cp-open')) close();
      else if (returning && !open) {
        returning = false;
        show();
      }
    };
    const observer = new MutationObserver(sync);
    observer.observe(shelf, {attributes:true, attributeFilter:['class']});
    if (bar) observer.observe(bar, {attributes:true, attributeFilter:['style']});
    observer.observe(anchor, {childList:true});
    sync();
  }
  if (demo || (autoOpen && shelf.classList.contains('cp-open') && !host.hidden)) show();
}

mount({ getAPI:catalogAPI, autoOpen:document.currentScript?.dataset.open === 'true' });
})();
