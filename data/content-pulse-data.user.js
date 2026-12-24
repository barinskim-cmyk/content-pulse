// ==UserScript==
// @name         Content Pulse · Данные
// @version      1.2.3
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
  if (f.stage==='check') {
    if (!row.items.some(a=>a.candidate || a.otherShoots?.length)) return false;
  } else if (f.stage && !(row.counts[f.stage] || row.preview?.[f.stage] || row.status === f.stage ||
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
      function view(keys) {
        const stage = keys.find(k => seen.has(k));
        if (!stage) return null;
        const assigned = keys.map(k => seen.get(k)?.letters).find(set => set?.size);
        return { code, stage, card, letter: assigned ? [...assigned].sort(compare).join(', ') : '',
          source: [...seen.get(stage).sources].join(' · '),
          unconfirmed: seen.has('marked') && !(keys.includes('site') && seen.has('site')) };
      }
      const item = view(order);
      // Только в памяти. При ручной перепривязке можно показать прежний этап, не меняя исходные факты.
      if (item?.stage === 'site') Object.defineProperty(item, 'beforeSite', {value:view(order.filter(k=>k!=='site'))});
      return item;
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

// Нельзя автоматически объединять две партии одной даты, даже если коды совпадают.
function markMatches(rows) {
  // Другое название или дата могут означать пересъём. Совпадение показываем для
  // сверки, без изменения статуса. В сохранённой сводке индекс строится заново.
  const deliveries=new Map();
  for (const r of rows.values()) {
    if (r.issues.size || r.status==='pending') continue;
    for (const a of r.items) {
      if (a.card || a.stage!=='site') continue;
      const code=norm(a.code);
      if (!deliveries.has(code)) deliveries.set(code,new Set());
      deliveries.get(code).add(r.name);
    }
  }
  for (const r of rows.values()) {
    delete r.similar;
    for (const a of r.items) {
      delete a.otherShoots;
      if (a.card || ['site','reject','rework'].includes(a.stage)) continue;
      const alternatives=deliveries.get(norm(a.code));
      if (alternatives?.size) a.otherShoots=[...alternatives].filter(name=>name!==r.name).sort(compare);
    }
  }
  const groups=new Map();
  for (const r of rows.values()) {
    if (!r.day || r.items.length<2 || r.issues.size || r.items.some(a=>a.card)) continue;
    if (!groups.has(r.day)) groups.set(r.day,[]);
    groups.get(r.day).push(r);
  }
  for (const group of groups.values()) {
    for (const a of group) {
      const missing=new Set(a.items.filter(x=>!['site','reject'].includes(x.stage)).map(x=>norm(x.code)));
      if (missing.size<2) continue;
      for (const b of group) {
        if (a===b || b.items.length!==b.counts.site || !b.items.every(x=>missing.has(norm(x.code)))) continue;
        if (typeof shootKindConflict==='function' && shootKindConflict(a.name,b.name)) continue;
        (a.similar??=new Set()).add(b.name);
        (b.similar??=new Set()).add(a.name);
      }
    }
  }
}

// У одного артикула могут быть независимые предметная и модельная выдачи.
// Марка, буква ретушёра, номер лука и количество кадров тип не определяют.
function shootKindInfo(...values) {
  let model=false, product=false;
  const visited=new Set();
  function add(value,canonical=true) {
    if (model && product || !value) return;
    if (typeof value==='string') {
      if (canonical && value==='product') { product=true; return; }
      if (canonical && value==='model') { model=true; return; }
      // Не принимаем за признак типа бренд, например Philippe Model.
      const words=value.normalize('NFC').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u);
      for (let i=0;i<words.length;i++) {
        const w=words[i];
        if (w==='модель' || w==='модельная' || w==='моделька' ||
            (w==='модели' && words[i-1]==='на')) model=true;
        if (w==='предметка' || w==='предметная') product=true;
      }
    } else if (typeof value==='object' && !visited.has(value)) {
      visited.add(value);
      if (Array.isArray(value)) {
        for (const item of value) add(item,canonical);
      } else if (value.kind==='model' || value.kind==='product') {
        // Явная подпапка артикула отделена при чтении выдачи в чужой съёмке.
        add(value.kind);
      } else {
        for (const key of ['shoot','path','name']) if (typeof value[key]==='string') add(value[key],false);
      }
    }
  }
  for (const value of values) add(value);
  const kinds=[];
  if (model) kinds.push('model');
  if (product) kinds.push('product');
  return {kind:kinds.length===1?kinds[0]:'',mixed:kinds.length>1,kinds};
}

function shootKind(...values) { return shootKindInfo(...values).kind; }
function shootKindConflict(a,b) {
  const left=shootKind(a),right=shootKind(b);
  return !!left && !!right && left!==right;
}
function shootKindLabel(...values) {
  const {kind,mixed}=shootKindInfo(...values);
  return mixed?'Смешанные типы съёмки':kind==='model'?'Модель':kind==='product'?'Предметка':'Тип не указан';
}

function shootKindPair(c) {
  function side(shoot,refs,frames) {
    const sources=Array.isArray(refs)?refs:[];
    const typed=sources.filter(r=>(r?.kind==='model' || r?.kind==='product') &&
      typeof r.path==='string' && r.path).sort((a,b)=>b.path.length-a.path.length);
    if (!typed.length) return shootKindInfo(shoot,sources,frames);
    const evidence=sources.slice();
    if (typed.length!==sources.length) evidence.push(shoot);
    for (const f of Array.isArray(frames)?frames:[]) {
      const path=typeof f==='string'?f:f?.path;
      const ref=typeof path==='string' && typed.find(r=>path===r.path || path.startsWith(r.path+'/'));
      // Ссылка уже задаёт тип. Внутри неё учитываем только новые признаки
      // в подпапках и на самих кадрах, без повторного чтения имени родителя.
      evidence.push(ref?{path:path.slice(ref.path.length)}:f);
    }
    return shootKindInfo(evidence);
  }
  const left=side(c?.shoot,c?.left,c?.data?.left);
  const right=side(c?.other,c?.right,c?.data?.right);
  const mixed=left.mixed || right.mixed;
  const conflict=!!left.kind && !!right.kind && left.kind!==right.kind;
  return {left,right,conflict,mixed,reason:mixed?'Смешанные типы съёмки':conflict?'Другой тип съёмки':''};
}

// Узкая граница с Content Pulse. Не вызываем загрузку витрины, сверку или запись сводок.
const cardViews = new WeakMap();
function catalogAPI(fresh) {
  const cp = window.CP, disk = window.CPDisk;
  if (!disk?.hasToken() || !cp || !window.cpCatalog?.() || !cp.catalogList) return null;
  const catalog = cp.archive;
  const user = cp.user;
  // Повторная сверка считывает списки снова. Только неизменённый файл
  // карточек можно использовать повторно по его собственной контрольной сумме.
  let saved;
  if (user && typeof user==='object' && (user.uid || user.login)) {
    if (!cardViews.has(user)) cardViews.set(user,new Map());
    saved=cardViews.get(user);
  }
  const current = () => disk.hasToken() && cp.user === user && cp.archive === catalog && window.cpCatalog() === catalog;
  const roots = cp.catalogList.filter(d => d.path.startsWith(catalog.replace(/\/+$/, '') + '/'))
    .map(d => ({ path: d.path, role: window.cpCatRoleOf(d.name), resourceId:d.resource_id }))
    .filter(x => ['archive', 'source', 'approval', 'retouch', 'review', 'site'].includes(x.role));
  const letters = window.cpRetoucherTags();
  // Видимый отчёт использует общую очередь и её ограничение при 429. Не держим
  // его за всем фоновым архивом (3). У открытой ретуши остаётся приоритет 0.
  let closed = false;
  const request = fn => disk.bg(1, () => {
    if (closed || !current()) throw stopped;
    return fn();
  });
  const uid=user?.uid, login=user?.login;
  const properties=['name','type','path','sha256','md5','resource_id','size','created','modified','revision'];
  const fields=['path','_embedded.total','_embedded.offset',...properties.map(k=>'_embedded.items.'+k)].join(',');
  // Отдельная очередь истории без вложенных постановок. На личном Диске
  // читаем ровно те поля, которые попадут в сверку, и проверяем каждую страницу.
  // Пока сводка непрерывно занимает очередь, одна папка истории может
  // читаться наравне с ней. Для остальных сохраняем фоновую очередь.
  let historyPriority=false;
  const historyList = async path => {
    const stats=disk.bgStat?.();
    const advance=!historyPriority && stats && !stats.slow && (stats.run>=3 || stats.queued>0);
    if (advance) historyPriority=true;
    try { return await disk.bg(advance?1:3,()=>historyPage(path)); }
    finally { if (advance) historyPriority=false; }
  };
  const historyPage = async path => {
    const limit=500;
    const check=()=>{
      if (closed || !current() || window.CP!==cp || window.CPDisk!==disk ||
          user?.uid!==uid || user?.login!==login) throw stopped;
    };
    const invalid=()=>{ throw Error('Не удалось подтвердить полный состав папки'); };
    const incomplete=x=>!x || x.partial || x.truncated || x.hasMore || x.complete===false ||
      x.next || x.nextPageToken || x.error || (x.offset!==undefined && x.offset!==0);
    check();
    if (catalog.startsWith('disk:/') && typeof disk.rawGet==='function') {
      const clean=p=>p.normalize('NFC').replace(/\/$/,'');
      const base=clean(catalog), parent=clean(path);
      const valid=s=>s && s!=='.' && s!=='..' && !/[\/\x00-\x1f]/.test(s);
      if ((parent!==base && !parent.startsWith(base+'/')) ||
          (parent!=='disk:' && !parent.slice(6).split('/').every(valid))) invalid();
      const absolute=p=>{
        if (typeof p!=='string' || !p) invalid();
        return p.startsWith('disk:/')?p:p.startsWith('/')?'disk:'+p:'disk:/'+p;
      };
      async function page(offset) {
        for (let attempt=0;attempt<3;attempt++) {
          check();
          let timer,response;
          try {
            response=await Promise.race([
              disk.rawGet('/resources',{path,limit,offset,sort:'name',fields}),
              new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Нет ответа Диска')),30000);})
            ]);
          } catch {check();invalid();}
          finally {clearTimeout(timer);}
          check();
          const status=response?.status;
          if (status===200) {
            if (typeof response.text!=='string' || response.text.length>8000000) invalid();
            let body;
            try {body=JSON.parse(response.text);} catch {invalid();}
            if (!body || body.error || body.partial || clean(absolute(body.path))!==parent) invalid();
            return body._embedded;
          }
          if (attempt===2 || !Number.isInteger(status) || !(status===429 || (status>=500 && status<600))) invalid();
          await new Promise(resolve=>setTimeout(resolve,(status===429?1500:700)*2**attempt));
        }
      }
      const items=[],seen=new Set();
      let total;
      do {
        const part=await page(items.length);
        check();
        if (!part || part.error || part.partial || part.truncated || part.complete===false ||
            !Number.isSafeInteger(part.total) || part.total<0 || part.offset!==items.length ||
            (total!==undefined && total!==part.total) || !Array.isArray(part.items) ||
            part.items.length!==Math.min(limit,part.total-items.length)) invalid();
        total=part.total;
        for (const x of part.items) {
          if (!x || (x.type!=='file' && x.type!=='dir') || typeof x.name!=='string' || !valid(x.name)) invalid();
          const name=x.name.normalize('NFC');
          const full=x.path===x.name ? path.replace(/\/$/,'')+'/'+x.name : absolute(x.path);
          if (full.normalize('NFC')!==parent+'/'+name || seen.has(name)) invalid();
          seen.add(name);
          const item={path:full};
          for (const k of properties) if (k!=='path' && x[k]!==undefined) item[k]=x[k];
          items.push(item);
        }
      } while (items.length<total);
      return {items,total};
    }
    // Пути vd: преобразует сам CPDisk. Для общих дисков и старых версий
    // витрины проверяем количество по listHead, у listDir этого поля нет.
    if (typeof disk.listHead!=='function') invalid();
    const head=await disk.listHead(path,limit);
    check();
    if (incomplete(head) || !Array.isArray(head.items) || incomplete(head.items) ||
        !Number.isSafeInteger(head.total) || head.total<0 ||
        head.items.length!==Math.min(limit,head.total)) invalid();
    const {total}=head;
    if (total<=limit) return {items:head.items,total};
    const items=await disk.listDir(path,null);
    check();
    if (!Array.isArray(items) || incomplete(items) || items.length!==total ||
        (items.total!==undefined && items.total!==total)) invalid();
    // Оба вызова сортируют по имени. Обнаруживаем также перестановку или
    // замену на первой странице при прежнем общем количестве элементов.
    const keys=['type','resource_id','revision','size','created','modified','md5','sha256'];
    for (let i=0;i<limit;i++) {
      const a=head.items[i], b=items[i];
      if (!a || !b || a.path?.normalize('NFC')!==b.path?.normalize('NFC') ||
          a.name?.normalize('NFC')!==b.name?.normalize('NFC') || keys.some(k=>a[k]!==b[k])) invalid();
    }
    return {items,total};
  };
  return {
    catalog, roots, current, letters, parallel: 5,
    close() { closed = true; },
    slow: () => !!disk.bgStat?.().slow,
    snapshot({role, path}) {
      const dirs = role === 'source' ? cp.shoots : cp.archRoot === path ? cp.archShoots : [];
      return (dirs || []).filter(d => d.path?.slice(0, d.path.lastIndexOf('/')) === path);
    },
    list(path,options) {
      return options?.history===true ? historyList(path) : request(() => disk.listDir(path, null));
    },
    state(path, checksum) {
      const known=saved?.get(path);
      if (!fresh && checksum && known?.checksum===checksum) return Promise.resolve(known.data);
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
          if (checksum && saved && current() && !closed && Array.isArray(data.cards) &&
              data.cards.every(a=>a && (!a.slots || Array.isArray(a.slots)))) {
            // Не удерживаем фотографии и ссылки на файлы.
            const c=data.meta?.cp || {};
            const entries=(x,project)=>Object.fromEntries(Object.entries(x||{}).filter(([,v])=>v).map(([k,v])=>[k,project(v)]));
            const status=({by,s,ts,card})=>({by,s,ts,card});
            const view={cards:(data.cards||[]).map(({id,cpArticle,title,cpFolderMissing,mode,pids,slots,tags})=>
              ({id,cpArticle,title,cpFolderMissing,mode,pids,slots:slots?.map(s=>s && {pid:s.pid}),tags})),
              meta:{cp:{status:entries(c.status,status),
                events:(Array.isArray(c.events)?c.events:[]).filter(Boolean).map(({actor,action,ts,card})=>({actor,action,ts,card})),
                cardStatus:entries(c.cardStatus,status),
                rv:entries(c.rv,vs=>Array.isArray(vs)?vs.filter(Boolean).map(({byArt,by,batch,ts,rts,rby,status,letter})=>
                  ({byArt:!!byArt,by,batch,ts,rts,rby,status,letter})):[]),
                rtdl:entries(c.rtdl,({by,n,ts})=>({by,n,ts})),
                delivered:entries(c.delivered,({letter})=>({letter}))}}};
            if (saved.size>=120) saved.delete(saved.keys().next().value);
            saved.set(path,{checksum,data:view});
          }
          return data;
        } finally { clearTimeout(timer); }
      });
    },
    parse(name, folder) {
      // K2_012347 — вторая партия. K2_16 — лук, а не артикул.
      const match = /^([a-zа-яё]{1,3})(\d{0,2})_(.+)$/i.exec(folder);
      const letter = match ? window.cpLetterOf(match[1], letters) || match[1] : '';
      const code = window.cpArtCode(window.cpShootType(name), match ? match[3] : folder);
      return {code, letter};
    }
    // Индекс витрины может ещё строиться или пропустить вложенные изменения.
    // Для итогов читаем фактические списки. Прошлый отчёт показываем отдельно.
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
  const history = [], loose = new Map(), pendingReads = [];
  // Указатели для вкладки сверки остаются в оперативной памяти и не требуют запросов.
  const siteRefs=[], retouchRefs=[], retouchHistory=[];
  const keepSite=(code,shoot,path,file,extra)=>{
    if (code && path) siteRefs.push({code,shoot,path,...extra,...(file?{file:true,sha256:file.sha256,md5:file.md5}:{})});
  };
  const width = Math.min(5, api.parallel || 3);
  let activeReads = 0;
  function pump() {
    while (pendingReads.length && activeReads < (api.slow?.() ? 2 : width)) {
      const task = pendingReads.shift();
      activeReads++;
      Promise.resolve().then(()=>{ check(); return task.fn(); }).then(task.ok,task.fail)
        .finally(()=>{ activeReads--; pump(); });
    }
  }
  function request(fn) { return new Promise((ok,fail)=>{ pendingReads.push({fn,ok,fail}); pump(); }); }
  let readingHistory = false;
  function tick(key) { progress[key]++; progress.last = Date.now(); }
  let canceled = false, phase = 'Ищу съёмки';
  function check() { if (canceled || !api.current()) throw stopped; }
  async function list(path) {
    check();
    if (!cache.has(path)) {
      // Храним только имена и пути. Ссылки на фото и сами файлы для таблицы не нужны.
      const read = request(()=>api.list(path)).then(entries => {
        check();
        tick('folders');
        return entries.map(({ name, type, path, size, mime_type, custom_properties, sha256, md5 }) =>
          ({name, type, path, size, mime_type, sha256, md5, checksum:sha256||md5, summary:savedCounts(custom_properties?.cp_sum), downloaded:custom_properties?.cp_dl}));
      });
      cache.set(path, read);
    }
    const items = await cache.get(path);
    check();
    return items;
  }
  function add(role, path, summary, downloaded) {
    const name = shootName(leaf(path)), id = norm(name);
    if (!name || skip(name)) return;
    if (!rows.has(id)) rows.set(id, makeRow(name));
    const row = rows.get(id);
    if (!row.roots.some(r => r.path === path && r.role === role)) {
      row.roots.push({ role, path, downloaded });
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
  // Сдачи без имени съёмки видны отдельно. Даже единственное совпадение
  // по коду не доказывает, что сдан именно этот пересъём.
  const unplaced = new Set();
  function orphan(item, path) {
    if (!item.code) return;
    const k=norm(item.code);
    if (!loose.has(k)) loose.set(k,new Set());
    loose.get(k).add(path);
  }
  function fileCode(name,file) {
    if (/^(IMG|DSC|DSCF|DSCN|ПустоеИмя)[_ -]/i.test(file)) return {};
    return api.parse(name,file);
  }
  async function discover(roots) {
    let level = roots.slice();
    for (let depth=0; level.length; depth++) {
      const next = [];
      await pool(level, width-1, async ({role,path,probe,downloaded,unit}) => {
        const entries=await safeIndex(role,path);
        const children=folders(entries);
        if (role==='retouch' && !depth)
          for(const d of entries) if(d.type==='dir' && readyName(d.name)) retouchHistory.push(d.path);
        if (!readingHistory && role==='site' && !depth)
          for (const dir of entries) if (dir.type==='dir' && readyName(dir.name))
            history.push({role:'site',path:dir.path,downloaded:dir.downloaded});
        if (probe && role!=='site' && !children.some(x => rows.has(norm(shootName(x.name))) || shootDay(shootName(x.name)))) {
          add(role,path,null,downloaded);
          return;
        }
        if (role==='site') {
          const files=entries.filter(media);
          if (files.length) {
            unplaced.add(path);
            if (unit) { orphan(unit,path); keepSite(unit.code,'',path); }
            else for (const file of files) {
              const item=fileCode('',file.name);
              orphan(item,path);
              keepSite(item.code,'',file.path,file);
            }
          }
          // Папка с файлами артикула без съёмки уже проверена.
          if (unit && files.length) return;
        }
        for (const dir of children) {
          const name=shootName(dir.name), dl=dir.downloaded || downloaded;
          if (!unit && (rows.has(norm(name)) || (shootDay(name) && !group(name)))) {
            add(role,dir.path,null,dl); continue;
          }
          if (depth>=10) {warnings.add(rootText[role]); continue;}
          const checkName=role==='retouch'||role==='approval';
          const item=unit || api.parse('',dir.name);
          if (role==='site' || checkName || !item.code) next.push({
            role, path:dir.path, downloaded:dl, unit:item.code?item:null,
            probe:checkName || !group(dir.name)
          });
        }
        cache.delete(path);
      });
      // Свежие дропы в начале очереди.
      level=next.sort((a,b)=>compare(b.path,a.path));
    }
  }
  async function details(row) {
    // Индекс сдачи может найти ещё один дроп, пока уже читается отбор.
    // Дочитываем только новые пути и завершаем строку после окончания поиска.
    if (!work.has(row)) work.set(row,{ facts:collectArticles(), cursor:0, ambiguous:[] });
    const job = work.get(row), facts = job.facts;
    const expected = typeof shootKindInfo==='function' && shootKindInfo({name:row.name}).kind;
    function recordSite({item,path,p,role,origin,downloaded,file,conflict}) {
      if (conflict) {
        // Код совпал, но подпапка или кадр относится к другой выдаче.
        // Оставляем его для сверки без зачёта в статусе и сроках съёмки.
        orphan(item,path);
        keepSite(item.code,'',file?.path || path,file,{kind:conflict.kind,originalShoot:row.name});
        return;
      }
      if (role==='site') keepSite(item.code,row.name,file?.path || path,file);
      facts.note(item.code,'site',origin,item.letter);
      datedDrop(row.times,'site',p,item.code,role==='ready');
      if (role==='site') stamp(row.times,'download',downloaded,item.code);
    }
    let rootPath;
    async function read(path, role, depth, unit, origin, downloaded) {
      if (depth > 12) { row.issues.add(rootText[role]); return; }
      let entries;
      try { entries = await list(path); }
      catch (e) { if (e === stopped) throw e; row.issues.add(rootText[role]); return; }
      cache.delete(path);
      const base = role === 'archive' || role === 'source';
      const stage = role === 'archive' ? 'source' : role === 'ready' ? 'site' : role;
      const cardFile=(base || role==='retouch') && !depth && entries.find(x=>x.name==='_contentpulse.json' && x.type==='file');
      if (cardFile) {
        try {
          const data = await request(()=>api.state(path,cardFile.checksum));
          check();
          tick('cards');
          if (job.readLog) row.times.scoped=true;
          job.readLog=true;
          readTimes(row.times, data);
          if (base) facts.cards(data, api.letters);
        } catch (e) {
          if (e === stopped) throw e;
          row.issues.add('Карточки');
        }
      }
      if (stage === 'site') {
        const files=entries.filter(media);
        const source={path,p:role==='ready'?path:rootPath,role,origin,downloaded};
        // Учитываем признаки только внутри этой съёмки. Имя каталога и папки
        // над ней не меняют тип конкретного артикула.
        const local=role==='site' && expected && files.length && shootKindInfo({path:path.slice(rootPath.length+1)});
        // Ссылка на папку при сверке раскрывается рекурсивно. Если рядом с
        // фото есть подпапки, разбираем их отдельно, не подмешивая к кадрам.
        const nested=unit && local && entries.some(d=>d.type==='dir' && !skip(d.name) && !/^лишние кадры$/i.test(d.name));
        const opposite=info=>info && (info.mixed || (info.kind && info.kind!==expected));
        const disputed=new Set();
        const frames=[];
        for (const file of files) {
          const item=unit || fileCode(row.name,file.name);
          if (!item.code) continue;
          const info=local && shootKindInfo(local.kinds,{name:file.name});
          if (opposite(info)) disputed.add(norm(item.code));
          frames.push({item,file,info});
        }
        // Если все кадры согласуются с именем папки, оставляем одну ссылку
        // на весь артикул. При разных типах нужны ссылки на отдельные файлы.
        if (unit && files.length && !nested && (!disputed.size || frames.every(({info})=>
            info.kind===local.kind && info.mixed===local.mixed))) {
          recordSite({...source,item:unit,conflict:opposite(local) && local});
          return;
        }
        for (const {item,file,info} of frames) {
          // Нейтральный кадр рядом с явной выдачей другого типа сам по себе
          // не подтверждает сдачу. У других артикулов своя проверка.
          const conflict=disputed.has(norm(item.code)) && info.kind!==expected && info;
          const record={...source,item,file,conflict};
          if (!unit && /^(\d)\1{3,6}(?!\d)/.test(file.name)) {
            // Цифры в имени кадра наподобие 1111111.jpg сами по себе не доказывают код.
            job.ambiguous.push(record);
          } else recordSite(record);
        }
      }
      const sub=[];
      for (const dir of entries) {
        if (dir.type !== 'dir') continue;
        if (role === 'archive' && !depth && /^(готово|брак)$/i.test(dir.name)) {
          const kind = /^готово$/i.test(dir.name) ? 'ready' : 'reject';
          sub.push(()=>read(dir.path, kind, 1, null, rootText[kind]));
          continue;
        }
        if (skip(dir.name) || /^лишние кадры$/i.test(dir.name)) continue;
        const item = unit || api.parse(row.name, dir.name.replace(/^(?:!|\d{1,2})_(?=\D)/, ''));
        if (!item.code) { sub.push(()=>read(dir.path, role, depth + 1, null, origin, dir.downloaded || downloaded)); continue; }
        if (base && /(?:^|[_ -])не[ _-]+сняли\s*$/i.test(dir.name)) {
          // Если появилась картинка или другая карточка, учитываем её как обычно.
          const checkFiles=async(p,d)=>{
            if (d>12) {row.issues.add(rootText[role]);return false;}
            const content=await list(p);
            if (content.some(media)) return true;
            for (const x of folders(content)) if (await checkFiles(x.path,d+1)) return true;
            return false;
          };
          sub.push(async()=>{
            try {
              if(await checkFiles(dir.path,depth+1)) facts.note(item.code,stage,origin,item.letter);
              else (row.omitted??=new Set()).add(item.code);
            } catch (e) { if(e===stopped) throw e; row.issues.add(rootText[role]); }
          });
          continue;
        }
        if (stage === 'site') {
          sub.push(()=>read(dir.path, role, depth + 1, item, origin, dir.downloaded || downloaded));
        } else {
          const key = base && /_брак$/i.test(dir.name) ? 'reject' :
            role === 'review' && /_доработка$/i.test(dir.name) ? 'rework' : stage;
          if (role === 'review') datedDrop(row.times,'review',rootPath,item.code);
          if(role==='retouch') retouchRefs.push({code:item.code,shoot:row.name,path:dir.path});
          facts.note(item.code, key, origin, item.letter);
        }
      }
      if (sub.length) await pool(sub, depth < 2 ? 2 : 1, fn=>fn());
    }
    while (job.cursor < row.roots.length) {
      const { role, path, downloaded } = row.roots[job.cursor++];
      rootPath = path;
      const origin = role === 'site' && history.some(d=>path.startsWith(d.path+'/')) ? 'Сайт · Готово' : rootText[role];
      try { await read(path, role, 0, null, origin,downloaded); }
      catch (e) { if (e === stopped) throw e; row.issues.add(rootText[role]); }
    }
    check();
    if (!phase) {
      if(job.ambiguous.length) {
        const known=new Set(facts.list().filter(a=>!a.card).map(a=>norm(a.code)));
        job.ambiguous=job.ambiguous.filter(record=>{
          if (!known.has(norm(record.item.code))) return true;
          recordSite(record);
          return false;
        });
      }
      for(const source of warnings) row.issues.add(source);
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
        // используем доступные места очереди на большом архиве.
        await Promise.all(Array.from({length:Math.max(1,width-inFlight.size)},()=>readRows()));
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
        await Promise.all(Array.from({length:width},()=>readRows()));
      }
      for (const row of rows.values()) {
        if(warnings.size) {
          for(const source of warnings) row.issues.add(source);
          finish(row,row.items);
        }
        for (const item of row.items) {
          if (item.stage==='site'||item.stage==='reject'||item.card) continue;
          const possible=loose.get(norm(item.code));
          if (possible?.size) {
            item.candidate=possible.size;
            item.alternatives=[...possible].sort(compare);
          }
        }
      }
      for (const r of rows.values()) {
        if (r.omitted) for (const a of r.items) r.omitted.delete(a.code);
      }
      markMatches(rows);
      changed();
    } catch (e) {
      cancel();
      throw e;
    } finally {
      cache.clear();
      for (const row of rows.values()) work.delete(row);
    }
  }
  function cancel() { canceled = true; cache.clear(); api.close?.(); }
  return { api, rows, warnings, progress, inFlight, unplaced, loose, siteRefs, retouchRefs, retouchHistory, run, get phase() { return phase; },
    get hasHistory() { return history.length > 0; }, cancel };
}

// Локальная копия последнего отчёта. Вызов после getAPI, save только после успешного run.
// Совпадение имени на экране недостаточно: нужен пользователь, которого вернул Диск.
let snapshotSequence = 0;
function snapshotCache(api) {
  const ttl = 24 * 60 * 60 * 1000, limit = 2 * 1024 * 1024;
  const started = Date.now(), txs = new Set();
  // Две проверки могут стартовать за одну миллисекунду. Порядок задаётся при старте.
  const clock = globalThis.performance;
  const precise = clock?.timeOrigin + clock?.now?.();
  const order = snapshotSequence = Math.max(snapshotSequence+1,
    Math.floor(1024*(Number.isFinite(precise) ? precise : started)));
  let closed = false, user, scope, key, storage;
  function identity() {
    const cp = window.CP;
    if (closed || !user || cp?.user !== user || !api.current() || !window.CPDisk?.hasToken() ||
        !api.catalog || cp.archive !== api.catalog || !api.roots?.length) return '';
    const id = typeof user.uid === 'string' ? user.uid.trim() :
      Number.isSafeInteger(user.uid) && user.uid > 0 ? String(user.uid) : '';
    const login = typeof user.login === 'string' ? user.login.trim() : '';
    if (!id && !login) return '';
    const settings = cp.settings || {};
    const roots = api.roots.map(r=>[r.role,r.path]).sort();
    const rules = (cp.rules || []).map(r=>[r.name,r.match,r.roles,r.codeRe?.source,r.codeRe?.flags]);
    // В ключе учитываем только поля, описывающие набор этапов и правила разбора.
    return JSON.stringify([3,id,login,api.catalog,roots,Object.entries(settings.stageRoles || {}).sort(),
      settings.archive,settings.approve,settings.retouch,settings.retouched,settings.site,
      settings.siteMore,rules,api.letters,window.cpRetoucherTags?.()]);
  }
  try {
    user = window.CP?.user;
    scope = identity();
    if (!scope || !(storage = window.indexedDB) || !window.crypto?.subtle) return null;
    // В базе нет логина, каталога, адресов папок и данных авторизации.
    key = window.crypto.subtle.digest('SHA-256',new TextEncoder().encode(scope))
      .then(buf=>Array.from(new Uint8Array(buf),n=>n.toString(16).padStart(2,'0')).join(''),()=>null);
  } catch { return null; }
  function current() {
    try { return !closed && identity() === scope; } catch { return false; }
  }
  function cancel() {
    closed = true;
    for (const t of txs) { try { t.abort(); } catch {} }
  }
  function check(condition) { if (!condition) throw Error('Неполный снимок'); }
  function label(value, max=512) {
    check(typeof value==='string' && value.length<=max && !/(?:disk:\/|https?:\/\/|access_token=|OAuth\s|Bearer\s)/i.test(value));
    return value;
  }
  function issuesOf(list) {
    check(Array.isArray(list) && list.every(k=>Object.values(rootText).includes(k) || k==='Карточки'));
    return list;
  }
  function timestamp(value) {
    check(Number.isSafeInteger(value) && Number.isFinite(+new Date(value)));
    return value;
  }
  function timesOf(source,reading=false) {
    const times = {};
    for (const [k,v] of Object.entries(source)) {
      if (!/^(approval|retouch|taken|takenRepeat|review|rework|site|download|archive)(Last)?(Day)?$/.test(k)) continue;
      if (k.endsWith('Day')) check(typeof v==='string' && v===shootDay(v) && !!v);
      else timestamp(v);
      times[k]=v;
    }
    if (source.scoped!==undefined) {
      check(typeof source.scoped==='boolean');
      times.scoped=source.scoped;
    }
    if (source.pairs) {
      times.pairs={};
      for (const key of ['wait','work','acceptance']) {
        const pair=source.pairs[key];
        if (!pair) continue;
        const from=timestamp(pair.from),to=timestamp(pair.to);
        check(from<=to);
        times.pairs[key]={from,to};
      }
    }
    for (const key of ['siteDated','reviewDated']) {
      if (!source[key]) continue;
      if (reading) check(Array.isArray(source[key]));
      const codes=Array.from(source[key],code=>label(code));
      times[key]=reading ? new Set(codes) : codes;
    }
    if (source.articles) {
      if (reading) check(Array.isArray(source.articles));
      const entries=Array.from(source.articles,([code,events])=>{
        const marks={};
        for (const field of ['site','siteLast','download','downloadLast']) {
          if (events[field]!==undefined) marks[field]=timestamp(events[field]);
        }
        return [label(code),marks];
      });
      times.articles=reading ? new Map(entries) : entries;
    }
    return times;
  }
  function itemOf(a) {
    check(stageKeys.includes(a.stage) && typeof a.card==='boolean' && typeof a.unconfirmed==='boolean');
    const item={code:label(a.code),stage:a.stage,card:a.card,letter:label(a.letter,128),
      source:label(a.source),unconfirmed:a.unconfirmed};
    if (a.candidate!==undefined) {
      check(Number.isInteger(a.candidate) && a.candidate>=0 && a.candidate<=10000);
      item.candidate=a.candidate;
    }
    return item;
  }
  // Сводка и сроки всегда восстанавливаются моделью, в прошлую съёмку перехода нет.
  function restore(record,id) {
    if (!record || record.id!==id || !Number.isSafeInteger(record.updated) ||
        !Number.isSafeInteger(record.started) || !Number.isSafeInteger(record.order) || record.started>record.updated ||
        Date.now()<record.updated || Date.now()-record.updated>=ttl ||
        typeof record.data!=='string' || record.data.length>limit) return null;
    const saved=JSON.parse(record.data), rows=new Map();
    const warnings=new Set(issuesOf(saved.warnings));
    let good=0;
    for (const s of saved.rows) {
      const row=makeRow(label(s.name));
      check(row.name && !rows.has(row.id) && s.roles.length);
      row.roots=s.roles.map(role=>{
        check(api.roots.some(r=>r.role===role));
        return {role};
      });
      row.times=timesOf(s.times,true);
      row.issues=new Set(issuesOf(s.issues));
      if(s.omitted) row.omitted=new Set(s.omitted.map(x=>label(x)));
      finish(row,s.items.map(itemOf));
      check(row.status===s.status && stageKeys.every(k=>s.counts[k]===row.counts[k]));
      if (!row.issues.size) good++;
      rows.set(row.id,row);
    }
    markMatches(rows);
    const partial=!!warnings.size || good!==rows.size;
    check(good && partial===record.partial);
    return {updated:record.updated,rows,warnings,partial};
  }
  function ready(reader) {
    return reader.api===api && !reader.running && !reader.dirty && reader.phase==='' &&
      reader.inFlight.size===0 && !!reader.rows.size;
  }
  function pack(reader,id) {
    check(ready(reader));
    const rows=[];
    let partial=reader.warnings.size>0;
    for (const [k,r] of reader.rows) {
      check(k===norm(r.name) && !r.preview && r.status!=='pending' && r.roots.length);
      for (const x of r.roots) {
        check(api.roots.some(y=>y.role===x.role && x.path.startsWith(y.path+'/')));
      }
      if (r.issues.size) partial=true;
      rows.push({name:r.name,omitted:Array.from(r.omitted||[],x=>label(x)),roles:[...new Set(r.roots.map(x=>x.role))],times:timesOf(r.times),
        issues:[...r.issues],status:r.status,counts:Object.fromEntries(stageKeys.map(k=>[k,r.counts[k]])),
        items:r.items.map(itemOf)});
    }
    const data=JSON.stringify({rows,warnings:[...reader.warnings]});
    const record={id,started,order,updated:Date.now(),data,partial};
    check(restore(record,id));
    return record;
  }
  // Проверка версии и запись атомарны и в разных вкладках. Таймаут не блокирует живую сверку.
  function access(id,next,reader) {
    return new Promise(resolve=>{
      let db,tx,done=false,result=null;
      const finishAccess=value=>{
        done=true;
        clearTimeout(timeout);
        txs.delete(tx);
        db?.close();
        resolve(current() ? value : null);
      };
      const fail=()=>{
        try { tx?.abort(); } catch {}
        finishAccess(null);
      };
      const open=storage.open('content-pulse-data-snapshots',1);
      const timeout=setTimeout(fail,2500);
      open.onupgradeneeded=()=>{
        open.result.createObjectStore('reports',{keyPath:'id'}).createIndex('byTime','updated');
      };
      open.onblocked=open.onerror=fail;
      open.onsuccess=()=>{
        db=open.result;
        if (done || !current()) return finishAccess(null);
        try {
          tx=db.transaction('reports',next?'readwrite':'readonly');
          txs.add(tx);
          tx.oncomplete=()=>finishAccess(result);
          tx.onabort=()=>finishAccess(null);
          const store=tx.objectStore('reports'), req=store.get(id);
          req.onsuccess=()=>{
            if (!current() || (next && !ready(reader))) return fail();
            let prev;
            try { prev=restore(req.result,id); } catch { prev=null; }
            if (!next) { result=prev; return; }
            if (prev && (req.result.started>started ||
                (req.result.started===started && req.result.order>=order) ||
                (!prev.partial && next.partial))) return;
            store.put(next);
            result=true;
            // Сохраняем максимум четыре последних каталога. Устаревшие убираем при записи.
            let count=0;
            const cursor=store.index('byTime').openKeyCursor(null,'prev');
            cursor.onsuccess=()=>{
              const c=cursor.result;
              if (!c) return;
              if (Date.now()-c.key>=ttl || ++count>4) store.delete(c.primaryKey);
              c.continue();
            };
          };
        } catch { fail(); }
      };
    });
  }
  async function read() {
    try {
      const id=await key;
      return id && current() ? await access(id,null) : null;
    } catch { return null; }
  }
  async function save(reader) {
    try {
      const id=await key;
      return !!(id && current() && await access(id,pack(reader,id),reader));
    } catch { return false; }
  }
  return {current,read,save,cancel};
}

// Журнал действий и даты папок партий — разные источники. В 05 могут лежать
// партии из 04, принятые позднее. modified, время сверки и delivered.ts не используем.
const dayMS = 86400000;
const moscow = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
});
function inMoscow(ms) {
  const part = Object.fromEntries(moscow.formatToParts(ms).map(x=>[x.type,x.value]));
  return {day:part.year+'-'+part.month+'-'+part.day, clock:part.hour+':'+part.minute};
}
function stamp(t, key, value, code) {
  if (!key || typeof value !== 'string' ||
      !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/i.test(value) ||
      !shootDay(value.slice(0,10))) return;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return;
  t[key] = Math.min(t[key] ?? ms, ms);
  t[key+'Last'] = Math.max(t[key+'Last'] ?? ms, ms);
  if (code) {
    const index = t.articles ??= new Map(), id = norm(code);
    if (!index.has(id)) index.set(id,{});
    const a = index.get(id);
    a[key] = Math.min(a[key] ?? ms, ms);
    a[key+'Last'] = Math.max(a[key+'Last'] ?? ms, ms);
  }
  return ms;
}
function readTimes(t, data) {
  const m = data?.meta?.cp || {};
  const actions = new Map(Object.entries({
    to_approval:'approval',to_retouch:'retouch',download_retouch:'taken',
    rt_upload:'review',rt_upload_card:'review',rt_rework:'rework',rt_approve:'site',to_archive:'archive'
  }));
  const cards = new Map(), titles = new Map(), local = new Map();
  for (const c of Array.isArray(data?.cards) ? data.cards : []) {
    if (!c?.id) continue;
    cards.set(c.id,c);
    if (c.title) titles.set(c.title,titles.has(c.title) ? null : c.id);
  }
  // Две карточки или версии из разных снимков нельзя склеивать по времени.
  function note(id, key, ts) {
    const ms = stamp(t,key,ts);
    if (!id || ms == null) return;
    if (!local.has(id)) local.set(id,{});
    const mark = local.get(id);
    mark[key] = Math.min(mark[key] ?? ms, ms);
    return ms;
  }
  function pair(metric, from, to) {
    if (!Number.isFinite(from) || !Number.isFinite(to) || to<from) return;
    const pairs = t.pairs ??= {};
    if (!pairs[metric] || to < pairs[metric].to) pairs[metric] = {from,to};
  }
  for (const e of Array.isArray(m.events) ? m.events : []) {
    if (!e || e.actor === 'Диск') continue;
    const key = actions.get(e.action);
    if (!key) continue;
    // Несколько названий через запятую могут обозначать разные партии.
    if (e.card) t.scoped = true;
    note(e.card && titles.get(e.card),key,e.ts);
  }
  for (const [id,entry] of Object.entries(m.cardStatus || {})) {
    if (entry && entry.by !== 'Диск' && ['approval','retouch'].includes(entry.s)) {
      t.scoped = true;
      note(id,entry.s,entry.ts);
    }
  }
  // При отправке отдельных кадров событие может остаться только в status[pid].
  for (const entry of Object.values(m.status || {})) {
    if (entry && entry.by !== 'Диск' && ['approval','retouch'].includes(entry.s)) {
      t.scoped = true;
      note(entry.card,entry.s,entry.ts);
    }
  }
  for (const entry of Object.values(m.rtdl || {})) {
    if (entry?.by === 'Диск') continue;
    if (entry?.n === 1) stamp(t,'taken',entry.ts);
    else if (entry?.n > 1) stamp(t,'takenRepeat',entry.ts);
  }
  for (const [id,versions] of Object.entries(m.rv || {})) {
    const sku = String(cards.get(id)?.cpArticle || '').trim();
    for (const v of Array.isArray(versions) ? versions : []) {
      if (!v) continue;
      t.scoped = true;
      const uploaded = !v.byArt && v.by !== 'Диск' && v.batch !== 'Диск';
      const submitted = uploaded ? note(id,'review',v.ts) : undefined;
      if (v.rby && v.rby !== 'Диск') {
        if (v.status === 'approved') {
          const accepted = stamp(t,'site',v.rts,sku.includes(',') ? '' : sku);
          // Только решение о той же версии. Версия с Диска может быть принята в приложении.
          pair('acceptance',submitted,accepted);
        }
        if (v.status === 'rework') stamp(t,'rework',v.rts);
      }
    }
  }
  for (const c of local.values()) {
    pair('wait',c.retouch,c.taken);
    pair('work',c.retouch,c.review);
  }
}
// Папка съёмки — последний сегмент обычного пути, поэтому её дату не берём.
// cpArchDoneName сжимает «дата/буква/номер» в одну подпапку «Готово/дата_буква_номер».
function datedDrop(t, key, path, code, archived=false) {
  const parts = String(path || '').split('/');
  let candidates;
  if (archived) {
    const i = parts.findIndex(x=>/^готово$/i.test(x.trim()));
    if (i<0) return;
    candidates = [(parts[i+1] || '').replace(/^.*?_(?=\d{1,2}\.\d{1,2}\.\d{2,4}(?:_|$)|\d{4}-\d{2}-\d{2}(?:_|$))/,'')];
  } else {
    const root = key==='site' ? /^(?:05(?:_|$)|site$)/i : /^(?:04(?:_|$)|review$)/i;
    const i = parts.findIndex(x=>root.test(x));
    candidates = parts.slice(i+1,-1).reverse();
  }
  for (const raw of candidates) {
    const found = /^((?:19|20)\d\d[-._]\d{1,2}[-._]\d{1,2}|\d{1,2}[.-]\d{1,2}[.-](?:\d{4}|\d{2}))(?:_[a-zа-яё]{1,3}(?:_\d{1,3}){0,2}|_\d{1,3})?$/i.exec(raw.trim());
    if (!found) continue;
    const d = shootDay(found[1]);
    if (!d) return;
    if (!t[key+'Day'] || d < t[key+'Day']) t[key+'Day'] = d;
    if (!t[key+'LastDay'] || d > t[key+'LastDay']) t[key+'LastDay'] = d;
    if (code) (t[key+'Dated'] ??= new Set()).add(norm(code));
    return;
  }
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
  const d = (Date.parse(to)-Date.parse(from))/dayMS;
  return Number.isFinite(d) ? d : null;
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
  const t = row.times, items = row.items || [], site = items.filter(a=>a.stage==='site');
  // Старый журнал без идентификаторов допустим только для единственной позиции.
  const single = items.length===1 && !t.scoped;
  const firstPossible = row.day ? Date.parse(row.day+'T00:00:00+03:00') : -Infinity;
  const elapsed = (key,a,b) => {
    const p = t.pairs?.[key];
    if (p) return p.from>=firstPossible ? span(p,'from','to') : null;
    return single && t[a]>=firstPossible ? span(t,a,b) : null;
  };
  let handoff = null, earliest;
  for (const item of site) {
    const marks = t.articles?.get(norm(item.code));
    if (!marks || marks.site<firstPossible || marks.site!==marks.siteLast || marks.download!==marks.downloadLast) continue;
    const diff = span(marks,'site','download');
    if (diff!=null && (earliest==null || marks.download<earliest)) {
      handoff = diff;
      earliest = marks.download;
    }
  }
  const lastDay = when(t,'siteLast')?.day;
  const exact = !!site.length && (!t.siteLastDay || t.siteLastDay<=lastDay) &&
    (site.every(a=>Number.isFinite(t.articles?.get(norm(a.code))?.site)) ||
    single && Number.isFinite(t.site));
  const known = !!row.counts?.site || !!t.siteDay;
  const first = known ? days(row.day,when(t,'site')?.day) : null;
  const last = known ? days(row.day,lastDay) : null;
  return {
    wait:elapsed('wait','retouch','taken'), work:elapsed('work','retouch','review'),
    acceptance:elapsed('acceptance','review','site'), handoff,
    first, last, firstDrop:days(row.day,t.siteDay), lastDrop:days(row.day,t.siteLastDay),
    cycle:row.finished && row.counts?.site && exact ? last : null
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
  handoff:'05 → скачали'};
const timeColumns = [['day','Дата'],['name','Съёмка'],['retouchAt','В ретушь'],['reviewAt','Первая в 04'],
  ['work','03 → 04'],['siteAt','Первая в 05'],['acceptance','04 → 05'],['cycle','Съёмка → 05']];
function timingValue(r, k) {
  if (k.endsWith('At')) {
    const at = when(r.times,k.slice(0,-2));
    return at?.ms ?? (at ? Date.parse(at.day) : null);
  }
  const speed = timing(r);
  return k==='cycle' ? speed.lastDrop ?? speed.last : speed[k] ?? null;
}
function timingStats(rows,metric,esc) {
  const values = rows.filter(r=>!['error','pending'].includes(r.status)).map(timing);
  const pending = !values.length && rows.some(r=>r.status==='pending');
  const intervals = Object.entries(intervalLabels).map(([k,label])=>{
    const v = values.map(x=>x[k]).filter(Number.isFinite);
    const hint = v.length ? 'Медиана · '+v.length+' из '+rows.length : 'Нет пары отметок · 0 из '+rows.length;
    return metric(label,pending ? '…' : esc(duration(median(v))),pending ? 'Идёт сверка' : hint);
  }).join('');
  // Дни папок и дни операций в календарной медиане не смешиваем.
  const drop = values.some(s=>s.firstDrop!=null || s.lastDrop!=null);
  const pairs = values.map(s=>drop ? [s.firstDrop,s.lastDrop] : [s.first,s.last])
    .filter(p=>p.every(Number.isFinite));
  const result = pairs.length ? [0,1].map(i=>median(pairs.map(p=>p[i])).toLocaleString('ru-RU')).join(' / ')+' дн.' : '—';
  const label = drop ? 'Съёмка → партии 05' : 'Съёмка → выгрузки 05';
  // Без точного журнала не оставляем весь экран в прочерках.
  // Все четыре календарных показателя используют один и тот же набор дат.
  const haveIntervals=values.some(v=>Object.keys(intervalLabels).some(k=>Number.isFinite(v[k])));
  if (!haveIntervals && pairs.length && !pending) {
    const multiple=pairs.filter(([first,last])=>last>first);
    const elapsed=median(multiple.map(([a,b])=>b-a));
    return metric('С датой в 05',pairs.length+' из '+rows.length,drop?'По названиям папок':'По журналу действий')+
      metric('В один день',pairs.length-multiple.length,'Все найденные партии')+
      metric('В разные дни',multiple.length,'Есть более поздняя партия')+
      metric('Между партиями',elapsed==null?'—':elapsed.toLocaleString('ru-RU')+' дн.',
        multiple.length?'Медиана · '+multiple.length+' съёмок':'Нет пары отметок · 0 из '+rows.length)+
      metric(label,result,'Медианы первой и последней · '+pairs.length+' из '+rows.length);
  }
  return intervals + metric(label,pending ? '…' : result,pending ? 'Идёт сверка' :
    'Медианы первой и последней · '+pairs.length+' из '+rows.length);
}
function planText(row,key,limit) {
  if (limit == null || limit === '' || !Number.isInteger(+limit) || +limit<0 || +limit>3650 ||
      !row.day || ['pending','error','reject'].includes(row.status)) return '';
  const end = iso(Date.parse(row.day) + Number(limit)*dayMS);
  const observed = key==='review' ? !!when(row.times,'review') || !!row.counts.site || !!row.counts.review || !!row.counts.rework : row.finished;
  const fact = observed && when(row.times,key==='review'?'review':'siteLast');
  const current = inMoscow(Date.now()).day;
  const verdict = observed && (!fact || fact.day<row.day) ? 'нет даты' :
    observed && fact.drop ? 'только дата партии' :
    observed && key==='site' && timing(row).cycle==null ? 'не все даты известны' :
    observed ? fact.day<=end ? 'в срок' : 'позже срока' : current>end ? 'срок прошёл' : current===end ? 'сегодня' : 'в работе';
  const late = verdict==='позже срока' || verdict==='срок прошёл';
  return '<small class="'+(late?'late':'')+'">До '+shortDate(end)+' · '+verdict+'</small>';
}
function stampText(t,key) {
  const at = when(t,key);
  if (!at) return '<span class="dash">—</span>';
  return shortDate(at.day) + '<small>'+(at.drop ? 'партия по папке' : at.clock+' МСК')+'</small>';
}
function intervalText(row,elapsed,a,b,esc) {
  if (elapsed!=null) return esc(duration(elapsed));
  const t = row.times;
  const stages = {retouch:'03',review:'04',site:'05'};
  const missing = [a,b].filter(k=>!Number.isFinite(t[k])).map(k=>stages[k]);
  const why = row.status==='pending' ? 'чтение' : missing.length ? 'нет времени '+missing.join(' и ') :
    t[b]<t[a] || when(t,a).day<row.day ? 'порядок дат' : 'нет общей партии';
  return '<span class="dash">—</span><small>'+why+'</small>';
}
function deliveryDays(r,speed) {
  const partial = r.status==='pending' ? 'чтение' : r.status==='error' ? 'неполные данные' :
    !r.finished && r.counts.site ? 'частичная сдача' : '';
  const folder = !!r.times.siteDay;
  const first = folder ? speed.firstDrop : speed.first;
  const last = folder ? speed.lastDrop : speed.last;
  const any = first!=null || last!=null;
  const label = folder ? 'партия' : 'выгрузка';
  if (!any && ['pending','error'].includes(r.status)) return '—<small>'+partial+'</small>';
  const mark = !r.day ? 'нет даты съёмки' : (r.times.siteDay || when(r.times,'site')?.day) < r.day ? 'раньше съёмки' :
    r.counts.site ? 'нет даты в 05' : 'нет подтверждения в 05';
  return (any ? (first ?? '—')+' / '+(last ?? '—')+' дн.' : '—')+
    '<small>'+(any ? 'первая / последняя '+label : mark)+(partial ? ' · '+partial : '')+'</small>';
}
function timingCells(r,limits,esc) {
  const speed = timing(r);
  return '<td>'+stampText(r.times,'retouch')+'</td>'+
    '<td>'+stampText(r.times,'review')+planText(r,'review',limits.review)+'</td>'+
    '<td>'+intervalText(r,speed.work,'retouch','review',esc)+'</td>'+
    '<td>'+stampText(r.times,'site')+planText(r,'site',limits.site)+'</td>'+
    '<td>'+intervalText(r,speed.acceptance,'review','site',esc)+'</td>'+
    '<td>'+deliveryDays(r,speed)+'</td>';
}
function timingDetails(row,esc) {
  const t=row.times, speed=timing(row);
  const steps = [['approval','Согласование'],['retouch','В ретушь'],['taken','Забрали в ретушь'],
    ['review','Первая отметка в 04'],['rework','На доработку'],['reviewLast','Последняя отметка в 04'],
    ['site','Первая отметка в 05'],['siteLast','Последняя отметка в 05'],['downloadLast','Отметка скачивания из 05'],['archive','В архив']];
  const notes=[];
  if (t.siteDay) {
    const n = t.siteDated?.size;
    notes.push('Первая найденная партия в 05 — '+shortDate(t.siteDay)+', последняя — '+shortDate(t.siteLastDay)+'.'+
      (n ? ' Артикулов с датой партии — '+n+'.' : '')+' Принять и выгрузить эти файлы могли позднее.');
  }
  if (Number.isFinite(t.site) && speed.last!=null) {
    notes.push('От съёмки до первой и последней найденных выгрузок по журналу — '+
      (speed.first ?? '—')+' / '+speed.last+' дн.');
  }
  if (Number.isFinite(t.takenRepeatLast)) notes.push('Повторное скачивание из 03 — '+stampText(t,'takenRepeatLast')+'.');
  if (row.counts.site && !row.finished) notes.push('Срок полной сдачи не подтверждён.');
  if (t.siteDay && row.day && t.siteDay<row.day) notes.push('Дата партии раньше съёмки. Проверьте путь.');
  notes.push('Для каждого перехода берём первую пару отметок. Для 03 → 04 проверяем карточку, для 04 → 05 — версию. Эти интервалы могут относиться к разным партиям.');
  if (row.items?.length===1 && !t.scoped && (speed.work!=null || speed.acceptance!=null || speed.wait!=null))
    notes.push('В журнале одной позиции без привязки к версиям показана разница между первыми отметками.');
  return '<div class="timeline">'+steps.map(([k,label])=>'<div><span>'+label+'</span>'+stampText(t,k)+'</div>').join('')+
    '</div><p>До скачивания ретушёром — '+esc(duration(speed.wait))+
    ' · От выгрузки до отметки скачивания — '+esc(duration(speed.handoff))+'</p>'+
    notes.map(note=>'<p>'+note+'</p>').join('');
}

// Для сравнения превью. Даже полное совпадение кадров не определяет этап съёмки.
function photoFingerprints(pixels, width, height) {
  if (pixels?.data) {
    if ((width != null && width !== pixels.width) || (height != null && height !== pixels.height)) return null;
    ({width,height,data:pixels} = pixels);
  }
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width<16 || height<16 ||
      pixels?.length !== width*height*4) return null;
  if (Array.isArray(pixels)) {
    if (!pixels.every(v=>Number.isInteger(v) && v>=0 && v<=255)) return null;
  } else if (!ArrayBuffer.isView(pixels) ||
      !/^\[object Uint8(?:Clamped)?Array\]$/.test(Object.prototype.toString.call(pixels))) return null;

  // Усреднение по площади без привязки к ближайшему пикселю. Координаты
  // целые в единицах 1/cols и 1/rows исходного пикселя, включая края.
  function resize(w,h,cols,rows,sample) {
    const out = new Float64Array(cols*rows);
    for (let y=0;y<rows;y++) {
      const top=y*h, bottom=top+h;
      for (let x=0;x<cols;x++) {
        const left=x*w, right=left+w;
        let sum=0;
        for (let j=Math.floor(top/rows);j*rows<bottom;j++) {
          const dy=Math.min(bottom,(j+1)*rows)-Math.max(top,j*rows);
          for (let i=Math.floor(left/cols);i*cols<right;i++) {
            const dx=Math.min(right,(i+1)*cols)-Math.max(left,i*cols);
            sum+=sample(j*w+i)*dx*dy;
          }
        }
        out[y*cols+x]=sum/(w*h);
      }
    }
    return out;
  }
  function hex(bits) {
    let result='';
    for (let i=0;i<64;i+=4)
      result+=((bits[i]<<3)|(bits[i+1]<<2)|(bits[i+2]<<1)|bits[i+3]).toString(16);
    return result;
  }
  const gray=resize(width,height,32,32,i=>{
    const p=i*4, alpha=pixels[p+3];
    // Невидимый цвет прозрачного пикселя не влияет на результат. Фон белый.
    const luma=299*pixels[p]+587*pixels[p+1]+114*pixels[p+2];
    return (luma*alpha+255000*(255-alpha))/255000;
  });
  const mean=gray.reduce((s,v)=>s+v,0)/gray.length;
  const variance=gray.reduce((s,v)=>s+(v-mean)**2,0)/gray.length;
  if (!(variance>=16)) return null;

  // dHash — 64 горизонтальных сравнения на сетке 9 × 8.
  const small=resize(32,32,9,8,i=>gray[i]);
  const gradients=[];
  let edges=0;
  for (let y=0;y<8;y++) for (let x=0;x<8;x++) {
    const i=y*9+x, delta=small[i+1]-small[i];
    if (Math.abs(delta)>=2) edges++;
    gradients.push(delta>0.5);
  }
  if (edges<6 || !gradients.includes(true) || !gradients.includes(false)) return null;

  // Двумерное DCT-II. Сначала строки, затем столбцы. Для pHash нужны
  // только восемь низких частот по каждой оси.
  const basis=Array.from({length:8},(_,k)=>Float64Array.from({length:32},(_,i)=>
    k ? Math.cos(Math.PI*k*(2*i+1)/64)/4 : Math.SQRT1_2/4));
  const rows=new Float64Array(32*8), low=[];
  for (let y=0;y<32;y++) for (let u=0;u<8;u++) {
    for (let x=0;x<32;x++) rows[y*8+u]+=gray[y*32+x]*basis[u][x];
  }
  let detail=0;
  for (let v=0;v<8;v++) for (let u=0;u<8;u++) {
    let c=0;
    for (let y=0;y<32;y++) c+=rows[y*8+u]*basis[v][y];
    if (u && v && Math.abs(c)>4) detail++;
    low.push(Math.abs(c)<1e-8 ? 0 : c);
  }
  // Градиент или одиночная полоса дают слишком мало признаков.
  if (detail<3) return null;
  const threshold=low.slice(1).sort((a,b)=>a-b)[31];
  return {phash:hex(low.map(v=>v>threshold)),dhash:hex(gradients)};
}

function photoMatch(left,right) {
  let invalid=false;
  function read(obj,key,n) {
    const raw=obj?.[key];
    if (raw==null || raw==='') return null;
    const s=typeof raw==='string' ? raw.trim().toLowerCase() : '';
    if (s.length!==n || !/^[0-9a-f]+$/.test(s) || /^0+$/.test(s) ||
        (n===16 && /^f+$/.test(s)) ||
        (key==='md5' && s==='d41d8cd98f00b204e9800998ecf8427e') ||
        (key==='sha256' && s==='e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')) {
      invalid=true;
      return null;
    }
    return s;
  }
  function distance(key) {
    const a=read(left,key,16), b=read(right,key,16);
    if (!a || !b) return null;
    const bits=[0,1,1,2,1,2,2,3,1,2,2,3,2,3,3,4];
    let n=0;
    for (let i=0;i<16;i++) n+=bits[parseInt(a[i],16)^parseInt(b[i],16)];
    return n;
  }
  let match=false, conflict=false;
  for (const [k,n] of [['sha256',64],['md5',32]]) {
    const a=read(left,k,n), b=read(right,k,n);
    if (!a || !b) continue;
    if (a===b) match=true;
    else conflict=true;
  }
  const p=distance('phash'), d=distance('dhash');
  // Разные файлы могут содержать один кадр после уменьшения или перекодировки.
  // При противоречии между признаками оставляем проверку человеку.
  let kind='uncertain';
  if (!invalid && match) {
    if (!conflict && !(p>4 || d>4)) kind='exact';
  } else if (!invalid && p!=null && d!=null) {
    if (p<=4 && d<=4) kind='similar';
    else if (p>=12 && d>=12) kind='different';
  }
  return {kind,p,d};
}

// Сопоставление только внутри выбранной для проверки пары наборов.
// Вес одной точной пары больше суммы всех возможных похожих. Среди
// решений с теми же количествами выбираем меньшую сумму расстояний.
function pairReviewFrames(left,right) {
  const transpose=left.length>right.length;
  const rows=transpose ? right : left, cols=transpose ? left : right;
  const n=rows.length, m=cols.length, pairs=[];
  if (!n) return {pairs,exact:0,similar:0,unmatched:m};
  const similarWeight=128*n+1, exactWeight=similarWeight*(n+1);
  const scores=Array.from(rows,a=>Float64Array.from(cols,b=>{
    const {kind,p,d}=photoMatch(a,b);
    if (kind==='exact') return exactWeight;
    if (kind!=='similar' || a.missing || b.missing) return 0;
    return similarWeight+128-p-d;
  }));
  // Венгерский алгоритм для прямоугольной матрицы. Столбец 0 служебный.
  // Нулевые веса означают отсутствие пары, в результат они не попадают.
  const u=new Float64Array(n+1), v=new Float64Array(m+1);
  const owner=new Int32Array(m+1), via=new Int32Array(m+1);
  const cost=new Float64Array(m+1), seen=new Uint8Array(m+1);
  for (let row=1;row<=n;row++) {
    if (!scores[row-1].some(Boolean)) continue;
    owner[0]=row;
    cost.fill(Infinity);
    seen.fill(0);
    let j=0;
    do {
      seen[j]=1;
      const i=owner[j];
      let step=Infinity, next=0;
      for (let k=1;k<=m;k++) if (!seen[k]) {
        const c=-scores[i-1][k-1]-u[i]-v[k];
        if (c<cost[k]) {cost[k]=c; via[k]=j;}
        if (cost[k]<step) {step=cost[k]; next=k;}
      }
      for (let k=0;k<=m;k++) {
        if (seen[k]) {u[owner[k]]+=step; v[k]-=step;}
        else cost[k]-=step;
      }
      j=next;
    } while (owner[j]);
    while (j) {
      owner[j]=owner[via[j]];
      j=via[j];
    }
  }
  let exact=0;
  for (let col=1;col<=m;col++) {
    const r=owner[col]-1, c=col-1;
    if (r<0 || !scores[r][c]) continue;
    const i=transpose ? c : r, j=transpose ? r : c;
    const match=photoMatch(left[i],right[j]);
    if (match.kind==='exact') exact++;
    pairs.push({i,j,...match});
  }
  pairs.sort((a,b)=>Number(b.kind==='exact')-Number(a.kind==='exact') || a.i-b.i);
  return {pairs,exact,similar:pairs.length-exact,unmatched:n+m-2*pairs.length};
}

// Источник фотографий на время открытой проверки. Никаких ссылок и путей в снимке отчёта.
function reviewPhotos(api,{metadataOnly=false,known}={}) {
  const demo=typeof api.demoPreview==='function';
  const disk=demo ? null : window.CPDisk;
  const proxy='https://functions.yandexcloud.net/d4ehdtuc6j9c22657ru1';
  const listings=new Map(), images=new Map(), previews=new Map();
  const queue=[], active=new Set();
  const size='L', maxPhotos=40, maxFolders=64;
  let closed=false;
  const canceled=()=>Object.assign(new Error('Проверка закрыта'),{name:'AbortError'});
  const unavailable=()=>new Error('Превью недоступно');
  function check() {
    if (closed || !api.current() || (!demo && (!disk || window.CPDisk!==disk))) throw canceled();
  }
  function close() {
    closed=true;
    for (const task of [...queue,...active]) task.reject(canceled());
    queue.length=0;
    active.clear();
    listings.clear();
    images.clear();
    previews.clear();
  }
  // Приоритет 1 в общей очереди. Внутри окна одновременно читаем не более трёх ресурсов.
  function pump() {
    while (!closed && queue.length && active.size<(api.slow?.()?1:3)) {
      const task=queue.shift();
      active.add(task);
      const run=()=>{check();return task.fn();};
      Promise.resolve().then(()=>{
        check();
        return task.diskCall ? disk.bg(1,run) : run();
      }).then(value=>{check();task.resolve(value);}).catch(task.reject)
        .finally(()=>{active.delete(task);pump();});
    }
  }
  function request(fn,diskCall) {
    check();
    return new Promise((resolve,reject)=>{queue.push({fn,diskCall,resolve,reject});pump();});
  }
  function memo(cache,path,limit,start) {
    if (cache.has(path)) return cache.get(path).pending;
    const entry={pending:start(),done:false};
    cache.set(path,entry);
    entry.pending.then(()=>{
      entry.done=true;
      if (cache.size>limit) {
        for (const [k,v] of cache) if (v.done) {cache.delete(k);break;}
      }
    },()=>{if (cache.get(path)===entry) cache.delete(path);});
    return entry.pending;
  }
  const hidden=name=>/^[._]/.test(name) || /^(лишние кадры|ретушь)$/i.test(name.trim());
  const ready=name=>/^(?:\d{1,2}[_. -]+)?готово$/i.test(name.trim());
  // В именах бывают два кода через обратную черту. Это часть имени на Диске.
  const valid=name=>typeof name==='string' && !!name && !/[/\x00-\x1f]/.test(name) &&
    name.split('\\').every(part=>part.trim() && !/^\./.test(part.trim())) &&
    !/^(?:\.|\.\.)$/.test(name) && !/%(?:2e|2f|5c|25)/i.test(name);
  function within(path) {
    if (typeof path!=='string' || !(demo ? /^demo:\// : /^(?:vd:[\w-]+:)?disk:\//).test(path)) return false;
    return api.roots.some(r=>path.startsWith(r.path+'/') &&
      path.slice(r.path.length+1).split('/').every(s=>valid(s) && !hidden(s)));
  }
  function isPhoto(file) {
    const mime=file.mime_type || '';
    return file.type==='file' && file.size!==0 && !/^(video\/|image\/svg)/i.test(mime) &&
      !/\.(svgz?|mp4|mov|avi|mkv|m4v|webm)$/i.test(file.name) &&
      (/^image\//i.test(mime) || /\.(jpe?g|jfif|png|tiff?|webp|heic|heif|avif|gif|bmp|psd|dng|cr[23]|nef|arw|raf|rw2|orf)$/i.test(file.name));
  }
  function folder(path) {
    const native=!demo && typeof disk.listDir==='function';
    // У catalogAPI.list уже есть своя очередь. При штатном listDir передаём размер
    // только для прямого доступа, чтобы получить подписанное превью из ответа Диска.
    return memo(listings,path,96,()=>request(async()=>{
      const entries=await (native ? disk.listDir(path,metadataOnly || disk.hasProxy?.() ? null : size) : api.list(path));
      if (!metadataOnly || !Array.isArray(entries)) return entries;
      // Долгоживущий список сверки не должен удерживать подписанные адреса Диска.
      const clean=entries.map(file=>{
        if (!file) return null;
        const {path,name,type,size,mime_type,md5,sha256}=file;
        return {path,name,type,size,mime_type,md5,sha256};
      });
      if (entries.partial) clean.partial=true;
      return clean;
    },native));
  }
  async function list(ref) {
    check();
    const result=[], found=new Set();
    if (!within(ref?.path)) {result.partial=true;return result;}
    const single=ref.file===true;
    const first=single ? ref.path.slice(0,ref.path.lastIndexOf('/')) : ref.path;
    const todo=[first], seen=new Set(todo);
    let matched=false;
    for (const parent of todo) {
      if (result.length>=maxPhotos) {result.partial=true;break;}
      let entries;
      try { entries=await folder(parent); }
      catch { check();result.partial=true;continue; }
      check();
      if (!Array.isArray(entries)) {result.partial=true;continue;}
      if (entries.partial) result.partial=true;
      for (const file of entries) {
        if (single && file?.path!==ref.path) continue;
        if (!file || file.path!==parent+'/'+file.name) {result.partial=true;continue;}
        if (typeof file.name==='string' && hidden(file.name)) continue;
        if (!valid(file.name)) {result.partial=true;continue;}
        if (file.type==='dir') {
          if (single || ready(file.name) || seen.has(file.path)) continue;
          if (seen.size>=maxFolders) {result.partial=true;continue;}
          seen.add(file.path);
          todo.push(file.path);
          continue;
        }
        if (file.type!=='file') {result.partial=true;continue;}
        matched=true;
        if (!isPhoto(file) || found.has(file.path)) continue;
        if (result.length>=maxPhotos) {result.partial=true;break;}
        if (single && ['sha256','md5'].some(k=>ref[k] &&
            String(ref[k]).toLowerCase()!==String(file[k]||'').toLowerCase())) result.partial=true;
        const {path,name,size,mime_type,md5,sha256}=file;
        const image=Object.freeze({path,name,size,mime_type,md5,sha256});
        found.add(path);
        images.set(path,metadataOnly ? {image} : {image,preview:file.preview});
        result.push(image);
      }
    }
    if (single && !matched) result.partial=true;
    return result;
  }
  // CPDisk.previewBlob добавляет OAuth-заголовок. Разрешён только адрес превью
  // из списка файлов Яндекса. Ссылки на скачивание и адреса от вызывающего кода не подходят.
  function trustedPreview(value) {
    if (typeof value!=='string' || !/^https:\/\/downloader\.disk\.yandex\.ru\/preview\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*(?:\?|$)/i.test(value)) throw unavailable();
    const url=new URL(value);
    if (url.origin!=='https://downloader.disk.yandex.ru' || url.username || url.password || url.hash) throw unavailable();
    return url.href;
  }
  async function blob(input) {
    check();
    if (metadataOnly) throw unavailable();
    const record=images.get(input?.path);
    if (!record || !within(record.image.path)) throw unavailable();
    const {image,preview}=record;
    try {
      const value=await memo(previews,image.path,24,()=>request(async()=>{
        let b;
        if (demo) b=await api.demoPreview(image);
        else if (disk.hasProxy?.()) {
          // CPDisk не раскрывает адрес. Проверяем единственный штатный адрес из CP_CONFIG.
          if (window.CP_CONFIG?.proxy!==proxy) throw unavailable();
          b=await disk.proxyPreview(image.path,size);
        } else b=await disk.previewBlob(trustedPreview(preview));
        if (!(b instanceof Blob) || !b.size || !/^image\//i.test(b.type) ||
            (!demo && /^image\/svg/i.test(b.type))) throw unavailable();
        return b;
      },!demo));
      check();
      return value;
    } catch { check();throw unavailable(); }
  }
  // Для повторного показа достаточно уже проверенных путей. Подписанные
  // ссылки для прямого доступа можно получить только новым чтением папки.
  function restore(files) {
    check();
    if (!known || (!demo && !disk.hasProxy?.())) return false;
    const records=files.map(f=>known(f.path));
    if (!records.every((image,i)=>image && within(image.path) &&
      image.sha256===files[i].sha256 && image.md5===files[i].md5)) return false;
    for (const image of records) images.set(image.path,{image});
    return true;
  }
  function previewSource() {
    check();
    return reviewPhotos(api,{known:path=>closed ? null : images.get(path)?.image});
  }
  return metadataOnly ? {list,close,previewSource} : {list,blob,close,restore};
}

// Проверка сдачи не влияет на этапы в сводке. Из 05 и активной 03 берём уже
// найденные ссылки. В архиве ретуши читаем только каталоги до уровня артикула.
async function findReviewCases(reader,current=()=>true,onProgress=()=>{}) {
  const {api}=reader, cases=[], leftIndex=new Map(), siteIndex=new Map();
  const roots=role=>api.roots.filter(x=>x.role===role).map(x=>x.path);
  const from=roots('retouch'), to=roots('site');
  const seen=new Set(), known=new Set(), ready=[];
  let count=0;
  function check() {
    if (!current() || !api.current()) throw Object.assign(new Error('Проверка отменена'),{name:'AbortError'});
  }
  check();
  const failed=issues=>issues?.has(rootText.retouch) || issues?.has(rootText.site);
  if (!from.length || !to.length || failed(reader.warnings) || reader.phase || reader.running || reader.dirty ||
      !reader.retouchRefs || !reader.siteRefs || !reader.retouchHistory) cases.partial=true;
  for (const row of reader.rows?.values() || []) if (failed(row.issues)) cases.partial=true;
  // На Диске обратная черта бывает частью имени между двумя кодами.
  const valid=s=>typeof s==='string' && !!s && !/[/\x00-\x1f]/.test(s) && !/^[._\\]|\\\./.test(s) &&
    !/%(?:2e|2f|5c|25)/i.test(s) && !/^лишние кадры$/i.test(s.trim());
  const inside=(path,roots)=>typeof path==='string' && roots.some(p=>path.startsWith(p+'/') &&
    path.slice(p.length+1).split('/').every(valid));
  function add(index,ref,isReady=false) {
    const site=index===siteIndex;
    const code=String(ref?.code ?? '').trim(), shoot=shootName(String(ref?.shoot || '').trim());
    if (!code || (!site && !shoot) || !inside(ref?.path,site?to:from)) {
      cases.partial=true;
      return;
    }
    if (shoot) known.add(norm(shoot));
    const k=norm(code);
    if (!index.has(k)) index.set(k,new Map());
    const groups=index.get(k);
    // У безымянной сдачи нет признака, позволяющего склеить разные пути.
    const id=shoot ? 'name:'+norm(shoot) :
      ref.file && ref.originalShoot ? 'files:'+JSON.stringify([ref.path.slice(0,ref.path.lastIndexOf('/')),ref.kind||'']) :
      'path:'+ref.path;
    if (!groups.has(id)) groups.set(id,{code,shoot,ready:false,refs:new Map()});
    const group=groups.get(id);
    if (isReady) group.ready=true;
    group.refs.set(ref.path,ref);
  }
  for (const ref of reader.retouchRefs || []) add(leftIndex,ref);
  for (const ref of reader.siteRefs || []) add(siteIndex,ref);
  for (const path of reader.retouchHistory || []) {
    if (!inside(path,from) || !from.some(p=>path===p+'/'+leaf(path)) || !readyName(leaf(path))) {
      cases.partial=true;
      continue;
    }
    if (!seen.has(path)) {seen.add(path);ready.push({path,shoot:'',probe:''});}
  }
  // Без даты принимаем и обычные папки съёмок. Группу дат/партий раскрываем,
  // если внутри есть явно названные съёмки.
  function named(name) {
    return known.has(norm(name)) || (shootDay(name) &&
      !/^(?:\d{4}[-._]\d\d?[-._]\d\d?|\d\d?[.-]\d\d?[.-]\d{2,4})$/.test(name));
  }
  let level=ready;
  for (let depth=0;level.length;depth++) {
    const next=[];
    let cursor=0;
    async function worker() {
      while (cursor<level.length) {
        check();
        const job=level[cursor++];
        let entries;
        try {entries=await api.list(job.path);} catch {cases.partial=true;}
        check();
        onProgress(++count);
        check();
        if (!Array.isArray(entries)) {cases.partial=true;continue;}
        if (entries.partial) cases.partial=true;
        const children=[];
        for (const d of entries) {
          if (d?.type!=='dir') continue;
          if (typeof d.name!=='string' || d.path!==job.path+'/'+d.name) {cases.partial=true;continue;}
          if (skip(d.name) || /^лишние кадры$/i.test(d.name.trim())) continue;
          if (!valid(d.name)) {cases.partial=true;continue;}
          children.push(d);
        }
        let shoot=job.shoot;
        if (!shoot && job.probe && !children.some(d=>named(shootName(d.name)))) shoot=job.probe;
        for (const d of children) {
          if (seen.has(d.path)) continue;
          seen.add(d.path);
          const name=shootName(d.name);
          if (shoot) {
            let item;
            try { item=api.parse(shoot,d.name.replace(/^(?:!|\d{1,2})_(?=\D)/,'')); }
            catch {cases.partial=true;continue;}
            if (item?.code) {
              add(leftIndex,{code:item.code,shoot,path:d.path},true);
              continue;
            }
          }
          if (depth>=13) {cases.partial=true;continue;}
          next.push({path:d.path,shoot:shoot || (named(name)?name:''),probe:name});
        }
      }
    }
    const width=api.slow?.() ? 1 : Math.max(1,Math.min(3,api.parallel || 3));
    await Promise.all(Array.from({length:Math.min(width,level.length)},worker));
    level=next;
  }
  check();
  const refs=g=>[...g.refs.values()].sort((a,b)=>compare(a.path,b.path));
  for (const [k,groups] of leftIndex) {
    const candidates=siteIndex.get(k);
    for (const [id,g] of groups) {
      const base={code:g.code,shoot:g.shoot,ready:g.ready,left:refs(g)};
      const named=candidates?.get(id);
      if (named) {
        const sameFolder={...base,right:refs(named),other:named.shoot,kind:'other'};
        if (!shootKindPair(sameFolder).reason) continue;
      }
      if (!candidates?.size) cases.push({...base,right:[],other:'',kind:'none'});
      else for (const candidate of candidates.values()) {
        cases.push({...base,right:refs(candidate),other:candidate.shoot,kind:candidate.shoot?'other':'loose'});
      }
    }
  }
  return cases.sort((a,b)=>Number(b.ready)-Number(a.ready) || compare(b.shoot,a.shoot) ||
    compare(a.code,b.code) || compare(a.other,b.other) || compare(a.right[0]?.path || '',b.right[0]?.path || ''));
}

// В сборке адрес задаётся один раз. Файл подключения не выбирает сервер.
const reviewEndpoint='https://functions.yandexcloud.net/d4e59nh2b2eq1f0osovg';

async function reviewLog(api) {
  const demo=!!api.demoPreview;
  const user=demo ? null : window.CP?.user;
  const subtle=demo ? null : window.crypto?.subtle;
  const keyOf=k=>typeof k==='string' && /^[a-f\d]{64}$/i.test(k) ? k.toLowerCase() : '';
  const validChoice=(choice,reason)=>['same','different','reset'].includes(choice) &&
    (reason===undefined || (choice==='different' && reason==='shootKind'));
  const reasonField=reason=>reason===undefined ? {} : {reason};
  const pinned=url=>url===reviewEndpoint && /^https:\/\/functions\.yandexcloud\.net\/[A-Za-z0-9_-]+$/.test(url);
  const usable=k=>k?.type==='private' && k.extractable===false && k.algorithm?.name==='ECDSA' &&
    k.algorithm.namedCurve==='P-256' && k.usages?.length===1 && k.usages[0]==='sign';
  const idOf=x=>typeof x==='string' ? x.trim() : Number.isSafeInteger(x) && x>0 ? String(x) : '';
  const identity=()=>{
    const uid=idOf(user?.uid), login=idOf(user?.login);
    return uid && uid!=='0' ? 'uid:'+uid : login ? 'login:'+login : '';
  };
  const account=identity(), catalog=api.catalog;
  const team=!demo && catalog==='disk:/КАТАЛОГ' && /^uid:[1-9]\d{0,24}$/.test(account) &&
    typeof window.cpGet==='function' && typeof window.CPDisk?.hasToken==='function';
  let viewer=false,enabled=false,session=null,opening=null;
  const requests=new Set();
  let trashScope='',seedScope='';
  let closed=false,busy=false,transaction;
  let scope='',id='',storage,signer=null,connected=false,ready=false;
  let local=new Map(),remote=new Map(),problem='';
  function current() {
    try {
      return !closed && api.current() && catalog===api.catalog && (demo ||
        (window.CP?.user===user && identity()===account));
    } catch { return false; }
  }
  function check(condition) { if (!condition) throw Error('Журнал недоступен'); }
  function unpack(entries) {
    check(Array.isArray(entries));
    const map=new Map();
    for (const row of entries) {
      const key=keyOf(row?.key);
      check(key && !map.has(key) && validChoice(row.choice,row.reason) && Number.isSafeInteger(row.version) &&
        row.version>=1 && Number.isSafeInteger(row.at) && row.at>0);
      map.set(key,{choice:row.choice,version:row.version,at:row.at,...reasonField(row.reason)});
    }
    return map;
  }
  async function digest(data) {
    const bytes=await subtle.digest('SHA-256',new TextEncoder().encode(data));
    return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
  }

  // Личные решения остаются на устройстве. Серверные ответы действуют только в памяти.
  // В одной транзакции читаем текущую версию и, если нужно, записываем новую.
  function access(edit) {
    return new Promise((resolve,reject)=>{
      let db,value,done=false;
      const timer=setTimeout(()=>finish(false),4000);
      function finish(ok) {
        if (done) return;
        done=true;
        clearTimeout(timer);
        if (!ok) { try { transaction?.abort(); } catch {} }
        transaction=null;
        db?.close();
        if (ok && current()) resolve(value);
        else reject(Error('Локальный журнал недоступен'));
      }
      try {
        check(storage && id && current());
        const open=storage.open('content-pulse-review-v1',1);
        open.onblocked=open.onerror=()=>finish(false);
        open.onupgradeneeded=()=>{
          if (done || !current()) { open.transaction?.abort(); return; }
          open.result.createObjectStore('records',{keyPath:'id'});
        };
        open.onsuccess=()=>{
          db=open.result;
          if (done) { db.close(); return; }
          try {
            check(current());
            const tx=transaction=db.transaction('records',edit?'readwrite':'readonly');
            tx.onabort=tx.onerror=()=>finish(false);
            tx.oncomplete=()=>finish(true);
            const store=tx.objectStore('records'), read=store.get(id);
            read.onsuccess=()=>{
              try {
                check(!done && current());
                value=read.result || {id,entries:[]};
                if (edit?.(value)) store.put(value);
              } catch { finish(false); }
            };
          } catch { finish(false); }
        };
      } catch { finish(false); }
    });
  }

  // История охватывает весь каталог, включая исчезнувшие и переименованные этапы.
  if (!demo && current() && subtle && account && typeof catalog==='string' && catalog.trim()) {
    try {
      scope=await digest(JSON.stringify([account,catalog]));
      id=await digest(JSON.stringify([scope,account]));
      if (current() && (storage=window.indexedDB)) {
        const saved=await access();
        if (saved.link) {
          connected=true;
          if (pinned(saved.link.endpoint) && usable(saved.link.signer)) signer=saved.link.signer;
          else problem='Подключите журнал заново';
        }
        // После подключения личные записи по-прежнему лежат рядом с ключом.
        // get() использует только активный журнал, переноса при входе нет.
        local=unpack(saved.entries);
      }
    } catch { storage=null; }
  }

  async function request(keyPair,op,fields={},target=scope) {
    check(current() && scope && pinned(reviewEndpoint));
    const reading=op==='head' || op==='read';
    check(target && (target===scope || (target===seedScope && reading) ||
      (target===trashScope && (reading || op==='add' || op==='commit'))));
    if (viewer && !keyPair) {
      check((target===scope && (reading || op==='list')) || (target===seedScope && reading));
      const ticket=await viewTicket();
      check(viewer && current());
      try { return await post(op,{view:'get',ticket,scope:target,op,...fields}); }
      catch(error) {
        if (error.status===403 || error.status===401) session=null;
        throw error;
      }
    }
    check(usable(keyPair));
    const message=JSON.stringify({scope:target,time:Date.now(),op,...fields});
    const bytes=await subtle.sign({name:'ECDSA',hash:'SHA-256'},keyPair,new TextEncoder().encode(message));
    const signature=btoa(String.fromCharCode(...new Uint8Array(bytes)))
      .replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
    return post(op,{message,signature});
  }
  // Сеанс просмотра живёт только в памяти этой вкладки. Из браузера уходит
  // авторизация лишь для проверки владельца разрешённой области на сервере.
  async function viewTicket() {
    check(team && current() && viewer && enabled && window.CPDisk.hasToken());
    if (session && session.expires>Date.now()+15000) return session.ticket;
    if (!opening) opening=(async()=>{
      const next=await post('session',{view:'session',scope});
      check(current() && viewer && typeof next.ticket==='string' && next.ticket.length>0 &&
        next.ticket.length<=1024 && Number.isSafeInteger(next.expires) && next.expires>Date.now());
      session=next;
      return next.ticket;
    })().finally(()=>{opening=null;});
    return opening;
  }
  async function post(op,body) {
    check(current() && scope && pinned(reviewEndpoint));
    const headers={'Content-Type':'text/plain'};
    if (op==='session') {
      check(team && enabled && (viewer || canShare()) && body.scope===scope && body.view==='session' && window.CPDisk.hasToken());
      const credential=window.cpGet('cp_token','');
      check(typeof credential==='string' && credential.length>0 && credential.length<=4096 && !/\s/.test(credential));
      headers['X-Disk-Token']=credential;
    }
    const controller=new AbortController();
    requests.add(controller);
    const timer=setTimeout(()=>controller.abort(),12000);
    try {
      const result=await window.fetch(reviewEndpoint,{
        method:'POST',headers,credentials:'omit',
        redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',
        signal:controller.signal,body:JSON.stringify(body)
      });
      check(current() && !controller.signal.aborted);
      if (op==='set' && result.status===409) return null;
      if (result.status!==200) {
        const conflict=op==='commit' && result.status===409;
        const missing=op==='read' && result.status===404;
        const error=Error(conflict ? 'История изменилась. Обновите данные' :
          missing ? 'Блок истории не найден' : 'Облачный журнал недоступен');
        error.status=result.status;
        throw error;
      }
      const data=await result.json();
      check(current() && !controller.signal.aborted);
      if (op==='list' || op==='set') return unpack(data.entries);
      check(data && typeof data==='object' && !Array.isArray(data));
      return data;
    } finally { clearTimeout(timer);requests.delete(controller); }
  }

  // Блоки истории непрозрачны для клиента журнала. Проверяем байты строки
  // base64url как получены, без декодирования или повторной сериализации.
  const linked=()=>current() && connected && (!!signer || viewer && enabled);
  const validHash=h=>typeof h==='string' && /^[a-f0-9]{64}$/.test(h);
  const validData=s=>typeof s==='string' && s.length>0 && s.length<=700000 && /^[A-Za-z0-9_-]+$/.test(s);
  async function head(target) {
    check(linked());
    const result=await request(signer,'head',{},target);
    check(linked() && (result.head==='' || validHash(result.head)));
    return result.head;
  }
  async function read(hash,target) {
    check(linked() && validHash(hash));
    const {data}=await request(signer,'read',{hash},target);
    check(validData(data) && await digest(data)===hash && linked());
    return data;
  }
  // Ранний срез доступен отдельно для чтения. Его нельзя выбрать областью записи.
  async function seed() {
    if (!linked() || catalog!=='disk:/КАТАЛОГ') return null;
    seedScope=await digest(JSON.stringify(['login:cp-audit-20261224',catalog]));
    return linked() ? historyAPI(seedScope,false) : null;
  }
  // В этой цепочке хранятся только результаты проверок корзины пользователя.
  // Её публикация не влияет на версию истории рабочих папок каталога.
  async function trashHistory() {
    if (!linked() || viewer || !catalog.startsWith('disk:/')) return null;
    trashScope=await digest(JSON.stringify(['trash-history-v1',account,catalog]));
    return linked() ? historyAPI(trashScope,true) : null;
  }
  async function add(data,target) {
    check(linked() && !viewer && validData(data));
    const hash=await digest(data);
    check(linked());
    const result=await request(signer,'add',{hash,data},target);
    check(linked() && result.ok===true);
    return hash;
  }
  async function commit(previous,hash,target) {
    check(linked() && !viewer && (previous==='' || validHash(previous)) && validHash(hash));
    const result=await request(signer,'commit',{previous,hash},target);
    check(linked() && result.head===hash);
    return hash;
  }
  function historyAPI(target,writable) {
    const actions={head:()=>head(target),read:hash=>read(hash,target)};
    if (writable) {
      actions.add=data=>add(data,target);
      actions.commit=(previous,hash)=>commit(previous,hash,target);
    }
    return Object.freeze(actions);
  }

  function unavailable(text) {
    remote.clear();
    ready=false;
    problem=text;
    return false;
  }
  async function run(action) {
    if (!current() || busy) return false;
    busy=true;
    problem='';
    try { return await action() && current(); }
    catch {
      return unavailable(connected ? 'Нет ответа журнала. Обновите данные' : 'Не удалось прочитать журнал');
    } finally { busy=false; }
  }
  async function connect(obj) {
    if (demo) return false;
    return run(async()=>{
      if (!scope || !pinned(obj?.endpoint) || obj.privateJwk?.kty!=='EC' || obj.privateJwk.crv!=='P-256') {
        problem='Проверьте файл подключения';
        return false;
      }
      let candidate,entries;
      try {
        candidate=await subtle.importKey('jwk',obj.privateJwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
        entries=await request(candidate,'list');
      } catch { return unavailable('Не удалось подключить журнал'); }
      signer=candidate;
      viewer=false;session=null;
      connected=ready=true;
      remote=entries;
      if (storage) {
        try {
          const saved=await access(record=>{
            record.link={endpoint:reviewEndpoint,signer};
            return true;
          });
          local=unpack(saved.entries);
        } catch { storage=null; }
      }
      return true;
    });
  }
  async function sync() {
    return run(async()=>{
      if (team && !connected && scope && pinned(reviewEndpoint) && window.CPDisk.hasToken()) {
        try {
          const grant=await post('probe',{view:'probe',scope});
          if (grant.enabled===true) enabled=viewer=connected=true;
        } catch { problem='Не удалось проверить доступ к общему журналу'; }
      }
      if (connected) {
        if (signer && team && !enabled) {
          try { enabled=(await post('probe',{view:'probe',scope})).enabled===true; } catch {}
        }
        if (!signer && !viewer) return unavailable('Подключите журнал заново');
        ready=false;
        remote=await request(signer,'list');
        ready=true;
        if (storage) {
          try { local=unpack((await access()).entries); }
          catch { local=new Map(); problem='Не удалось прочитать личные решения'; }
        }
      } else if (storage) {
        local=unpack((await access()).entries);
      }
      return true;
    });
  }
  async function set(rawKey,choice,reason) {
    const key=keyOf(rawKey);
    if (reason==='') reason=undefined;
    if (viewer || !key || !validChoice(choice,reason)) return false;
    return run(async()=>{
      const version=(connected ? remote : local).get(key)?.version || 0;
      const conflict='Решение уже изменено. Проверьте новую версию';
      if (connected) {
        if (!signer || !ready) return unavailable('Сначала обновите общий журнал');
        ready=false;
        const next=await request(signer,'set',{key,choice,version,...reasonField(reason)});
        if (!next) {
          remote=await request(signer,'list');
          ready=true;
          problem=conflict;
          return false;
        }
        const saved=next.get(key);
        check(saved?.choice===choice && saved.version===version+1 && saved.reason===reason);
        remote=next;
        ready=true;
      } else {
        const entry={choice,version:version+1,at:Date.now(),...reasonField(reason)};
        if (!storage) { local.set(key,entry);return true; }
        const saved=await access(record=>{
          const latest=unpack(record.entries);
          if ((latest.get(key)?.version || 0)!==version) {
            problem=conflict;
            return false;
          }
          latest.set(key,entry);
          record.entries=Array.from(latest,([key,value])=>({key,...value}));
          return true;
        });
        local=unpack(saved.entries);
        if (problem) return false;
      }
      return true;
    });
  }
  const canShare=()=>linked() && !viewer && !!signer;
  const canEnableView=()=>team && canShare() && ready && !viewChecked;
  let viewChecked=false;
  async function enableView() {
    if (!canEnableView()) return false;
    return run(async()=>{
      try {
        if (!enabled) {
          const result=await request(signer,'enableView');
          check(result.ok===true && current());
          enabled=true;
        }
        // Проверяем тот же вход, которым пользуется второй браузер.
        // В эти запросы не подставляется подпись владельца.
        const {ticket,expires}=await post('session',{view:'session',scope});
        check(typeof ticket==='string' && ticket.length>0 && ticket.length<=1024 &&
          Number.isSafeInteger(expires) && expires>Date.now());
        const other=await post('list',{view:'get',ticket,scope,op:'list'});
        for (const [k,v] of remote) check(other.get(k)?.version>=v.version);
        const head=await post('head',{view:'get',ticket,scope,op:'head'});
        check(head.head==='' || validHash(head.head));
        if (head.head==='') {
          const target=await digest(JSON.stringify(['login:cp-audit-20261224',catalog]));
          const first=await post('head',{view:'get',ticket,scope:target,op:'head'});
          check(first.head==='' || validHash(first.head));
        }
        viewChecked=true;
        return true;
      } catch {
        problem='Не удалось проверить вход для просмотра';
        return false;
      }
    });
  }
  function localPending() {
    if (demo || !current() || (connected && (!ready || !canShare()))) return 0;
    let count=0;
    for (const [key,entry] of local) if (entry.choice!=='reset' && !remote.has(key)) count++;
    return count;
  }
  // Только по явному действию. Каждая запись создаётся с ожидаемой версией 0.
  // Сброс в облаке тоже занимает ключ. После обрыва следующий запуск перечитает
  // общий журнал и пропустит все уже принятые сервером решения.
  async function sharePending() {
    if (!canShare()) return false;
    return run(async()=>{
      if (!ready) { problem='Сначала обновите общий журнал';return false; }
      // Фиксируем уже показанный набор до первого ожидания. Вторая вкладка
      // не может незаметно добавить, сбросить или изменить переносимое решение.
      const offered=local;
      const pending=[...offered].filter(([key,entry])=>entry.choice!=='reset' && !remote.has(key));
      if (!pending.length) return true;
      async function unchanged() {
        if (!storage) return true;
        try { local=unpack((await access()).entries); }
        catch { problem='Не удалось проверить личные решения. Перенос остановлен';return false; }
        if (local.size!==offered.size || [...offered].some(([key,entry])=>{
          const next=local.get(key);
          return next?.version!==entry.version || next.choice!==entry.choice || next.reason!==entry.reason || next.at!==entry.at;
        })) {
          problem='Личное решение изменено. Проверьте список и повторите перенос';
          return false;
        }
        return true;
      }
      function accept(next) {
        check(canShare());
        // Неполный ответ не должен превращать занятый ключ в свободный.
        for (const [key,old] of remote) {
          const entry=next.get(key);
          check(entry && (entry.version>old.version ||
            (entry.version===old.version && entry.choice===old.choice && entry.reason===old.reason)));
        }
        remote=next;
        ready=true;
      }
      if (!await unchanged() || !canShare()) return false;
      accept(await request(signer,'list'));
      for (const [key,{choice,reason}] of pending) {
        if (remote.has(key)) continue;
        if (!await unchanged() || !canShare()) return false;
        const next=await request(signer,'set',{key,choice,version:0,...reasonField(reason)});
        if (!next) {
          accept(await request(signer,'list'));
          problem='Общий журнал изменён. Проверьте список и повторите перенос';
          return false;
        }
        const saved=next.get(key);
        check(saved?.version===1 && saved.choice===choice && saved.reason===reason);
        accept(next);
      }
      return true;
    });
  }
  function active() { return current() ? (connected ? (ready ? remote : null) : local) : null; }
  function get(key) {
    const record=active()?.get(keyOf(key));
    return record ? {...record} : null;
  }
  function any() {
    for (const value of active()?.values() || []) if (value.choice!=='reset') return true;
    return false;
  }
  function status() {
    if (!current()) return 'Журнал закрыт';
    if (demo) return 'Демо · решения до закрытия';
    const mode=viewer?'Общий журнал · только просмотр':connected ? 'Общий журнал' : 'Личные решения';
    if (busy) return mode+' · обновление…';
    if (problem) return mode+' · '+problem;
    if (connected && !ready) return mode+' · ожидает обновления';
    if (viewer) return mode;
    if (!storage) return mode+(connected ? ' · подключён до закрытия' : ' · до закрытия');
    return connected ? mode : mode+' · на этом устройстве';
  }
  function close() {
    closed=true;
    for (const controller of requests) controller.abort();
    try { transaction?.abort(); } catch {}
    signer=null;session=null;viewer=false;
    remote.clear();
    local.clear();
  }
  const log={connect,sync,set,get,any,localPending,sharePending,status,close,connected:linked,trashHistory,
    canEnableView,enableView,get viewChecked(){return viewChecked;},get viewEnabled(){return enabled;},get readOnly(){return viewer;},...historyAPI(scope,true)};
  if (!demo && catalog==='disk:/КАТАЛОГ') log.seed=seed;
  return log;
}

// Отдельное представление для сводки и сроков. Каждую правку заново накладываем
// на исходную проверку. Сброс решения не требует ни чтения папок, ни обратной операции.
function reviewOverlay(reader,cases) {
  const original=reader?.rows || new Map();
  if (!Array.isArray(cases) || cases.partial || reader?.phase || reader?.running || reader?.dirty)
    return new Map(original);
  const selected=[];
  for (const c of cases) {
    if (c?.conflict) delete c.conflict;
    if (c?.choice==='same' && c.key && !c.partial) {
      // Даже прежнее подтверждение не может закрыть модель предметкой или наоборот.
      if (shootKindPair(c).reason) c.conflict=true;
      else selected.push(c);
    }
  }
  if (!selected.length) return new Map(original);
  try {
    const claims=new Map(), plans=[];
    const id=(...keys)=>JSON.stringify(keys);
    const group=(shoot,code)=>id(norm(shootName(shoot || '')),norm(code));
    const folder=r=>r.file ? r.path.slice(0,r.path.lastIndexOf('/')) : r.path;
    const site=new Map(), loose=new Map();
    for (const ref of reader.siteRefs || []) {
      const k=group(ref.shoot,ref.code);
      if (!site.has(k)) site.set(k,new Set());
      site.get(k).add(ref.path);
      if (!ref.shoot) {
        const code=norm(ref.code);
        if (!loose.has(code)) loose.set(code,[]);
        loose.get(code).push(ref);
      }
    }
    function claim(c,k) {
      const first=claims.get(k);
      if (first) first.conflict=c.conflict=true;
      else claims.set(k,c);
    }
    // Сначала проверяем всю совокупность решений. Порядок кликов не разрешает спор.
    for (const c of selected) {
      claim(c,id('key',c.key));
      claim(c,id('03',norm(c.shoot),norm(c.code)));
      if (c.other) claim(c,id('05',norm(c.other),norm(c.code)));
      if (Array.isArray(c.right)) for (const ref of c.right) {
        if (ref?.path) claim(c,id('path',ref.path));
      }
    }
    function prepare(c) {
      const code=norm(c.code || ''), to=norm(c.shoot || ''), from=norm(c.other || '');
      if (!code || !to || from===to || !Array.isArray(c.right) || !c.right.length ||
          !Array.isArray(c.left) || !c.left.length || c.kind!==(from?'other':'loose')) return;
      const valid=(r,shoot)=>r?.path && norm(r.code)===code && norm(shootName(r.shoot || ''))===shoot;
      if (!c.left.every(r=>valid(r,to))) return;
      const paths=site.get(id(from,code));
      if (!paths || !c.right.every(r=>valid(r,from) && paths.has(r.path)) ||
          (from && paths.size!==c.right.length)) return;
      const target=original.get(to), donor=original.get(from);
      const unsafe=r=>r && (r.issues?.size || ['pending','error'].includes(r.status) || r.items.some(a=>a.card));
      if (unsafe(target) || unsafe(donor)) return;
      const current=target?.items.filter(a=>norm(a.code)===code) || [];
      // 03/Готово не входит в основной обход и иногда даёт единственный факт об артикуле.
      if (!current.length && !c.ready || current.length>1 ||
          current.some(a=>!['review','retouch','approval','source'].includes(a.stage))) return;
      const plan={c,code,to,from,item:current[0]};
      if (from) {
        const source=donor?.items.filter(a=>norm(a.code)===code);
        const item=source?.[0];
        // Если есть и самостоятельное подтверждение из архива, нельзя снять его
        // вместе с 05. В старых снимках также неизвестно, каким был предыдущий этап.
        if (source?.length!==1 || item.stage!=='site' || /архив/i.test(item.source) ||
            !Object.hasOwn(item,'beforeSite') || (item.beforeSite!==null &&
            (!['review','retouch','approval','source'].includes(item.beforeSite?.stage) ||
            norm(item.beforeSite.code)!==code))) return;
        plan.before=item.beforeSite;
      }
      return plan;
    }
    for (const c of selected) {
      if (c.conflict) continue;
      const plan=prepare(c);
      if (plan) plans.push(plan);
      else c.conflict=true;
    }
    if (!plans.length) return new Map(original);

    // markMatches перестраивает подсказки для всех строк, поэтому копируем также
    // элементы съёмок, которых решение напрямую не касалось.
    const rows=new Map(), touched=new Set(), removed=new Map(), used=new Set();
    for (const [k,r] of original) rows.set(k,{...r,items:r.items.map(a=>({...a})),times:{...r.times}});
    for (const {code,from,before,c} of plans) {
      if (!from) {
        for (const ref of c.right) used.add(ref.path);
        continue;
      }
      const donor=rows.get(from);
      donor.items=donor.items.filter(a=>norm(a.code)!==code);
      if (before) donor.items.push({...before});
      if (!removed.has(from)) removed.set(from,new Set());
      removed.get(from).add(code);
      touched.add(from);
    }
    function drop(times,ref,donor) {
      // Берём дату группы над съёмкой. Дата в названии самой съёмки и время
      // нажатия «Подтвердить» ничего не говорят о дате выгрузки.
      const path=donor ? donor.roots.find(r=>r.role==='site' && ref.path.startsWith(r.path+'/'))?.path : ref.path;
      if (path) datedDrop(times,'site',path,ref.code);
    }
    for (const [from,codes] of removed) {
      const donor=rows.get(from), t=donor.times;
      // Общие отметки могли относиться к перенесённому коду. Восстанавливаем
      // только оставшиеся датированные партии и события с известным артикулом.
      for (const k of ['site','siteLast','siteDay','siteLastDay','siteDated','download','downloadLast']) delete t[k];
      if (t.pairs) { t.pairs={...t.pairs}; delete t.pairs.acceptance; }
      if (t.articles) {
        t.articles=new Map(t.articles);
        for (const code of codes) t.articles.delete(code);
        for (const a of donor.items) {
          if (a.stage!=='site') continue;
          const events=t.articles.get(norm(a.code));
          for (const k of ['site','siteLast','download','downloadLast']) if (Number.isFinite(events?.[k])) {
            const value=events[k];
            t[k]=k.endsWith('Last') ? Math.max(t[k]??value,value) : Math.min(t[k]??value,value);
          }
        }
      }
      if (original.get(from).items.length!==donor.items.length) t.scoped=true;
      for (const ref of reader.siteRefs) if (norm(shootName(ref.shoot || ''))===from && !codes.has(norm(ref.code)))
        drop(t,ref,donor);
    }
    for (const {c,to,from,code,item} of plans) {
      if (!rows.has(to)) rows.set(to,makeRow(c.shoot));
      const row=rows.get(to);
      row.items=row.items.filter(a=>norm(a.code)!==code);
      row.items.push({code:item?.code || c.code,stage:'site',letter:item?.letter || '',card:false,
        unconfirmed:false,source:'Сайт · Подтверждено вручную'});
      if (row.omitted) row.omitted=new Set([...row.omitted].filter(x=>norm(x)!==code));
      if (row.times.siteDated) row.times.siteDated=new Set(row.times.siteDated);
      for (const ref of c.right) drop(row.times,ref,from && original.get(from));
      touched.add(to);
    }
    for (const k of touched) {
      const row=rows.get(k);
      if (!row.items.length && row.roots.every(r=>r.role==='site')) { rows.delete(k); continue; }
      finish(row,row.items.sort((a,b)=>stageKeys.indexOf(a.stage)-stageKeys.indexOf(b.stage) || compare(a.code,b.code)));
    }
    for (const row of rows.values()) for (const a of row.items) {
      if (a.card || ['site','reject','rework'].includes(a.stage)) continue;
      const refs=loose.get(norm(a.code));
      if (!refs) continue;
      const remaining=new Set(refs.filter(r=>!used.has(r.path)).map(folder));
      if (remaining.size) {
        a.candidate=remaining.size;
        a.alternatives=[...remaining].sort(compare);
      } else { delete a.candidate; delete a.alternatives; }
    }
    markMatches(rows);
    return rows;
  } catch {
    // При несовместимой структуре отчёта безопаснее сохранить исходные итоги целиком.
    for (const c of selected) c.conflict=true;
    return new Map(original);
  }
}

// Отдельный проход по шести разделам. Сохраняются только перечисленные метаданные.
async function historyScan(api,current=()=>true,onProgress=()=>{}) {
  const roles=['archive','source','approval','retouch','review','site'];
  const catalog=api.catalog, roots=api.roots;
  const rows=[], queue=[], first=new Map(), seen=new Set();
  const nfc=s=>s.normalize('NFC');
  const key=s=>nfc(s).trim().toLowerCase();
  let folders=0,files=0;
  function requireData(ok,message='Получен неполный список папки') {
    if (!ok) throw Error(message);
  }
  const valid=s=>typeof s==='string' && !!s && s!=='.' && s!=='..' && !/[/\x00-\x1f]/.test(s);
  const technical=s=>/^(?:\.DS_Store|\._.*|Thumbs\.db|desktop\.ini|\.localized|_contentpulse(?:\.json)?)$/i.test(s);
  const branch=s=>/^0([0-5])(?:[_ .-]|$)/.exec(s.trim())?.[1];
  const identity=()=>JSON.stringify(api.roots.map(r=>[r.role,r.path,r.resourceId]));
  const six='Нужны все шесть однозначно определённых разделов 00–05';
  requireData(Array.isArray(roots) && roots.length===6 && typeof catalog==='string' && !!catalog,six);
  const signature=identity(), prefix=catalog.replace(/\/+$/,'')+'/';
  const expected=new Map();
  function id(value) {
    if (value==null || value==='') return '';
    requireData(typeof value==='string' || Number.isSafeInteger(value));
    const s=String(value).trim();
    requireData(/^[\w.:-]{1,512}$/.test(s));
    return s;
  }
  for (const root of roots) {
    const i=roles.indexOf(root.role);
    requireData(i>=0 && typeof root.path==='string' && nfc(root.path).startsWith(nfc(prefix)),six);
    const name=nfc(root.path).slice(nfc(prefix).length);
    requireData(valid(name) && branch(name)===String(i) && !expected.has(root.role),six);
    expected.set(root.role,{name:key(name),id:id(root.resourceId)});
  }
  function check() {
    if (!current() || !api.current() || api.catalog!==catalog || identity()!==signature)
      throw Object.assign(new Error('Чтение отменено или каталог изменился'),{name:'AbortError'});
  }
  // Считаем все элементы ответа до отсева технических файлов. Метки ограничения
  // или расхождение с total делают непригодным весь снимок, даже в самом конце.
  async function listing(parent) {
    check();
    let response;
    try { response=await api.list(parent,{history:true}); }
    catch { check();throw Error('Не удалось прочитать все папки. Повторите сверку.'); }
    check();
    const items=Array.isArray(response)?response:response?.items;
    requireData(Array.isArray(items));
    for (const part of [response,items]) {
      requireData(!part.partial && !part.truncated && !part.hasMore && part.complete!==false &&
        !part.next && !part.nextPageToken && !part.error && (part.offset===undefined || part.offset===0) &&
        (part.total===undefined || part.total===items.length));
    }
    if (response!==items) requireData(response.total===items.length);
    const names=new Set(), head=nfc(parent.replace(/\/+$/,'')+'/');
    for (const x of items) {
      requireData(x && (x.type==='dir'||x.type==='file') && valid(x.name) && typeof x.path==='string' &&
        nfc(x.path)===head+nfc(x.name) && !names.has(nfc(x.name)));
      names.add(nfc(x.name));
    }
    return items;
  }
  async function readRoots() {
    const result=new Map(), ids=new Set();
    for (const x of await listing(catalog)) {
      if (x.type!=='dir' || branch(x.name)===undefined) continue;
      const role=roles[Number(branch(x.name))], e=expected.get(role), rid=id(x.resource_id);
      requireData(!result.has(role) && e?.name===key(x.name) && (!e.id || rid===e.id) &&
        (!rid || !ids.has(rid)),six);
      result.set(role,x);
      if (rid) ids.add(rid);
    }
    requireData(result.size===6,six);
    return roles.map(role=>result.get(role));
  }
  function date(s) {
    if (!s) return '';
    requireData(typeof s==='string' && /^\d{4}-\d\d-\d\d(?:T[\d:.+Z-]+)?$/.test(s) && Number.isFinite(Date.parse(s)));
    return s;
  }
  function hash(x,n) {
    if (x==null || x==='') return '';
    requireData(typeof x==='string' && x.length===n && /^[0-9a-f]+$/i.test(x));
    return x.toLowerCase();
  }
  const dated=/^(?:(?:19|20)\d\d[-._]\d\d?[-._]\d\d?|\d\d?[.-]\d\d?[.-](?:\d{4}|\d\d))(?!\d)/;
  function article(shoot,name) {
    if (dated.test(name) || /^(?:IMG|DSC|DSCF|DSCN|ПустоеИмя)[_ -]/i.test(name)) return '';
    const raw=api.parse?.(shoot,name)?.code;
    if (raw!=null && raw!=='') {
      requireData((typeof raw==='string'||Number.isSafeInteger(raw)) && /^[\p{L}\d._-]{1,80}$/u.test(String(raw)));
      return String(raw);
    }
    return /^(?:[a-zа-яё]{1,3}\d{0,2}[_ -])?(\d{4,7})(?!\d)/i.exec(name)?.[1] || '';
  }
  function record(x,parent) {
    const dir=x.type==='dir', path=nfc(x.path).slice(nfc(prefix).length);
    requireData(!seen.has(path));
    seen.add(path);
    const name=nfc(x.name).replace(/^(?:!|\d{1,2})_(?=\D)/,'').replace(/\s*\+\s*$/,'').trim();
    const shoot=parent?.shoot || (dir && dated.test(name) && /[a-zа-яё]/i.test(name) ? name : '');
    const code=parent ? parent.code || article(shoot,name) : '';
    const size=dir || x.size==null ? null : x.size;
    requireData(size===null || (Number.isSafeInteger(size) && size>=0));
    rows.push({path,id:id(x.resource_id),dir,code,sha256:hash(x.sha256,64),md5:hash(x.md5,32),size,
      created:date(x.created),modified:date(x.modified)});
    if (dir) queue.push({path:x.path,code,shoot,root:!parent});
    else files++;
  }
  // Не включаем краткоживущие URL и служебные свойства в проверку устойчивости дерева.
  function fingerprint(items) {
    return JSON.stringify(items.map(x=>[nfc(x.name),x.type,x.resource_id,x.revision,x.size,
      x.created,x.modified,x.md5,x.sha256]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0));
  }
  const initial=await readRoots(), atStart=fingerprint(initial);
  for (const x of initial) record(x,null);
  const stages=queue.slice();
  // В очередь задачи попадают и во время обхода. При отказе прекращаем выдавать
  // новые задания. Уже начатые запросы не смогут опубликовать частичный результат.
  function walk(jobs,verify) {
    let cursor=0,active=0,stopped=false;
    async function read(job) {
      const children=(await listing(job.path)).filter(x=>!technical(x.name));
      if (stopped) return;
      check();
      if (verify) {
        requireData(first.get(job.path)===fingerprint(children),'Состав раздела изменился во время чтения');
        return;
      }
      if (job.root) first.set(job.path,fingerprint(children));
      for (const x of children) record(x,job);
      onProgress(++folders,files);
      check();
    }
    return new Promise((resolve,reject)=>{
      function stop(error) {stopped=true;reject(error);}
      function pump() {
        if (stopped) return;
        try {
          check();
          while (cursor<jobs.length && active<(api.slow?.()?1:3)) {
            active++;
            read(jobs[cursor++]).then(()=>{active--;pump();},stop);
          }
          if (!active) resolve();
        } catch(e) {stop(e);}
      }
      pump();
    });
  }
  await walk(queue,false);
  await walk(stages,true);
  const atEnd=await readRoots();
  check();
  requireData(fingerprint(atEnd)===atStart,'Разделы каталога изменились во время чтения');
  return rows.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
}

// Сопоставление начинается с устойчивого уникального ID, затем сравнивается
// тот же путь. Одинаковое содержимое встречается у нескольких копий файла.
function historyDiff(oldRows,newRows) {
  const key=x=>x.path.normalize('NFC');
  const id=x=>String(x.id??'').trim();
  function index(list) {
    if (!Array.isArray(list) || list.partial) throw Error('Нужны полные снимки');
    const paths=new Map(), unique=new Map();
    for (const x of list) {
      if (!x || typeof x.path!=='string' || !x.path || paths.has(key(x))) throw Error('Неоднозначный путь в снимке');
      paths.set(key(x),x);
      if (id(x)) unique.set(id(x),unique.has(id(x))?null:x);
    }
    return {paths,unique};
  }
  const old=index(oldRows ?? []), next=index(newRows), events=[], pairs=new Map(), used=new Set();
  for (const [k,before] of old.unique) {
    const after=next.unique.get(k);
    if (before && after && before.dir===after.dir) {
      pairs.set(before,after);
      used.add(after);
    }
  }
  for (const before of old.paths.values()) {
    const same=next.paths.get(key(before));
    const after=pairs.get(before) || (same && !used.has(same) ? same : null);
    const event=kind=>events.push({kind,before,after});
    if (!after) {event('missing');continue;}
    used.add(after);
    if (before.dir!==after.dir || (id(before) && id(after) && id(before)!==id(after))) {
      event('replaced');
      continue;
    }
    if (key(before)!==key(after)) event('moved');
    if (before.dir) continue;
    const digest=['sha256','md5'].find(k=>before[k] && after[k]);
    if (digest && before[digest].toLowerCase()!==after[digest].toLowerCase()) event('changed');
  }
  for (const after of next.paths.values()) if (!used.has(after)) events.push({kind:'new',before:null,after});
  return events;
}

// Журнал проверяет контрольные суммы строк base64url. Здесь проверяем формат
// снимка, последовательность изменений и полноту восстановления перед показом.
function historyStore(log,{trash=false}={}) {
  const blockSize=400*1024, maxChunks=2048, period=15, parallel=4;
  const encoder=new TextEncoder();
  const snapshots=new WeakMap();
  const fields=['path','id','dir','code','sha256','md5','size','created','modified'];
  if (trash) fields.push('origin','firstSeen','deleted');
  const hashOf=h=>typeof h==='string' && /^[a-f0-9]{64}$/.test(h);
  const number=n=>Number.isSafeInteger(n) && n>=0;
  const relative=p=>typeof p==='string' && p.length && !/^[^/]+:\/|[\x00-\x1f]/.test(p) &&
    p.split('/').every(part=>part && part!=='.' && part!=='..');
  function check(ok) { if (!ok) throw Error('Не удалось проверить целостность истории'); }

  function encode(bytes) {
    let binary='';
    for (let i=0;i<bytes.length;i+=16384) {
      binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
    }
    const result=btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
    check(result.length>0 && result.length<=700000);
    return result;
  }
  function decode(text) {
    check(typeof text==='string' && text.length>0 && text.length<=700000 &&
      /^[A-Za-z0-9_-]+$/.test(text) && text.length%4!==1);
    const binary=atob(text.replace(/-/g,'+').replace(/_/g,'/'));
    const bytes=new Uint8Array(binary.length);
    for (let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
    return bytes;
  }
  async function gzip(bytes,read) {
    if (read && typeof DecompressionStream!=='function') {
      throw Error('Браузер не поддерживает чтение сжатой истории');
    }
    const stream=read ? new DecompressionStream('gzip') : new CompressionStream('gzip');
    const writer=stream.writable.getWriter(), reader=stream.readable.getReader();
    const parts=[];
    let length=0;
    async function consume() {
      while (true) {
        const {done,value}=await reader.read();
        if (done) return;
        length+=value.byteLength;
        if (length>(read ? blockSize : 525000)) {
          await reader.cancel();
          throw Error('Превышен размер блока истории');
        }
        parts.push(value);
      }
    }
    await Promise.all([writer.write(bytes).then(()=>writer.close()),consume()]);
    const result=new Uint8Array(length);
    let offset=0;
    for (const part of parts) { result.set(part,offset);offset+=part.length; }
    return result;
  }
  // Небольшие группы ограничивают память браузера и количество запросов.
  async function upload(payload,compressed) {
    const bytes=encoder.encode(JSON.stringify(payload)), chunks=[];
    const total=Math.ceil(bytes.length/blockSize);
    check(total>=1 && total<=maxChunks);
    async function send(i) {
      const part=bytes.subarray(i*blockSize,(i+1)*blockSize);
      const hash=await log.add(encode(compressed ? await gzip(part,false) : part));
      check(hashOf(hash));
      return hash;
    }
    for (let i=0;i<total;i+=parallel) {
      const group=Array.from({length:Math.min(parallel,total-i)},(_,k)=>send(i+k));
      chunks.push(...await Promise.all(group));
    }
    return chunks;
  }
  async function download(info) {
    const decoder=new TextDecoder('utf-8',{fatal:true});
    const pieces=[];
    async function fetchPart(hash) {
      const bytes=decode(await log.read(hash));
      const part=info.gzip ? await gzip(bytes,true) : bytes;
      check(part.byteLength>0 && part.byteLength<=blockSize);
      return part;
    }
    for (let i=0;i<info.chunks.length;i+=parallel) {
      const group=await Promise.all(info.chunks.slice(i,i+parallel).map(fetchPart));
      // Разделение идёт по байтам. Буква может оказаться на границе блоков.
      for (const part of group) pieces.push(decoder.decode(part,{stream:true}));
    }
    pieces.push(decoder.decode());
    const body=JSON.parse(pieces.join(''));
    check(body && number(body.sequence) && body.sequence>0 && Array.isArray(body.rows));
    return body;
  }
  function copyRoots(roots) {
    check(Array.isArray(roots));
    return roots.map(root=>{
      if (typeof root==='string') return root;
      check(typeof root?.role==='string' && typeof root.path==='string');
      const out={role:root.role,path:root.path};
      if (root.resourceId!=null) {
        check(typeof root.resourceId==='string' || number(root.resourceId));
        out.resourceId=root.resourceId;
      }
      return out;
    });
  }
  function validate(info) {
    check(info?.version===1 && (info.previous==='' || hashOf(info.previous)) &&
      number(info.at) && number(info.count) && number(info.files) && info.files<=info.count &&
      (info.type==='baseline' || (info.type==='delta' && info.previous!=='')) &&
      typeof info.gzip==='boolean' && typeof info.partial==='boolean' &&
      (!info.partial || info.previous==='') &&
      Array.isArray(info.chunks) && info.chunks.length>0 && info.chunks.length<=maxChunks &&
      info.chunks.every(hashOf));
    copyRoots(info.roots);
    return info;
  }
  async function manifest(hash) {
    if (hash==='') return null;
    check(hashOf(hash));
    const text=new TextDecoder('utf-8',{fatal:true}).decode(decode(await log.read(hash)));
    const info=validate(JSON.parse(text));
    check(info.previous!==hash);
    return info;
  }
  function copyRow(row) {
    check(relative(row?.path) && typeof row.dir==='boolean' && (row.size===null || number(row.size)));
    if (trash) check(hashOf(row.path) && relative(row.origin) && Number.isFinite(Date.parse(row.firstSeen)) &&
      (!row.deleted || Number.isFinite(Date.parse(row.deleted))));
    const out={};
    for (const field of fields) {
      check(field==='dir' || field==='size' || typeof row[field]==='string');
      out[field]=field==='path' ? row[field].normalize('NFC') : row[field];
    }
    return Object.freeze(out);
  }
  const compare=(a,b)=>a.path<b.path ? -1 : a.path>b.path ? 1 : 0;
  const countFiles=rows=>rows.reduce((n,r)=>n+Number(!r.dir),0);
  function normalize(rows) {
    check(Array.isArray(rows));
    const result=rows.map(copyRow).sort(compare);
    for (let i=1;i<result.length;i++) check(result[i-1].path!==result[i].path);
    return result;
  }
  function delta(before,after,sequence) {
    const prev=new Map(before.map(row=>[row.path,row])),rows=[];
    for (const row of after) {
      const old=prev.get(row.path);
      if (!old || fields.some(k=>old[k]!==row[k])) rows.push(row);
      prev.delete(row.path);
    }
    return {sequence,removed:Array.from(prev.keys()),rows};
  }
  function apply(rows,body) {
    check(Array.isArray(body.removed));
    const map=new Map(rows.map(row=>[row.path,row]));
    const removed=new Set();
    for (const path of body.removed) {
      check(map.delete(path));
      removed.add(path);
    }
    for (const row of normalize(body.rows)) {
      check(!removed.has(row.path));
      map.set(row.path,row);
    }
    return Array.from(map.values()).sort(compare);
  }
  function result(hash,manifest,rows,changes,sequence) {
    check(Array.isArray(changes));
    // Не полагаемся на изменяемый массив вывода как на основу следующей дельты.
    const snapshot={hash,manifest,rows:rows.slice(),changes};
    snapshots.set(snapshot,{hash,rows,sequence,partial:!!manifest?.partial});
    return snapshot;
  }
  async function load(hash) {
    if (hash==='') return result('',null,[],[],0);
    const chain=[],seen=new Set();
    let cursor=hash;
    while (true) {
      check(hashOf(cursor) && !seen.has(cursor) && chain.length<period);
      seen.add(cursor);
      const info=await manifest(cursor);
      check(!seen.has(info.previous));
      chain.push(info);
      if (info.type==='baseline') break;
      cursor=info.previous;
    }
    let rows=[],changes=[],sequence=0;
    for (let i=chain.length-1;i>=0;i--) {
      const info=chain[i],body=await download(info);
      if (info.type==='baseline') {
        check((body.sequence===1)===(info.previous==='') && (!info.partial || i===0));
        rows=normalize(body.rows);
        check(Array.isArray(body.changes) && (info.previous!=='' || !body.changes.length));
        if (i===0) changes=body.changes;
      } else {
        check(body.sequence===sequence+1 && body.sequence%period!==0);
        const before=rows;
        rows=apply(rows,body);
        if (i===0) changes=historyDiff(before,rows);
      }
      sequence=body.sequence;
      check(rows.length===info.count && countFiles(rows)===info.files);
    }
    return result(hash,chain[0],rows,changes,sequence);
  }
  async function save(previous,rows,{partial=false,at=Date.now(),roots=[]}={}) {
    check(previous && (previous.hash==='' || hashOf(previous.hash)) &&
      typeof partial==='boolean' && number(at) && (partial || !rows?.partial));
    if (partial && previous.hash!=='') throw Error('Неполный снимок допустим только в начале истории');
    // При передаче снимка из другого экземпляра восстанавливаем подтверждённую основу.
    const prior=snapshots.get(previous) || snapshots.get(await load(previous.hash));
    check(prior.hash===previous.hash && prior.sequence<Number.MAX_SAFE_INTEGER);
    const next=normalize(rows), sequence=prior.sequence+1;
    const initial=!prior.hash || prior.partial;
    const changes=initial ? [] : historyDiff(prior.rows,next);
    check(Array.isArray(changes));
    const baseline=initial || sequence%period===0;
    const payload=baseline ? {sequence,rows:next,changes} : delta(prior.rows,next,sequence);
    const compressed=typeof CompressionStream==='function' && typeof DecompressionStream==='function';
    const stages=copyRoots(roots);
    const chunks=await upload(payload,compressed);
    const info=validate({previous:prior.hash,at,version:1,chunks,type:baseline?'baseline':'delta',
      count:next.length,files:countFiles(next),roots:stages,gzip:compressed,partial});
    const hash=await log.add(encode(encoder.encode(JSON.stringify(info))));
    check(hashOf(hash) && hash!==prior.hash);
    // Единственная операция публикации. При конфликте повторного сохранения нет.
    check(await log.commit(prior.hash,hash)===hash);
    return result(hash,info,next,changes,sequence);
  }
  return {load,save,manifest};
}

// Вызывается отдельно по запросу пользователя. Корзина общая для всего личного
// Диска. До разбора свойств и подсчёта результатов отбираем только свои пути.
async function collectTrash(api,current=()=>true,onProgress=()=>{}) {
  const disk=window.CPDisk, subtle=window.crypto?.subtle, catalog=api.catalog;
  const roles=['archive','source','approval','retouch','review','site'];
  const limit=200, maxTotal=100000;
  const fields=['_embedded.offset','_embedded.limit','_embedded.total',
    ...['path','origin_path','type','resource_id','size','created','modified','md5','sha256','deleted']
      .map(k=>'_embedded.items.'+k)].join(',');
  const nfc=s=>s.normalize('NFC');
  const safe=s=>s && s!=='.' && s!=='..' && !/[\\/\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s) &&
    !/%(?:00|25|2e|2f|3a|5c)/i.test(s);
  const service=s=>/^(?:\..*|Thumbs\.db|desktop\.ini|__MACOSX|_contentpulse(?:\.json)?)$/i.test(s);
  const restricted='Корзина доступна только для личного Диска с шестью разделами 00–05';
  const problem='Не удалось проверить полный список Корзины. Повторите проверку.';
  function ensure(ok,why=problem) {if (!ok) throw Error(why);}
  ensure(!api.demoPreview && typeof disk?.bg==='function' && typeof disk.rawGet==='function' &&
    typeof subtle?.digest==='function' && typeof catalog==='string' && catalog.startsWith('disk:/') &&
    Array.isArray(api.roots) && api.roots.length===6,restricted);
  const root=nfc(catalog).replace(/\/$/,'');
  ensure(root.length>6 && root.slice(6).split('/').every(safe),restricted);
  const prefix=root+'/', stages=new Set(), ids=new Set();
  for (const r of api.roots) {
    const i=roles.indexOf(r?.role);
    ensure(i>=0 && typeof r.path==='string' && nfc(r.path).startsWith(prefix),restricted);
    const name=nfc(r.path).slice(prefix.length);
    ensure(safe(name) && /^0([0-5])(?:[_ .-]|$)/.exec(name)?.[1]===String(i) &&
      !stages.has(name) && !ids.has(i),restricted);
    stages.add(name);ids.add(i);
  }
  const identity=()=>JSON.stringify(api.roots?.map(r=>[r?.role,r?.path,r?.resourceId]));
  const original=identity();
  function check() {
    if (!current() || !api.current() || window.CPDisk!==disk || api.catalog!==catalog || identity()!==original)
      throw Object.assign(Error('Проверка Корзины остановлена'),{name:'AbortError'});
  }
  async function page(offset) {
    let response;
    try {
      response=await disk.bg(3,async()=>{
        check();
        let timer;
        try {
          return await Promise.race([
            disk.rawGet('/trash/resources',{path:'/',limit,offset,fields}),
            new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(problem)),30000);})
          ]);
        } finally {clearTimeout(timer);}
      });
    } catch {check();throw Error(problem);}
    check();
    ensure(response?.status===200 && typeof response.text==='string' && response.text.length<=4000000);
    let body;
    try {body=JSON.parse(response.text);} catch {throw Error(problem);}
    const part=body?._embedded;
    ensure(part && !body.error && !body.partial && !part.error && !part.partial && !part.truncated &&
      (body.path===undefined || body.path==='trash:/') && part.offset===offset &&
      Number.isSafeInteger(part.total) && part.total>=offset && part.total<=maxTotal &&
      Array.isArray(part.items));
    const width=part.limit===undefined?limit:part.limit;
    ensure(Number.isSafeInteger(width) && width>0 && width<=limit &&
      part.items.length===Math.min(width,part.total-offset));
    return part;
  }
  const encoder=new TextEncoder();
  async function digest(values) {
    const bytes=await subtle.digest('SHA-256',encoder.encode(JSON.stringify(values)));
    check();
    return [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');
  }
  function date(value) {
    if (typeof value!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
        !Number.isFinite(Date.parse(value)) || new Date(value.slice(0,10)).toISOString().slice(0,10)!==value.slice(0,10)) return '';
    return value;
  }
  function hash(value,n) {
    if (value==null || value==='') return '';
    ensure(typeof value==='string' && value.length===n && /^[a-f0-9]+$/i.test(value));
    return value.toLowerCase();
  }
  function article(parts) {
    let shoot='';
    for (const raw of parts.slice(1)) {
      const name=raw.replace(/^(?:!|\d{1,2})_(?=\D)/,'').replace(/\s*\+\s*$/,'').trim();
      if (/^(?:(?:19|20)\d\d[-._]\d\d?[-._]\d\d?|\d\d?[.-]\d\d?[.-](?:\d{4}|\d\d))(?!\d)/.test(name)) {
        if (!shoot && /[a-zа-яё]/i.test(name)) shoot=name;
        continue;
      }
      if (/^(?:IMG|DSC|DSCF|DSCN|ПустоеИмя)[_ -]/i.test(name)) continue;
      const code=api.parse?.(shoot,name)?.code;
      if ((typeof code==='string' || Number.isSafeInteger(code)) && /^[\p{L}\d._-]{1,80}$/u.test(String(code))) return String(code);
      const fallback=/^(?:[a-zа-яё]{1,3}\d{0,2}[_ -])?(\d{4,7})(?!\d)/i.exec(name);
      if (fallback) return fallback[1];
    }
    return '';
  }
  const seen=new Set(), rows=[];
  let total,offset=0,pages=0;
  do {
    check();
    ensure(++pages<=1000);
    const part=await page(offset);
    if (total===undefined) total=part.total;
    ensure(part.total===total);
    for (const x of part.items) {
      ensure(typeof x?.path==='string' && /^trash:\/[^/\x00-\x1f]+$/.test(x.path) &&
        x.path!=='trash:/.' && x.path!=='trash:/..' &&
        !seen.has(x.path) && (x.type==='dir' || x.type==='file'));
      seen.add(x.path);
      if (typeof x.origin_path!=='string') continue;
      const origin=nfc(x.origin_path);
      if (!origin.startsWith(prefix)) continue;
      const path=origin.slice(prefix.length), parts=path.split('/');
      if (parts.length<2 || !stages.has(parts[0]) || !parts.every(safe) || parts.some(service)) continue;
      const dir=x.type==='dir', size=dir || x.size==null?null:x.size;
      const id=x.resource_id??'';
      ensure((typeof id==='string' || Number.isSafeInteger(id)) && /^[\w.:-]{0,512}$/.test(String(id)) &&
        (size===null || (Number.isSafeInteger(size) && size>=0)));
      const deleted=date(x.deleted);
      const trashId=await digest([x.path,origin,String(id),deleted]);
      rows.push({path,dir,id:String(id),sha256:hash(x.sha256,64),md5:hash(x.md5,32),size,
        created:date(x.created),modified:date(x.modified),code:article(parts),deleted,trashId});
    }
    offset+=part.items.length;
    check();
    onProgress(rows.length);
    check();
  } while (offset<total);
  return rows;
}

// Список наблюдений только дополняется. Очистка корзины и восстановление
// файла не стирают факт, что этот объект когда-то был в ней замечен.
async function appendTrash(source,items,valid,at=Date.now()) {
  const check=()=>{if (!valid()) throw Error('Журнал недоступен');};
  const guard=Object.fromEntries(['read','add','commit'].map(k=>[k,async (...args)=>{
    check();
    const result=await source[k](...args);
    check();return result;
  }]));
  check();
  const store=historyStore(guard,{trash:true});
  const hash=await source.head();
  check();
  const prior=await store.load(hash);
  check();
  if (!items) return prior;
  if (!Array.isArray(items) || items.partial) throw Error('Неполная проверка');
  const seen=new Map(prior.rows.map(r=>[r.path,r]));
  const firstSeen=new Date(at).toISOString();
  for (const {path,trashId,...other} of items) {
    const row=seen.get(trashId);
    if (row && (row.origin!==path || row.dir!==other.dir || row.id!==other.id)) throw Error('Неоднозначная запись');
    if (!row) seen.set(trashId,{...other,origin:path,path:trashId,firstSeen});
  }
  if (seen.size===prior.rows.length) return prior;
  const result=await store.save(prior,[...seen.values()],{at});
  check();
  return result;
}

function trashView({host,log,api,esc,when,fmt,demo,active,linked}) {
  host.innerHTML=`<details class="hv-bin"><summary>Что попадало в Корзину</summary>
    <p>Здесь собраны объекты, которые Диск показал в Корзине с прежним путём в 00–05 этого каталога.
    Вложенные файлы удалённой папки отдельно не перечисляются. Объект могли восстановить или удалить окончательно.</p>
    <div class="hv-filters"><button data-bin="scan">Сверить с Корзиной</button>
    <button data-bin="stop" hidden>Остановить</button><button data-bin="load">Прочитать журнал</button>
    <input data-bin="query" type="search" aria-label="Поиск по истории Корзины" placeholder="Артикул или прежний путь">
    <span data-bin="status" role="status"></span></div>
    <div data-bin="message" hidden class="notice"></div>
    <div data-bin="result" hidden><div class="hv-table"><table aria-label="Объекты, замеченные в Корзине">
    <thead><tr><th>Впервые видели, МСК</th><th>Артикул</th><th>Прежний путь</th><th>В Корзину, МСК</th></tr></thead>
    <tbody data-bin="rows"></tbody></table></div>
    <div class="hv-pages"><button data-bin="back">Назад</button><span data-bin="page"></span>
    <button data-bin="next">Дальше</button></div></div>
    <p>Кнопка «Сверить с Корзиной» читает её верхний уровень. В облаке останутся только совпадения из 00–05.
    Прочерк означает, что дата удаления неизвестна. Отсутствие записи ничего не говорит об удалении.</p></details>`;
  const $=key=>host.querySelector('[data-bin="'+key+'"]');
  const details=host.querySelector('details');
  let closed=false,busy=false,cancel=false,loaded=false,page=0,rows=[],summary='';
  const valid=()=>!closed && active() && linked() && !cancel;
  const message=s=>{ $('message').textContent=s;$('message').hidden=!s; };
  function render() {
    const q=$('query').value.toLocaleLowerCase().normalize('NFC').trim();
    const list=rows.filter(x=>!q || [x.origin,x.code].some(s=>s.toLocaleLowerCase().normalize('NFC').includes(q)));
    const from=page*40;
    $('rows').innerHTML=list.slice(from,from+40).map(x=>
      '<tr><td>'+when(Date.parse(x.firstSeen))+'</td><td>'+esc(x.code || '—')+'</td><td>'+
      esc(x.origin)+'<small>'+(x.dir?'Папка':'Файл')+'</small></td><td>'+when(Date.parse(x.deleted))+'</td></tr>').join('');
    $('result').hidden=!list.length;
    $('back').disabled=page===0;
    $('next').disabled=from+40>=list.length;
    $('page').textContent=(from+1)+'–'+Math.min(from+40,list.length)+' из '+fmt(list.length);
    if (!busy) $('status').textContent=summary+(loaded?'В журнале · '+fmt(rows.length)+(q?'   Найдено · '+fmt(list.length):''):'');
  }
  function checkLink() {
    if (closed) return;
    if (!linked()) {
      if (busy) cancel=true;
      rows=[];loaded=false;summary='';$('query').value='';$('status').textContent='';
      render();
    }
    $('scan').disabled=$('load').disabled=busy || !linked();
    $('query').disabled=!linked();
    $('stop').hidden=!busy;
    $('stop').disabled=cancel;
    if (details.open && linked() && !loaded && !busy && !$('message').textContent) void run(false);
  }
  async function run(scan) {
    if (busy || closed || !linked()) return;
    busy=true;cancel=false;
    message('');checkLink();
    $('status').textContent=scan?'Сверяю с Корзиной…':'Читаю журнал…';
    try {
      let next=[],items;
      if (demo) {
        next=[{origin:'03_РЕТУШЬ/2026-12-22_MK_ОПТИКА/074029_01.jpg',code:'074029',
          dir:false,firstSeen:new Date().toISOString(),deleted:''}];
      } else {
        const source=await log.trashHistory();
        if (!source || !valid()) throw Error();
        if (scan) items=await collectTrash(api,valid,n=>{
          if (valid()) $('status').textContent='Совпадений с каталогом · '+fmt(n);
        });
        if (!valid()) throw Error();
        next=(await appendTrash(source,items,valid)).rows;
      }
      if (!valid()) throw Error();
      rows=next.slice().sort((a,b)=>Date.parse(b.firstSeen)-Date.parse(a.firstSeen) || a.origin.localeCompare(b.origin));
      loaded=true;page=0;summary=demo?'Демо · ':scan?'Сейчас в Корзине · '+fmt(items.length)+'   ':'';
    } catch (e) {
      if (!closed) message(cancel?'Проверка остановлена. Обновите журнал.':e?.status===409?
        'Журнал обновился в другом окне. Повторите проверку.':'Не удалось проверить данные Корзины. Повторите позже.');
    } finally {
      busy=false;cancel=false;
      if (!closed) {checkLink();render();}
    }
  }
  $('scan').onclick=()=>run(true);
  $('load').onclick=()=>run(false);
  $('stop').onclick=()=>{cancel=true;$('stop').disabled=true;};
  $('query').oninput=()=>{page=0;render();};
  $('back').onclick=()=>{page--;render();};
  $('next').onclick=()=>{page++;render();};
  details.ontoggle=checkLink;
  checkLink();
  return {checkLink,close(){closed=true;cancel=true;rows=[];details.ontoggle=null;host.replaceChildren();}};
}

// Вкладка читает только журнал. К каталогу обращаемся при явной сверке
// или по таймеру, включённому на эту сессию. Частичный срез живёт отдельно.
function makeHistoryView({host,api,log,esc}) {
  const demo=!!api.demoPreview, catalog=api.catalog, interval=6*60*60*1000, perPage=50;
  const viewer=log?.readOnly===true;
  const kinds={missing:'Не найдены',moved:'Перемещения',changed:'Новые версии',replaced:'Замены',new:'Добавлено'};
  const labels={missing:'Не найдено',moved:'Перемещение',changed:'Новая версия',replaced:'Замена',new:'Добавлено'};
  const fmt=n=>n.toLocaleString('ru-RU');
  const date=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',
    year:'numeric',hour:'2-digit',minute:'2-digit'});
  const when=ms=>Number.isFinite(ms) ? date.format(ms) : '—';
  const norm=s=>s.normalize('NFC').toLowerCase();
  const $=key=>host.querySelector('[data-hv="'+key+'"]');
  let closed=false,busy=false,started=false,timer,due=0,editing=false,stopping=false;
  let snapshot,chain=[],index=0,partial=false,seedAvailable=!!log?.seed;
  let mode='changes',filter='',page=0,matches=[],demoData;
  const active=()=>!closed && api.current() && catalog===api.catalog && viewer===(log?.readOnly===true);
  const linked=()=>active() && (demo || log?.connected());
  const writable=()=>!viewer && linked();
  function check() {if (stopping || !linked()) throw Error('Сверка остановлена');}
  // Остановить передачу оставшихся блоков и публикацию, если вкладка закрылась
  // или пользователь сменился между чтением каталога и записью журнала.
  const guard=source=>Object.fromEntries(['read','add','commit'].map(k=>[k,async (...args)=>{
    check();
    if (k!=='read' && !writable()) throw Error('Журнал доступен только для просмотра');
    const result=await source[k](...args);
    check();
    return result;
  }]));
  const store=demo?null:historyStore(guard(log));
  host.innerHTML=`
    <div class="hv-actions">
      <button data-hv="scan">Сверить 00–05</button>
      <button data-hv="stop" hidden>Остановить</button>
      <button data-hv="refresh">Обновить журнал</button>
      <label data-hv="timer"><input data-hv="auto" type="checkbox"> Каждые 6 часов в этой вкладке</label>
      <span data-hv="progress" role="status"></span>
    </div>
    <p class="hv-note">${demo?'Демо · вымышленные файлы. Сверки хранятся до закрытия.':
      viewer?'Здесь можно смотреть сохранённые снимки и изменения между ними. «Обновить журнал» загрузит последние данные.':
      'Сверка читает списки папок и файлов. В журнале сохраняются пути и свойства файлов. Содержимое файлов не скачивается.'}</p>
    <div class="notice" role="alert" data-hv="error" hidden></div>
    <div data-hv="trash"></div>
    <div data-hv="body" hidden>
      <div class="hv-heading">
        <div><h2 data-hv="date"></h2><p data-hv="caption"></p></div>
        <div class="hv-nav">
          <button data-hv="seed" hidden>Первый срез</button>
          <button data-hv="earlier">← Раньше</button><button data-hv="later">Позже →</button>
          <button data-hv="latest">К последнему</button>
        </div>
      </div>
      <p data-hv="explain"></p>
      <div data-hv="badges" class="hv-badges"></div>
      <div class="hv-filters">
        <div class="modes" role="group" aria-label="Сведения о снимке">
          <button data-hv="changes">Изменения</button><button data-hv="all">Состав</button>
        </div>
        <select data-hv="type" aria-label="Что показать"><option value="">Файлы и папки</option>
          <option value="files">Только файлы</option><option value="dirs">Только папки</option></select>
        <input data-hv="search" type="search" aria-label="Поиск по артикулу или пути" placeholder="Артикул, путь, ID или хеш">
        <span data-hv="found"></span>
      </div>
      <div class="hv-table"><table aria-label="История файлов и папок">
        <thead><tr><th>Событие</th><th>Артикул</th><th>Папка или файл</th><th>Изменено, МСК</th></tr></thead>
        <tbody data-hv="rows"></tbody></table>
        <div data-hv="empty" hidden></div>
      </div>
      <div class="hv-pages" data-hv="pages"><button data-hv="prev">Назад</button>
        <span data-hv="range"></span><button data-hv="next">Дальше</button></div>
      <footer>Время снимка показывает, когда прошла сверка. Точное время перемещения неизвестно.
      «Не найдено» означает, что объект не удалось сопоставить в двух полных снимках. Он мог сменить имя или путь.
      Перемещение определяется по уникальному идентификатору, новая версия — по изменению контрольной суммы.</footer>
    </div>`;
  $('scan').hidden=$('timer').hidden=$('auto').hidden=$('trash').hidden=viewer;
  const bin=!viewer && typeof trashView==='function' && (demo || api.catalog.startsWith('disk:/'))?
    trashView({host:$('trash'),log,api,esc,when,fmt,demo,active,linked:writable}):null;
  function message(text='') {
    $('error').textContent=text;
    $('error').hidden=!text;
  }
  function controls() {
    const enabled=linked(), blocked=busy || !enabled;
    bin?.checkLink();
    $('refresh').disabled=blocked;
    $('scan').disabled=viewer || blocked;
    $('auto').disabled=viewer || !enabled;
    $('stop').hidden=viewer || !editing;
    $('stop').disabled=viewer || stopping;
    $('earlier').disabled=blocked || partial || !snapshot?.manifest?.previous;
    $('later').disabled=blocked || partial || !index;
    $('latest').disabled=blocked || !chain.length || (!partial && !index);
    $('seed').hidden=!seedAvailable || partial;
    $('seed').disabled=blocked;
  }
  function reset() {
    clearTimeout(timer);
    due=0;
    if (busy) stopping=true;
    $('auto').checked=false;
    $('body').hidden=true;
    $('progress').textContent='';
    $('rows').innerHTML=$('badges').innerHTML='';
    $('date').textContent=$('caption').textContent=$('explain').textContent='';
    $('search').value=$('type').value='';
    snapshot=null;matches=[];chain=[];partial=false;index=0;started=false;
    message('Подключите журнал');
    controls();
  }
  function attributes(row,label) {
    if (!row) return '';
    const fields=[['ID',row.id],['Создано, МСК',row.created?when(Date.parse(row.created)):''],
      ['Размер в байтах',row.size!=null?fmt(row.size):''],['SHA-256',row.sha256],['MD5',row.md5]];
    const text=fields.filter(([,v])=>v).map(([k,v])=>'<div>'+k+' · '+esc(v)+'</div>').join('');
    return text?'<details class="hv-props"><summary>'+label+'</summary>'+text+'</details>':'';
  }
  function line(entry) {
    const {before,after,kind}=entry, row=after || before;
    const title=kind?labels[kind]:row.dir?'Папка':'Файл';
    const location=p=>{
      const cut=p.lastIndexOf('/')+1;
      return '<span class="hv-path">'+esc(p.slice(0,cut))+'</span><b>'+esc(p.slice(cut))+'</b>';
    };
    const old=before && after && before.path!==after.path ? '<small>Было · '+esc(before.path)+'</small>' : '';
    const code=before?.code && after?.code && before.code!==after.code ?
      esc(before.code)+' → '+esc(after.code) : esc(row.code || before?.code || '—');
    const info=kind==='changed' ? 'Содержимое изменилось' : kind==='replaced' ?
      'На прежнем пути другой объект' : kind==='missing' ? 'Последний известный путь' : '';
    return '<tr><td><span class="hv-event hv-'+(kind || 'entry')+'">'+title+'</span>'+
      (kind?'<small>'+(row.dir?'Папка':'Файл')+'</small>':'')+'</td><td>'+code+'</td><td>'+
      location(row.path)+old+(info?'<small>'+info+'</small>':'')+attributes(row,'Свойства')+
      (before && after?attributes(before,'До изменения'):'')+'</td><td>'+when(Date.parse(row.modified))+'</td></tr>';
  }
  function renderPage() {
    if (!snapshot) return;
    const start=page*perPage,end=Math.min(start+perPage,matches.length);
    $('rows').innerHTML=matches.slice(start,end).map(item=>line(mode==='all'?{after:item}:item)).join('');
    $('found').textContent='Строк · '+fmt(matches.length);
    $('empty').hidden=!!matches.length;
    $('empty').textContent=mode==='changes' && !snapshot.changes.length ?
      'Между этими снимками изменений не найдено.' : 'По этому запросу ничего не найдено.';
    $('pages').hidden=matches.length<=perPage;
    $('range').textContent=fmt(start+1)+'–'+fmt(end)+' из '+fmt(matches.length);
    $('prev').disabled=!page;
    $('next').disabled=end===matches.length;
  }
  function search() {
    if (!snapshot) return;
    const q=norm($('search').value.trim()),type=$('type').value;
    const match=r=>r && (!q || [r.code,r.path,r.id,r.sha256,r.md5].some(v=>v && norm(String(v)).includes(q)));
    const all=mode==='all';
    matches=(all?snapshot.rows:snapshot.changes).filter(x=>{
      const row=all?x:x.after || x.before;
      if (type && row.dir!==(type==='dirs')) return false;
      return all?match(x):(!filter || filter===x.kind) && (match(x.before) || match(x.after));
    });
    page=0;
    renderPage();
  }
  function choose(next,kind='') {
    if (!snapshot) return;
    mode=next;filter=kind;
    for (const key of ['changes','all']) $(key).setAttribute('aria-pressed',mode===key);
    for (const button of $('badges').querySelectorAll('button'))
      button.setAttribute('aria-pressed',mode==='changes' && button.dataset.kind===kind);
    search();
  }
  function display(next,historical=false) {
    const m=next.manifest;
    if (!m) {
      snapshot=null;matches=[];
      $('body').hidden=true;
      $('progress').textContent=viewer?'Снимков пока нет. Когда владелец сохранит первый снимок, нажмите «Обновить журнал».':
        'Снимков пока нет. Нажмите «Сверить 00–05».';
      return;
    }
    if (historical && !m.partial) throw Error('Не удалось проверить срез');
    const compare=!!m.previous && !m.partial;
    const counts=Object.fromEntries(Object.keys(kinds).map(k=>[k,0]));
    if (compare) for (const x of next.changes) {
      if (!Object.hasOwn(kinds,x.kind) || !(x.after || x.before)?.path) throw Error('Неизвестное изменение');
      counts[x.kind]++;
    }
    snapshot=next;partial=historical;
    $('body').hidden=false;
    $('date').textContent=(m.partial?'Частичный срез':index?'Снимок':'Последний снимок')+' · '+when(m.at)+' МСК';
    $('caption').textContent='Файлы · '+fmt(m.files)+'     Папки · '+fmt(m.count-m.files);
    $('explain').textContent=m.partial?'В срезе только папки и имена непустых медиафайлов. Этот срез не участвует в сравнении.'+
      (viewer?'':' Для отслеживания изменений нажмите «Сверить 00–05».'):
      compare?'Изменения с предыдущей полной сверки. Один файл может одновременно сменить путь и версию.':
      'Первый полный снимок. После следующей сверки здесь появятся изменения.';
    $('explain').className=m.partial?'notice':'';
    $('changes').disabled=!compare;
    $('changes').textContent='Изменения'+(compare?' · '+fmt(next.changes.length):'');
    $('all').textContent='Состав · '+fmt(m.count);
    $('badges').hidden=!compare;
    $('badges').innerHTML=compare ? Object.keys(kinds).map(k=>
      '<button class="hv-'+k+'" data-kind="'+k+'"><span>'+kinds[k]+'</span><strong>'+fmt(counts[k])+'</strong></button>').join(''):'';
    choose(compare?'changes':'all');
  }
  async function seed() {
    if (!log?.seed) return false;
    const source=await log.seed();
    check();
    const hash=source && await source.head();
    check();
    if (!hash) return seedAvailable=false;
    const next=await historyStore(guard(source)).load(hash);
    check();
    display(next,true);
    return true;
  }
  async function loadLatest() {
    if (demo) {
      demoData ||= historyExample();
      chain=demoData.map(s=>s.hash);index=0;
      display(demoData[0]);
      return;
    }
    const hash=await log.head();
    check();
    if (!hash && await seed()) {chain=[];index=0;return;}
    const next=await store.load(hash);
    check();
    chain=hash?[hash]:[];index=0;
    display(next);
  }
  async function navigate(i) {
    const hash=chain[i] || snapshot?.manifest.previous;
    if (!hash || i<0 || (i===chain.length && chain.includes(hash))) throw Error('Не удалось открыть снимок');
    const next=demo?demoData[i]:await store.load(hash);
    check();
    chain[i]=hash;index=i;
    display(next);
  }
  async function scan() {
    if (!writable()) return;
    if (demo) {
      demoData ||= historyExample();
      const last=demoData[0];
      demoData.unshift({...last,hash:String(demoData.length+1),changes:[],
        manifest:{...last.manifest,previous:last.hash,at:Date.now()}});
      return loadLatest();
    }
    const hash=await log.head();
    check();
    // Предыдущий снимок определяет основной журнал, даже если на экране
    // открыт его ранний снимок или отдельный неполный срез.
    const prior=!partial && snapshot?.hash===hash?snapshot:await store.load(hash);
    check();
    editing=true;
    controls();
    $('progress').textContent='Жду список папок 00–05 в очереди Диска…';
    let update=0;
    const rows=await historyScan(api,()=>writable() && !stopping,(folders,files)=>{
      if (Date.now()<update) return;
      update=Date.now()+150;
      $('progress').textContent='Прочитано папок · '+fmt(folders)+'   Файлов · '+fmt(files);
    });
    check();
    editing=false;
    controls();
    $('progress').textContent='Сохраняю снимок в журнале…';
    const roots=rows.filter(x=>x.dir && !x.path.includes('/')).map(x=>x.path);
    const next=await store.save(prior,rows,{roots});
    check();
    chain=[next.hash];index=0;
    display(next);
  }
  function schedule(restart=false) {
    clearTimeout(timer);
    if (!writable() || !$('auto').checked) {due=0;return;}
    // Просмотр предыдущих снимков не сдвигает следующую сверку.
    const now=Date.now();
    if (!due || restart) due=now+interval;
    timer=setTimeout(()=>{
      if (!busy && writable() && $('auto').checked) return run(scan);
    },Math.max(0,due-now));
  }
  async function run(task) {
    if (closed || (task===scan && viewer)) return;
    if (!linked()) {reset();return;}
    if (busy) return;
    busy=started=true;
    message();
    $('progress').textContent=task===scan?'Готовлю сверку…':'Читаю журнал…';
    controls();
    try {
      await task();
      check();
      if (snapshot) $('progress').textContent=task===scan?'Сверка завершена':'';
    } catch (e) {
      if (closed) return;
      $('progress').textContent='';
      const error=stopping?'Сверка остановлена. Снимок не сохранён.':e?.status===409?
        'В журнале уже есть более свежая сверка. Обновите журнал.':task===scan?
        'Сверку не удалось подтвердить. Обновите журнал и повторите проверку.':
        'Не удалось прочитать снимок. Обновите журнал.';
      message(error+(snapshot?' На экране остались данные прежнего снимка.':''));
    } finally {
      busy=editing=stopping=false;
      if (!closed) {
        if (!linked()) reset();
        else {controls();schedule(task===scan);}
      }
    }
  }
  const refresh=()=>run(loadLatest);
  $('refresh').onclick=refresh;
  $('scan').onclick=()=>run(scan);
  $('auto').checked=false;
  $('auto').onchange=()=>{if (!writable()) $('auto').checked=false;schedule(true);};
  $('stop').onclick=()=>{stopping=true;controls();};
  $('earlier').onclick=()=>run(()=>navigate(index+1));
  $('later').onclick=()=>run(()=>navigate(index-1));
  $('latest').onclick=refresh;
  $('seed').onclick=()=>run(async()=>{if (!await seed()) message('Первый частичный срез пока недоступен.');});
  $('all').onclick=()=>choose('all');
  $('changes').onclick=()=>choose('changes');
  $('badges').onclick=e=>{
    const kind=e.target.closest('button')?.dataset.kind;
    if (kind) choose('changes',filter===kind?'':kind);
  };
  $('search').oninput=search;
  $('type').onchange=search;
  $('prev').onclick=()=>{page--;renderPage();};
  $('next').onclick=()=>{page++;renderPage();};
  function show() {
    if (closed) return;
    host.hidden=false;
    if (!started || !linked()) return refresh();
  }
  function hide() {if (!closed) host.hidden=true;}
  function close() {
    if (closed) return;
    closed=true;
    clearTimeout(timer);
    bin?.close();
    snapshot=demoData=null;matches=[];chain=[];
    host.innerHTML='';
    host.hidden=true;
  }
  return {show,hide,close,refresh,maintaining:()=>!closed && (busy || (writable() && $('auto').checked))};
}

// Две демонстрационные сверки с пятью разными событиями. Не обращаются к журналу.
function historyExample() {
  const now=Date.now(),first=now-24*3600000;
  function build(at,previous) {
    const rows=[], dir=path=>rows.push({path,dir:true,code:'',id:path});
    for (const name of ['00_АРХИВ','01_ИСХОДНИКИ','02_СОГЛАСОВАНИЕ','03_РЕТУШЬ','04_ПРОВЕРКА','05_САЙТ']) dir(name);
    const shoot='2026-12-22_MK_ОПТИКА';
    for (const path of ['03_РЕТУШЬ/'+shoot,'04_ПРОВЕРКА/'+shoot,'05_САЙТ/'+shoot]) dir(path);
    function file(stage,code,id=code,digit='1') {
      rows.push({path:stage+'/'+shoot+'/'+code+'_01.jpg',code,id,dir:false,sha256:digit.repeat(64),modified:new Date(at).toISOString()});
    }
    file(previous?'04_ПРОВЕРКА':'03_РЕТУШЬ','074025');
    file('04_ПРОВЕРКА','074026','074026',previous?'2':'1');
    file('05_САЙТ','074027',previous?'copy':'original');
    if (previous) file('05_САЙТ','074028');
    else file('03_РЕТУШЬ','074029');
    const manifest={at,count:rows.length,files:4,previous:previous?.hash || '',partial:false};
    return {hash:previous?'2':'1',rows,manifest,changes:previous?historyDiff(previous.rows,rows):[]};
  }
  const baseline=build(first);
  return [build(now,baseline),baseline];
}

// Идентичность решения задают обе съёмки и весь состав сравниваемых папок.
// Перенос в «Готово» внутри того же этапа сам по себе не меняет решение.
async function reviewEvidence(api,c,photos) {
  async function side(refs) {
    const found=new Map();
    let partial=false;
    for (const ref of refs) {
      const images=await photos.list(ref);
      if (images.partial || !images.length) partial=true;
      for (const image of images) found.set(image.path,{...image});
    }
    const files=[...found.values()].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
    return {files,partial};
  }
  const [a,b]=await Promise.all([side(c.left),side(c.right)]);
  const left=a.files,right=b.files;
  const partial=a.partial || b.partial || left.length>80 || right.length>80;
  const version=file=>photoMatch(file,file).kind==='exact' && (file.sha256 || file.md5)?.trim().toLowerCase();
  const stable=files=>files.map(f=>{
    const root=api.roots.find(r=>f.path.startsWith(r.path+'/'));
    if (!root || !['retouch','site'].includes(root.role)) throw Error('Неизвестная папка');
    const parts=f.path.slice(root.path.length+1).split('/');
    if (readyName(parts[0])) parts.shift();
    return [root.path,parts.join('/'),version(f)];
  }).sort((a,b)=>a[1]<b[1]?-1:a[1]>b[1]?1:0);
  let key='';
  if (!partial && left.length && right.length && left.every(version) && right.every(version) && window.crypto?.subtle) {
    const raw=JSON.stringify([c.code,c.shoot,c.other,stable(left),stable(right)]);
    const digest=await window.crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw));
    key=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  }
  return {left:left.slice(0,80),right:right.slice(0,80),partial,key};
}

function createReview({host,historyHost,tools,reader,esc,changed}) {
  const api=reader.api,demo=!!api.demoPreview;
  // Эта сверка живёт вместе с текущим чтением каталога. Здесь остаются
  // только сведения о файлах, сравнения и выбор пользователя в этой вкладке.
  const photos=reviewPhotos(api,{metadataOnly:true});
  let ready=false,closed=false,mode='',allow=()=>true,log,history,loading=false,cases,overlay=null;
  let section='all',selected,shown=[],revision=0,display,previewSource,batchSource;
  let saving=false,working=false,progress='',problem='',hint='',note='',pending=0;
  let task=0,paintId,lastCard='',lastFilters='',savingSource;
  const buttons=new WeakMap();
  const alive=()=>!closed && api.current();
  const visible=()=>alive() && mode==='review';
  const readOnly=()=>log?.readOnly===true;
  const canEnable=()=>!demo && !readOnly() && log?.connected() && log.canEnableView?.()===true;
  let historyAccess='',opening=true;
  function checkAccess(reset=false) {
    const access=readOnly()?'viewer':log?.connected()?'owner':'local';
    if (history && (reset || access!==historyAccess)) {
      history.close();
      history=null;
    }
    historyAccess=access;
  }
  const $=s=>host.querySelector(s),t=s=>tools.querySelector(s);
  const title=c=>c.kind==='none'?'В 05 не найден':c.other || c.right[0]?.originalShoot || 'Без названия съёмки';
  const decided=c=>c.choice==='same' || c.choice==='different';
  const kinds=c=>c.types || (c.types=shootKindPair(c));
  const reason=c=>c.reason==='shootKind'?'Другой тип съёмки':kinds(c).reason;
  const decision=c=>c.choice==='different' && c.reason==='shootKind'?'shootKind':c.choice;
  function applyDecision(c) {
    const record=c.key && !c.stale ? log.get(c.key) : null;
    c.choice=record?.choice || null;
    c.reason=record?.reason || '';
  }
  const filters={
    all:['Все',()=>true],
    ready:['03 · Готово',c=>c.ready],
    candidate:['К проверке',c=>c.right.length && (!decided(c) || c.conflict)],
    types:['Другой тип съёмки',c=>c.right.length && !!reason(c)],
    absent:['Не найдены в 05',c=>!c.right.length],
    exact:['Совпали',c=>c.exact && !reason(c)],
    saved:['С решением',decided]
  };
  tools.innerHTML=`<span data-rv-status role="status">Открываю журнал…</span>
    <div><button data-rv-share hidden>Добавить личные решения в общий журнал</button>
    <button data-rv-enable hidden>Открыть просмотр для аккаунта</button>
    <button data-rv-sync hidden>Обновить решения</button>
    <button data-rv-connect hidden>Подключить журнал</button>
    <input data-rv-file type="file" accept=".json,application/json" hidden></div>`;
  host.innerHTML=`<div class="rv-bar"><div data-filters></div>
    <button data-batch hidden>Сравнить кадры</button></div>
    <div data-rv-progress role="status"></div><div class="notice" data-rv-problem hidden></div>
    <div class="rv-grid"><div class="rv-queue"><div class="rv-head"></div><div data-queue></div></div>
    <div class="rv-card"></div></div>
    <footer>Сравниваем артикулы из ретуши, включая «Готово», с папками 05. Один артикул может иметь несколько вариантов.
    Сначала проверяем контрольные суммы файлов. Для разных файлов сравниваем превью по pHash и dHash.
    Совпадение кадров само по себе не подтверждает сдачу. Файлы на Диске остаются на месте.</footer>`;
  const status=()=>{
    const viewer=readOnly(),connect=t('[data-rv-connect]'),enable=t('[data-rv-enable]');
    t('[data-rv-status]').textContent=opening && !hint?'Открываю журнал…':viewer && hint ? log.status()+' · '+hint :
      hint || log?.status() || 'Открываю журнал…';
    connect.hidden=demo || opening || !log || (log.connected() && !viewer);
    connect.textContent=viewer?'Доступ к записи':'Подключить журнал';
    enable.hidden=opening || !canEnable() || log?.viewChecked===true;
    enable.textContent=log?.viewEnabled?'Проверить просмотр для аккаунта':'Открыть просмотр для аккаунта';
    enable.disabled=saving || enable.hidden;
    const share=t('[data-rv-share]');
    const pending=log?.connected() && !viewer ? log.localPending?.() : 0;
    share.hidden=demo || opening || !pending;
    share.disabled=saving || share.hidden;
    if(pending) share.textContent='Добавить личные решения в общий журнал · '+pending;
    t('[data-rv-sync]').hidden=demo || opening || !log || mode!=='review';
    t('[data-rv-sync]').disabled=t('[data-rv-connect]').disabled=saving;
  };
  function update() {
    if (!alive() || !log) return;
    if (cases) {
      for (const c of cases) {
        applyDecision(c);
        delete c.conflict;
      }
      // Проверяем все притязания на один и тот же артикул до изменения сводки.
      const any=!pending && cases.some(c=>c.choice==='same');
      overlay=any?reviewOverlay(reader,cases):null;
      const applied=!any?0:cases.filter(c=>c.choice==='same' && !c.conflict && !cases.partial).length;
      const conflicts=cases.filter(c=>c.conflict).length;
      note=[applied?'Подтверждено вручную в 05 · '+applied:'',
        conflicts?'Спорных решений без изменения итогов · '+conflicts:'',
        log.any() && (pending || cases.partial)?(pending?'Проверяю сохранённые решения…':'Не все папки прочитаны. Решения не применены.'):''
      ].filter(Boolean).join('   ');
    }
    status();
    if (visible()) paint();
    changed();
  }
  async function action(run,connect=false) {
    if (!alive() || saving || !log) return;
    saving=true;hint='';status();card();
    try {
      const ok=await run();
      if (!alive()) return;
      checkAccess(!!(ok && connect));
    } catch { hint=connect?'Не удалось прочитать файл подключения':'Не удалось проверить состав. Обновите сводку.'; }
    finally {
      saving=false;
      if (alive()) {
        checkAccess();
        update();
        if (mode==='history' && !history) show(mode,allow);
        if (visible() || log.any()) start();
      }
    }
  }
  t('[data-rv-connect]').onclick=()=>t('[data-rv-file]').click();
  t('[data-rv-file]').onchange=e=>{
    const file=e.target.files?.[0];
    e.target.value='';
    if (file) action(async()=>{
      if (!file.name.toLowerCase().endsWith('.json') || file.size>8192) throw Error();
      const obj=JSON.parse(await file.text());
      if (alive()) return log.connect(obj);
    },true);
  };
  t('[data-rv-sync]').onclick=()=>action(()=>log.sync());
  t('[data-rv-enable]').onclick=()=>{
    if (!alive() || saving || !canEnable()) return;
    if (!log.viewEnabled && !window.confirm('Открыть просмотр для аккаунта? Все, кто входит под этим аккаунтом, увидят решения и историю КАТАЛОГА. У них не будет права записи в журнал и доступа к Корзине через «Данные».')) return;
    return action(async()=>{
      try {
        const ok=await log.enableView();
        hint=ok===true?'Просмотр включён для аккаунта · вход проверен':'Не удалось проверить просмотр. Повторите проверку.';
        return ok;
      } catch { hint='Не удалось включить просмотр для аккаунта';return false; }
    });
  };
  t('[data-rv-share]').onclick=()=>{
    if (!alive() || saving || !log?.connected() || log.readOnly) return;
    const count=log.localPending();
    if (!count || !window.confirm('Добавить личные решения в общий журнал ('+count+')? Их увидят все, у кого есть доступ к этому журналу. Уже принятые общие решения останутся прежними.')) return;
    action(async()=>{
      hint='Добавляю личные решения в общий журнал…';
      status();
      const ok=await log.sharePending();
      hint=ok?'Общий журнал · личные решения добавлены':'';
      return ok;
    });
  };
  function stats(c) {
    const {left,right}=c.data, n=Math.max(left.length,right.length);
    c.match=pairReviewFrames(left,right);
    c.exact=!!c.key && !!n && c.match.exact===n;
    const {exact,similar}=c.match;
    const different=()=>left.every(a=>right.every(b=>photoMatch(a,b).kind==='different'));
    c.label=c.kind==='none'?'В 05 не найден':c.partial?'Список неполный':!n || !left.length || !right.length?
      'Нет доступных кадров':c.exact?'Совпали '+n+' из '+n:
      exact+similar===n?'Похожи '+n+' из '+n:
      exact+similar?'Есть пары · '+(exact+similar)+' из '+n:
      !c.checked?'Сравнить кадры':different()?'Кадры отличаются':'Нужна ручная проверка';
  }
  function prepare(c) {
    if (!c.work) c.work=(async()=>{
      try { c.data=await reviewEvidence(api,c,photos); }
      catch { c.data={left:[],right:[],partial:true,key:''}; }
      if (!alive()) return;
      c.key=c.data.key;c.partial=c.data.partial;
      c.types=shootKindPair(c);
      applyDecision(c);
      stats(c);
    })();
    return c.work;
  }
  async function start() {
    if (!ready || opening || loading || !alive() || !log || cases) return;
    loading=true;
    progress='Проверяю папки 03 и 05…';paint();
    try {
      cases=await findReviewCases(reader,alive,n=>{
        progress='Прочитано папок в 03 / Готово · '+n;
        if (visible()) $('[data-rv-progress]').textContent=progress;
      });
      if (!alive()) return;
      const todo=cases.filter(c=>c.right.length);
      cases.forEach((c,i)=>{c.index=i;});
      pending=todo.length;
      progress='';
      if (cases.partial) problem='Папки прочитаны не полностью. До повторной проверки решения не меняют сводку.';
      paint();
      let i=0;
      async function worker() {
        while (alive() && i<todo.length) {
          await prepare(todo[i++]);
          pending--;
          if (visible() && !paintId) paintId=setTimeout(()=>{paintId=null;paint();},180);
        }
      }
      await Promise.all([worker(),worker()]);
      if (alive()) update();
    } catch { problem='Не удалось прочитать папки. Нажмите «Обновить».'; }
    finally { loading=false;progress='';paint(); }
  }
  function release() {
    revision++;
    if (selected && display?.picked && !selected.stale) selected.frame=display.ix.slice();
    savingSource?.close();
    previewSource?.close();previewSource=null;
    for (const f of display?.frames || []) if (f.url) URL.revokeObjectURL(f.url);
    display=null;lastCard='';
    $('.rv-card').replaceChildren();
  }
  async function preview(f,source,valid,keep) {
    let url;
    try {
      const blob=await source.blob(f);
      if (!valid()) return;
      url=URL.createObjectURL(blob);
      let img=new Image();
      img.src=url;
      try { await img.decode(); }
      catch {
        if (!valid()) return;
        // Повторно декодируем уже полученное превью через событие загрузки.
        // Когда вкладка теряет фокус, decode() может отклонить исправный кадр.
        if (!img.complete || !img.naturalWidth) {
          img=new Image();
          await new Promise((resolve,reject)=>{
            img.onload=resolve;img.onerror=reject;img.src=url;
          });
        }
      }
      if (!valid()) return;
      if (!f.skipHash && img.naturalWidth>=16 && img.naturalHeight>=16) {
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=128;
        const ctx=canvas.getContext('2d');
        ctx.drawImage(img,0,0,128,128);
        Object.assign(f,photoFingerprints(ctx.getImageData(0,0,128,128)));
      }
      if (keep && valid()) {f.url=url;url='';}
    } catch { if (valid()) f.missing=true; }
    finally { if (url) URL.revokeObjectURL(url); }
  }
  async function visual(c,source,valid,keep) {
    await prepare(c);
    if (!valid()) return;
    // У завершённой пары повторно показываем результат, а не пересчитываем
    // хеши. Превью всегда загружаются заново и живут только до release().
    const saved=keep && c.inspected && c.match && !c.stale && !c.partial ? c.data : null;
    const restored=saved && source.restore?.(saved.left.concat(saved.right));
    const clone=({missing,...file})=>file;
    const data=restored ? {...saved,left:saved.left.map(clone),right:saved.right.map(clone)} :
      await reviewEvidence(api,c,source);
    if (!valid()) return;
    if (data.key!==c.key || data.partial) {
      c.stale=true;
      c.key='';c.partial=true;c.choice=null;c.exact=false;c.match=null;update();
      if (!valid()) return;
    } else c.inspected=true;
    const left=data.left,right=data.right, frames=left.concat(right);
    const reuse=saved && c.checked && !c.stale && (restored || !!c.key) &&
      [saved.left,saved.right].every((side,k)=>side.length===(k?right:left).length &&
        side.every((file,i)=>!file.missing && file.path===(k?right:left)[i].path));
    const pairs=reuse ? c.match.pairs : pairReviewFrames(left,right).pairs;
    if (reuse) for (const f of frames) f.skipHash=true;
    else for (const {i,j} of pairs) left[i].skipHash=right[j].skipHash=true;
    const first=pairs[0];
    const picked=!!(keep && !c.stale && c.frame && left[c.frame[0]] && (!right.length || right[c.frame[1]]));
    const ix=picked ? c.frame.slice() : first?[first.i,first.j]:[0,0];
    if (keep) display={left,right,frames,ix,picked,busy:true};
    else if (!data.key) return;
    if (keep) card();
    // Сначала показываем два сравниваемых кадра. Остальные ракурсы
    // не задерживают первый просмотр большой папки.
    let i=0;
    const lead=[left[ix[0]],right[ix[1]]].filter(Boolean);
    const jobs=keep?[...lead,...frames.filter(f=>!lead.includes(f))]:frames;
    async function worker() {
      while (i<jobs.length && valid()) {
        const f=jobs[i++];
        if (!right.length) f.skipHash=true;
        if (!keep && f.skipHash) continue;
        await preview(f,source,valid,keep);
        if (keep && valid() && lead.includes(f)) card();
      }
    }
    await Promise.all([worker(),worker()]);
    if (!valid()) return;
    if (!c.stale && !reuse) {
      c.data={...data,left:left.map(copy),right:right.map(copy)};
      c.checked=true;
      stats(c);
    }
    function copy({url,skipHash,...item}) {return item;}
    if (keep) {
      display.busy=false;
      const match=c.match?.pairs[0];
      if (match && !display.picked && !c.stale) display.ix=[match.i,match.j];
    }
    paint();
  }
  function select(c) {
    release();
    selected=c;
    if (!c) {card();return;}
    const v=revision;
    const valid=()=>visible() && v===revision && selected===c;
    previewSource=photos.previewSource?.() || reviewPhotos(api);
    visual(c,previewSource,valid,true).catch(()=>{
      if (valid()) {c.stale=true;c.partial=true;c.exact=false;c.match=null;c.key='';update();}
    });
    card();
  }
  function stopBatch() {
    ++task;
    working=false;
    batchSource?.close();batchSource=null;
    progress='';
  }
  async function batch() {
    if (working) {stopBatch();paint();return;}
    const jobs=shown.filter(c=>c.right.length && !c.exact && !c.checked && !decided(c));
    const token=++task;
    const valid=()=>visible() && token===task;
    working=true;
    batchSource=reviewPhotos(api);
    try {
      for (let i=0;i<jobs.length && valid();i++) {
        const c=jobs[i];
        progress='Сравнение кадров · '+(i+1)+' из '+jobs.length;
        paint();
        if (c!==selected) await visual(c,batchSource,()=>valid() && c!==selected,false);
      }
    } catch { if (valid()) problem='Сравнение прервано. Проверьте подключение.'; }
    finally {if (valid()) {stopBatch();paint();}}
  }
  function column(c,k) {
    const files=k?display?.right:display?.left;
    const i=display?.ix[k],f=files?.[i];
    const short=path=>path.startsWith(api.catalog+'/')?path.slice(api.catalog.length+1):path;
    const paths=(k?c.right:c.left).map(r=>'<div>'+esc(short(r.path))+'</div>').join('');
    const type=k?kinds(c).right:kinds(c).left;
    const label=(k?'05 · Сайт':'03 · Ретушь'+(c.ready?' / Готово':''))+
      (type.kinds.length?' · '+shootKindLabel(type.kinds):'');
    const heading=k?title(c):c.shoot;
    const thumb=(x,j)=>`<button data-side="${k}" data-frame="${j}" aria-label="Кадр ${j+1}"
      aria-pressed="${i===j}" title="${esc(x.name)}">${x.url?'<img alt="" src="'+esc(x.url)+'">':j+1}</button>`;
    const loading=!display || display.busy;
    return `<div class="rv-col">
      <small>${label} ${files?'· '+files.length:''}</small><strong>${esc(heading)}</strong>
      <div class="rv-main">${f?.url?'<img src="'+esc(f.url)+'" alt="'+esc(f.name)+'">':
       c.stale?'Нужна новая сверка':k && !c.right.length?'Нет кандидата в 05':loading?'Загружаю кадры…':f?'Превью недоступно':'Нет фотографий'}</div>
      <p>${f?esc(f.name):' '}</p>
      <div class="rv-strip">${files?.map(thumb).join('') || ''}</div>
      ${paths?'<details><summary>Путь на Диске</summary>'+paths+'</details>':''}</div>`;
  }
  function card() {
    if (!visible()) return;
    const c=selected,box=$('.rv-card');
    if (!c) {
      lastCard='';
      box.innerHTML='<p class="rv-empty">'+(!cases?(problem?'Нет данных':'Ищу расхождения…'):'По этим условиям нет пар для проверки.')+'</p>';
      return;
    }
    const label=c.stale?'Состав изменился':c.label || (c.kind==='none'?'В 05 не найден':'Проверяю…');
    const usable=!readOnly() && c.key && !cases.partial && !c.partial && !c.stale && !saving && display && !display.busy;
    const visualReady=display && !display.busy && display.left.some(f=>f.url) && display.right.some(f=>f.url);
    const enabled=usable && (visualReady || c.exact);
    const mismatch=kinds(c).reason;
    const choice=(value,text)=>`<button data-choice="${value}" aria-pressed="${decision(c)===value}"
      ${(value==='reset'?usable && decided(c):enabled && value!==decision(c) && !(value==='same' && mismatch))?'':'disabled'}>${text}</button>`;
    const explain=c.stale?'Изменился состав папок. Обновите сводку.':
      c.reason==='shootKind'?'Отмечено как другой тип съёмки. Предметка и модель учитываются отдельно.':
      kinds(c).conflict?'Другой тип съёмки. В 03 — '+shootKindLabel(kinds(c).left.kind).toLowerCase()+', в 05 — '+shootKindLabel(kinds(c).right.kind).toLowerCase()+'. Сдача для 03 не подтверждена.':
      mismatch && c.right.length?'В выдаче смешаны типы съёмки. Проверьте кадры отдельно. Целиком зачесть эту пару нельзя.':
      pending && c.choice==='same'?'Проверяю другие совпадения до изменения сводки.':
      c.conflict?'Есть пересечение с другим подтверждением или этапом. Итоги не изменены.':
      cases.partial?'Часть папок не прочитана. Прежде чем делать выводы, обновите сводку.':
      !c.right.length?'В 05 нет выдачи с этим артикулом. Проверьте код и имя папки.':
      c.partial?'Часть файлов не удалось проверить. Решение недоступно.':
      c.data && !c.key?'Не хватает файлов или контрольных сумм. Решение недоступно.':
      c.choice==='same'?'Сдача отнесена к съёмке из 03 в этой сводке.':
      c.choice==='different'?'Съёмки останутся раздельными. Сводка без изменений.':
      readOnly()?'По этой паре пока нет общего решения.':
      '«Одна съёмка» отнесёт выдачу из 05 к съёмке слева. Если это пересъём, оставьте съёмки раздельно.';
    const m=c.match;
    const detail=m && c.right.length && !c.stale?'Точных пар · '+m.exact+'   Похожих · '+m.similar+'   Кадров без пары · '+m.unmatched:'';
    const html=`<div class="rv-caption"><b>${esc(c.code)}</b>
      <span data-match class="${c.exact && !reason(c)?'rv-ok':''}">${esc(label)}</span><small>${detail}</small></div>
      <div class="rv-compare">${column(c,0)}${column(c,1)}</div>
      <div class="rv-answer">${readOnly()?'':'<div>'+choice('same','Одна съёмка')+choice('different','Другая съёмка')+choice('shootKind','Другой тип съёмки')+choice('reset','Отменить решение')+'</div>'}
      <p class="${c.conflict || c.stale || mismatch?'rv-warn':''}">${explain}</p></div>`;
    if (html===lastCard) return;
    lastCard=html;
    const open=Array.from(box.querySelectorAll('details'),item=>item.open);
    const offsets=Array.from(box.querySelectorAll('.rv-strip'),item=>item.scrollLeft);
    box.innerHTML=html;
    box.querySelectorAll('details').forEach((el,i)=>{if (open[i]) el.open=true;});
    box.querySelectorAll('.rv-strip').forEach((el,i)=>{el.scrollLeft=offsets[i] || 0;});
  }
  function paint() {
    if (!visible()) return;
    const warning=$('[data-rv-problem]');
    warning.hidden=!problem;
    warning.textContent=problem;
    $('[data-rv-progress]').textContent=progress || (pending?'Сравниваю списки файлов · осталось '+pending:'');
    if (!cases) {card();return;}
    const source=cases.filter(c=>allow(c.shoot,c.code,c.other));
    const previous=shown.indexOf(selected);
    shown=source.filter(filters[section][1]);
    const filterHTML=Object.entries(filters).map(([id,[label,test]])=>
      `<button data-rv-filter="${id}" aria-pressed="${section===id}">${label} <b>${source.filter(test).length}</b></button>`).join('');
    if (filterHTML!==lastFilters) {
      $('[data-filters]').innerHTML=filterHTML;
      lastFilters=filterHTML;
    }
    const run=$('[data-batch]');
    run.hidden=!working && !shown.some(c=>c.right.length && !decided(c) && !c.exact && !c.checked);
    run.disabled=!!pending && !working;
    run.textContent=working?'Остановить сравнение':'Сравнить кадры';
    if (!selected || !shown.includes(selected) || !previewSource) {
      const next=section==='candidate' && decided(selected || {}) && previous>=0?
        Math.min(previous,shown.length-1):0;
      select(shown.includes(selected)?selected:shown[next]);
    }
    const q=$('[data-queue]'),offset=q.scrollTop,scrollX=q.scrollLeft;
    $('.rv-head').textContent='Показано · '+new Set(shown.map(c=>JSON.stringify([c.code,c.shoot]))).size+' арт.   /   '+shown.length+' строк';
    // Ответ на фоновый запрос не должен убирать кнопку из-под курсора
    // между нажатием и отпусканием мыши.
    const nodes=shown.map(c=>{
      const text=c.stale?'Обновите данные':c.right.length && reason(c)?reason(c):c.conflict?'Конфликт':decided(c)?c.choice==='same'?'Подтверждено':'Разные съёмки':
        !c.right.length?'Нет в 05':c.label || (c.other?'Другая папка':'Без съёмки');
      let button=buttons.get(c);
      if (!button) {
        button=document.createElement('button');
        button.dataset.case=String(c.index);
        button.innerHTML=`<span><b>${esc(c.code)}</b><small></small></span>
          <span title="${esc(c.shoot)}">${esc(c.shoot)}</span>
          <small title="${esc(title(c))}">${c.ready?'Готово':'В работе'} · ${esc(title(c))}</small>`;
        buttons.set(c,button);
      }
      button.setAttribute('aria-pressed',String(selected===c));
      const badge=button.querySelector('small');
      if (badge.textContent!==text) badge.textContent=text;
      badge.className=!c.conflict && !c.stale && !reason(c) && c.choice!=='different' && (c.exact || c.choice==='same')?'rv-ok':'';
      return button;
    });
    if (nodes.length!==q.children.length || nodes.some((node,i)=>q.children[i]!==node)) {
      q.replaceChildren(...nodes);
      q.scrollTop=offset;q.scrollLeft=scrollX;
    }
    card();
  }
  async function save(c,value) {
    if (readOnly() || !c?.key || c.stale || !alive() || saving || cases.partial || !['same','different','reset','shootKind'].includes(value)) return;
    if (value==='same' && kinds(c).reason) return;
    const v=revision,key=c.key;
    // Перед записью заново читаем обе стороны, обходя все списки этой вкладки.
    const source=savingSource=reviewPhotos(api,{metadataOnly:true});
    await action(async()=>{
      try {
        let check;
        try {check=await reviewEvidence(api,c,source);}
        catch (error) {if (v===revision) throw error;}
        if (readOnly() || !visible() || v!==revision || c!==selected) {
          hint='Выбор изменился до завершения проверки. Решение не записано.';
          return false;
        }
        if (!check?.key || check.key!==key || key!==c.key) {
          c.stale=true;c.partial=true;c.exact=false;c.match=null;c.key='';return false;
        }
        if (value==='same' && shootKindPair({...c,data:check}).reason) return false;
        return value==='shootKind' ? await log.set(key,'different','shootKind') : await log.set(key,value);
      } finally {source.close();savingSource=null;}
    });
  }
  host.onclick=e=>{
    const b=e.target.closest('button');
    if (!b || b.disabled || !visible()) return;
    const d=b.dataset;
    if (d.rvFilter) {section=d.rvFilter;$('[data-queue]').scrollTop=0;paint();}
    else if (d.case!==undefined) {const c=cases[+d.case];if (c!==selected) select(c);paint();}
    else if (d.frame!==undefined && display) {
      const k=+d.side,j=+d.frame;
      display.picked=true;display.ix[k]=j;
      const pair=selected.match?.pairs.find(p=>p[k?'j':'i']===j);
      if (pair) display.ix[1-k]=pair[k?'i':'j'];
      card();
      $('.rv-col:nth-child('+(k+1)+') [aria-pressed=true]')?.focus({preventScroll:true});
      for (const active of host.querySelectorAll('.rv-strip [aria-pressed=true]'))
        active.parentElement.scrollLeft=active.offsetLeft-active.parentElement.offsetWidth/2+active.offsetWidth/2;
    } else if (d.choice) save(selected,d.choice);
    else if (b.hasAttribute('data-batch')) batch();
  };
  function hide() {
    if (mode==='review') {stopBatch();release();}
    mode='';
    history?.hide();
    tools.hidden=host.hidden=historyHost.hidden=true;
  }
  function show(next,filter) {
    if (!alive()) return;
    if (next!==mode) hide();
    mode=next;allow=filter || (()=>true);
    tools.hidden=false;host.hidden=mode!=='review';historyHost.hidden=mode!=='history';
    status();
    if (!log || opening) {
      if (mode==='review') card();
      else historyHost.textContent='Открываю историю…';
      return;
    }
    if (mode==='history') {
      checkAccess();
      history ||= makeHistoryView({host:historyHost,api,log,esc});
      history.show();
    } else {start();paint();}
  }
  reviewLog(api).then(async journal=>{
    if (!alive()) {journal.close();return;}
    log=journal;
    await action(async()=>{
      try { return await log.sync(); }
      finally { opening=false; }
    });
    if (alive() && mode) show(mode,allow);
  }).catch(()=>{if(alive()){hint='Не удалось открыть журнал';status();}});
  function close() {
    if (closed) return;
    hide();closed=true;
    clearTimeout(paintId);
    photos.close();savingSource?.close();history?.close();log?.close();
    host.onclick=null;host.replaceChildren();tools.replaceChildren();historyHost.replaceChildren();
    shown=[];selected=cases=overlay=null;
  }
  return {show,hide,close,rows:()=>alive()?overlay:null,
    note:()=>alive()?(log?.connected() && /Нет ответа|ожидает обновления/.test(log.status())?
      'Нет ответа общего журнала. Показаны данные без ручных подтверждений.':note):'',
    catalogReady(){ ready=true;if (visible() || log?.any()) start(); },
    catalogFailed(){problem='Чтение каталога прервалось. Нажмите «Обновить».';paint();},
    hasReview:()=>alive() && (loading || !!cases),
    maintaining:()=>history?.maintaining() || false};
}

const styleText = ":host{all:initial;display:block;--ink:#f2f1ed;--muted:#adaea9;--copper:#e0ac81;--line:#343431;--base:#141413;--field:#1c1c1a;--green:#94cea8;color:var(--ink);font:13px/1.45 Manrope,-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;font-variant-numeric:tabular-nums;color-scheme:dark}\n:host([hidden]),[hidden]{display:none!important}\n*{box-sizing:border-box}\nbutton,input,select{font:inherit;color:inherit}\nbutton,select,.search{border:1px solid var(--line);border-radius:6px;background:var(--field);min-height:34px;padding:6px 12px}\nbutton,select{cursor:pointer}\nbutton{display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;gap:7px}\nbutton:disabled,select:disabled{opacity:.55;cursor:default}\nbutton:hover:not(:disabled),select:hover,.search:focus-within{color:white;border-color:#716251;background:#272621}\nbutton:focus-visible,select:focus-visible,.search:focus-within{outline:2px solid var(--copper);outline-offset:1px}\nnav,.modes{display:flex;align-items:center;padding:3px;background:#1a1a18;border:1px solid var(--line);border-radius:7px;gap:1px}\nnav{margin-right:12px}\nnav button,.modes button,.picks button{min-height:28px;padding:4px 11px;background:transparent;color:var(--muted);border:1px solid transparent;font-size:12px;font-weight:550;border-radius:4px}\nnav button[aria-pressed=true],.modes button[aria-pressed=true],.picks button[aria-pressed=true]{color:#f3c7a2;background:#382c22;border-color:#674d37}\n#panel{position:fixed;inset:62px 0 0;background:var(--base);z-index:90;overflow:auto;overscroll-behavior:contain;color:var(--ink);text-align:left;letter-spacing:normal}\n.page{max-width:1750px;margin:auto;padding:28px clamp(18px,3vw,54px) 25px}\n.heading,.controls,.sync,.metric,.legend,.picks,.search{display:flex;align-items:center;gap:10px}\n.heading{justify-content:space-between;margin-bottom:23px}\nh1{font-size:clamp(22px,2.1vw,30px);letter-spacing:-.03em;line-height:1.26;font-weight:600;margin:0}\np,footer,#feedback,#catalog{color:var(--muted);font-size:12px;margin:6px 0 0}\n#feedback{margin:0 6px 0 0;text-align:right;white-space:pre-line;font-variant-numeric:tabular-nums}\n.estimate{color:#d9bb9e;font-weight:500;white-space:nowrap;font-size:12px}\n#catalog{max-width:65vw;overflow-wrap:anywhere}\n#refresh{font-size:12px}\n.controls{flex-wrap:wrap;margin-bottom:18px}\nselect{max-width:100%;padding-right:7px;font-size:12.5px;height:36px}\n#stage{width:156px}\n#reset{border:none;background:none;color:var(--copper);font-size:12px}\n.space{flex:1}\n.search{width:215px;gap:8px;height:36px;padding:5px 10px;color:var(--muted)}\n.search input{min-width:0;width:100%;background:none;color:var(--ink);border:0;outline:0;font-size:12.5px}\n.search input::placeholder{color:#999992}\n#metrics{display:grid;grid-template-columns:repeat(5,1fr);background:#1b1b19;border:1px solid var(--line);border-radius:9px 9px 0 0;padding:19px 0}\n.metric{padding:0 clamp(12px,1.7vw,34px);align-items:flex-start;flex-direction:column;gap:4px}\n.metric+.metric{border-left:1px solid var(--line)}\n.metric span{font-size:13px;color:#c9c8c0;font-weight:500}\n.metric strong{font:550 clamp(25px,2.5vw,36px)/1.3 Manrope,-apple-system,system-ui,sans-serif;letter-spacing:-.035em}\n.metric small{font-size:11.5px;color:var(--muted)}\n.metric em{font-size:65%;font-style:normal;color:var(--muted);font-weight:450}\n.positive strong{color:var(--green)}\n#info{background:#1b1b19;border:1px solid var(--line);border-top:none;border-radius:0 0 9px 9px;overflow:hidden}\n.strip{display:flex;height:5px;gap:2px;margin:0 clamp(12px,1.7vw,34px);border-radius:3px;overflow:hidden}\n.strip i{height:100%;border-radius:0;min-width:1px}\n.legend{gap:4px 16px;flex-wrap:wrap;padding:9px clamp(12px,1.7vw,34px) 10px}\n.legend button{font-size:12px;min-height:27px;color:#cccac5;background:transparent;padding:3px 0;border:0}\n.legend button[aria-pressed=true]{color:var(--copper);text-decoration:underline;text-underline-offset:4px}\n.legend b,.picks b{color:var(--ink);font-weight:600}\n.tone-source{--tone:#b4ad9e}.tone-approval{--tone:#bab0e5}.tone-retouch{--tone:#e1b273}.tone-review{--tone:#86b8e4}.tone-site,.tone-done,.tone-closed{--tone:var(--green)}.tone-reject,.tone-error{--tone:#ec968a}.tone-rework{--tone:#e98f60}.tone-partial{--tone:#a6cfd1}\ni{display:inline-block;background:var(--tone,#a5a59f);width:7px;height:7px;border-radius:50%;flex:none}\n.table-wrap{overflow:auto;margin-top:22px;border:1px solid var(--line);border-radius:8px;background:#191918}\ntable{width:100%;border-spacing:0;border-collapse:separate;text-align:right;font-size:13px}\nth,td{border-bottom:1px solid #30302d;vertical-align:middle;padding:13px 10px}\nth{padding:0 10px;background:#222220;color:#aaa9a1;font-size:11.5px;font-weight:500;white-space:nowrap}\nth button,td button[data-toggle]{padding:0;min-height:39px;background:transparent;color:inherit;border:0}\nth button:hover:not(:disabled),td button[data-toggle]:hover:not(:disabled){background:transparent;color:var(--copper)}\nth[aria-sort]{color:var(--copper)}\n.c-day,.c-name,.c-status,.c-site{text-align:left}\n.c-day{width:120px;padding:0 8px 0 16px;color:#b9b8b2;font-size:12px}\nth.c-day{padding-left:37px}\n.c-day svg{stroke:#adaba4}\n.opened .c-day svg{transform:rotate(90deg);stroke:var(--copper)}\n.c-name{min-width:182px;max-width:28vw;overflow-wrap:anywhere;font-weight:550}\n.c-name small{display:block;color:var(--muted);font-size:11px;font-weight:400;margin-top:3px}\n.c-status{width:159px}\n.status{color:var(--tone,#b3b3aa);display:inline-flex;gap:7px;align-items:center;font-size:12px;white-space:nowrap}\n.c-n{font-weight:650}\n.dash{color:#666660}\n.c-site{width:120px;min-width:104px;white-space:nowrap;padding-right:19px;color:#aaa9a3;font-size:12px}\n.c-site b{color:var(--ink);font-weight:600}\n.meter{height:4px;border-radius:2px;overflow:hidden;background:#3a3a36;margin-top:5px}\n.meter div{height:100%;background:var(--green)}\n.shoot{cursor:pointer}\n.shoot:hover{background:#22221f}\n.shoot.opened{background:#2b251f}\n.opened .c-day{box-shadow:inset 3px 0 var(--copper)}\ntbody>tr:last-child>td{border-bottom:0}\n.detail{background:#161614;text-align:left;padding:15px 26px 19px 37px}\n.picks{flex-wrap:wrap;gap:4px;margin-bottom:11px}\n.picks button{font-size:12px}\n.articles{font-size:12.5px;text-align:left;background:#1b1b19;border:1px solid #30302c;border-radius:6px;overflow:hidden}\n.articles th,.articles td{padding:8px 14px}\n.articles th{background:#21211f}\n.articles i{margin-right:8px}\n.articles td:first-child{width:21%;font-family:\"IBM Plex Mono\",ui-monospace,Menlo,monospace;overflow-wrap:anywhere}\n.articles td:nth-child(2){width:24%}\n.articles td:nth-child(3){width:17%}\n.articles td:last-child{color:var(--muted)}\n.hit td:first-child{color:#ffd69d;background:#443524}\n#nothing{text-align:center;padding:38px 12px;color:var(--muted)}\n#warning,.notice{margin:12px 0;padding:10px 14px;color:#ecd1a3;background:#30281e;border-radius:6px}\nfooter{padding-top:10px;font-size:11.5px;line-height:1.6}\n@media(max-width:1150px){\n  th,td{padding-left:7px;padding-right:7px}\n  .c-name{min-width:153px}\n  .c-site{min-width:90px;padding-right:12px}\n  .legend{column-gap:13px}\n  .space{display:none}\n}\n@media(max-width:960px){\n  .page{padding:18px 14px}\n  #metrics{grid-template-columns:repeat(5,minmax(0,1fr))}\n  .metric strong{font-size:22px}\n  .metric small{display:none}\n  .table-wrap>table>thead .c-source,.table-wrap>table>thead .c-approval,.table-wrap>table>thead .c-retouch,.table-wrap>table>thead .c-review,.table-wrap>table>thead .c-rework,.table-wrap>table>thead .c-reject,\n  .shoot td:nth-child(n+5):nth-child(-n+10){display:none}\n}\n@media(max-width:700px){\n  nav{margin-right:0}\n  nav button{padding:3px 7px}\n  .heading{align-items:flex-start;gap:7px;margin-bottom:16px}\n  .sync{flex-direction:column-reverse;align-items:flex-end;gap:4px}\n  #feedback{font-size:10px;margin:0;white-space:nowrap}\n  .controls{gap:7px}\n  .modes{width:100%}\n  .modes button{flex:1;padding:3px}\n  #stage{width:132px}\n  .search{flex:1;min-width:150px}\n  #metrics{display:flex;flex-wrap:wrap;gap:16px 0;padding:14px 0}\n  .metric span{font-size:12px}\n  .metric{width:33.33%;gap:0}\n  .metric:nth-child(n+4){width:50%}\n  .metric:nth-child(4){border:none}\n  .table-wrap{margin-top:15px}\n  .table-wrap>table,.table-wrap>table>tbody,.table-wrap>table>tbody>tr,.table-wrap>table>tbody>tr>td{display:block}\n  .table-wrap>table>thead{display:none}\n  .table-wrap>table>tbody>tr.shoot{display:grid;grid-template-columns:auto 1fr;gap:5px 10px;padding:10px 13px;border-bottom:1px solid var(--line)}\n  .table-wrap>table>tbody>tr.shoot>td{padding:0;width:auto;border:none;max-width:none;min-width:0}\n  .table-wrap>table>tbody>tr.shoot>td:nth-child(n+4):nth-child(-n+10){display:none}\n  .c-name{grid-column:1/3;grid-row:2}\n  .c-status{text-align:right}\n  .c-site{grid-column:1/3;display:flex!important;align-items:center;gap:4px}\n  .c-site:before{content:'На сайте'}\n  .meter{flex:1;margin:0 0 0 8px}\n  .c-day button[data-toggle]{min-height:22px}\n  .opened .c-day{box-shadow:none}\n  .detail{padding:10px}\n  .articles{font-size:11px;table-layout:fixed}\n  .articles th,.articles td{white-space:normal;overflow-wrap:anywhere;padding:6px 4px;font-size:11px}\n  .articles i{display:none}\n}\n\n.views{display:flex;gap:22px;border-bottom:1px solid var(--line);margin:-8px 0 16px}\n.views button{padding:9px 2px;border:0;border-bottom:2px solid transparent;border-radius:0;color:var(--muted);background:none;font-weight:600}\n.views button[aria-pressed=true]{border-bottom-color:var(--copper);color:var(--copper)}\n.open-name{display:inline;padding:0;border:0;min-height:0;text-align:left;background:none;color:#edc19e;line-height:1.55;white-space:normal;overflow-wrap:anywhere;cursor:pointer;text-underline-offset:3px;text-decoration:underline;text-decoration-color:#70543e}\n.open-name:hover:not(:disabled){background:none;color:#ffe4c5;text-decoration-color:currentColor}\n#type{max-width:180px}\n#plans{display:flex;flex-wrap:wrap;gap:8px 22px;align-items:center;margin:-3px 0 15px;color:var(--muted);font-size:12px}\n#plans input{width:63px;margin-left:6px;border:1px solid var(--line);border-radius:4px;padding:5px 6px;background:var(--field);color:var(--ink)}\n#metrics.time-summary{border-radius:9px}\n.time-summary .metric strong{font-size:clamp(16px,1.8vw,25px)}\n.time-table td small,.timeline small{display:block;color:var(--muted);font-size:11px;margin-top:3px}\n.time-table td small.late{color:#ef998b}\n.timeline{display:grid;grid-template-columns:repeat(5,1fr);gap:14px}\n.timeline span{display:block;color:var(--copper);font-size:12px;margin-bottom:4px}\n.timeline+p{margin-top:16px}\n@media(max-width:1150px){.time-table .shoot td{display:table-cell}.time-table>table{min-width:880px}}\n@media(max-width:700px){\n .modes button{font-size:11px}\n #type,#period{max-width:100%}\n .time-table>table{min-width:0}\n .time-table>table>tbody>tr.shoot>td:nth-child(n+3){display:block!important;grid-column:1/3;text-align:left;font-size:12px}\n .time-table>table>tbody>tr.shoot>td:nth-child(3){grid-row:3}\n .time-table>table>tbody>tr.shoot>td:nth-child(n+3)::before{display:inline-block;width:38%;color:var(--muted)}\n .time-table .shoot td:nth-child(3)::before{content:'В ретушь'}\n .time-table .shoot td:nth-child(4)::before{content:'Сдача в 04'}\n .time-table .shoot td:nth-child(5)::before{content:'03 → 04'}\n .time-table .shoot td:nth-child(6)::before{content:'Выгрузка в 05'}\n .time-table .shoot td:nth-child(7)::before{content:'04 → 05'}\n .time-table .shoot td:nth-child(8)::before{content:'Съёмка → 05'}\n .time-table .shoot td:nth-child(n+3) small{display:inline;margin-left:6px}\n .timeline{grid-template-columns:1fr 1fr}\n}\n\n#check-note{font-size:13px;line-height:1.55;margin:10px 0;color:#e5c498}.candidate{color:#e5c498!important;font-size:12px;line-height:1.45;overflow-wrap:anywhere;white-space:normal}.candidate div{margin-top:5px;color:#c9c7bc}\n\n#orphans{color:var(--muted);font-size:12px;margin:6px 0 15px}#orphans summary{cursor:pointer;color:var(--copper)}#orphans div{max-height:230px;overflow:auto;overflow-wrap:anywhere}#live{white-space:normal;font-size:12px}.sync{flex-wrap:wrap}\n\n.views{flex-wrap:wrap;row-gap:0}\n#review-status{margin:18px 0;padding:24px 14px;text-align:center;color:var(--muted);background:var(--field);border:1px solid var(--line);border-radius:8px}\n@media(max-width:500px){\n  .views{column-gap:9px;justify-content:space-between}\n  .views button{font-size:12px;padding:8px 0}\n}\n@media(max-width:365px){\n  .views{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}\n}\n\n#review-tools,#review-tools>div,.rv-bar,[data-filters],.rv-caption,.rv-answer>div{display:flex;align-items:center;gap:8px;flex-wrap:wrap}\n#review-tools,.rv-bar{justify-content:space-between}\n#review-tools{font-size:12px;color:var(--muted);border-top:1px solid var(--line);padding:11px 0}\n#review-tools button,.rv-bar button,.rv-answer button{min-height:31px;font-size:12px;padding:5px 10px}\n#review-tools [data-rv-connect]{color:var(--copper)}\n.rv-bar{padding:1px 0 12px}\n[data-filters] button{color:var(--muted);background:transparent}\n[data-filters] b{color:var(--ink);font-weight:550}\n[data-filters] [aria-pressed=true],[data-choice][aria-pressed=true]{border-color:#90694a;background:#382c22;color:#fad0ad;opacity:1}\n[data-rv-progress]:not(:empty){margin-bottom:10px;color:var(--copper)}\n.rv-grid{display:grid;grid-template-columns:clamp(235px,24vw,365px) 1fr;gap:16px;align-items:start}\n.rv-queue,.rv-card{border:1px solid var(--line);border-radius:8px;background:#1a1a18;min-width:0;overflow:hidden}\n.rv-head{background:#22221f;color:#c3bfb7;padding:12px 15px;font-size:12px;white-space:pre}\n[data-queue]{max-height:clamp(370px,60vh,840px);overflow:auto;overscroll-behavior:contain}\n[data-queue] button{width:100%;display:block;border:0;border-top:1px solid var(--line);border-radius:0;text-align:left;padding:13px 15px;line-height:1.55;font-size:12px}\n[data-queue] span,[data-queue] small{display:block;overflow:hidden;text-overflow:ellipsis}\n[data-queue] span:first-child{display:flex;align-items:center;gap:8px;justify-content:space-between;margin-bottom:3px}\n[data-queue] b{font:600 15px ui-monospace,Menlo,monospace}\n[data-queue] button[aria-pressed=true]{background:#30271e;box-shadow:inset 3px 0 var(--copper)}\n#review-view small,.rv-col details{color:var(--muted);font-size:11.5px}\n.rv-card{padding:0 18px 15px}\n.rv-caption{gap:15px;min-height:56px;padding:10px 0;border-bottom:1px solid var(--line);margin-bottom:12px}\n.rv-caption b{font-size:21px;letter-spacing:-.02em}\n.rv-caption small{margin-left:auto}\n[data-match],.rv-warn{color:var(--copper)}\n#review-view .rv-ok{color:var(--green)}\n.rv-compare{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}\n.rv-col strong{display:block;overflow-wrap:anywhere;line-height:1.5;margin:3px 0 10px;font-weight:550}\n.rv-col details{margin:8px 0;overflow-wrap:anywhere}\n.rv-col summary{cursor:pointer}\n.rv-main{border-radius:6px;overflow:hidden;background:#272622;display:grid;place-items:center;height:clamp(190px,32vh,480px);color:var(--muted);text-align:center}\n.rv-main img,.rv-strip img{height:100%;width:100%;object-fit:contain;display:block;min-height:0;min-width:0}\n.rv-main{grid-template:100% / 100%}\n.rv-strip{display:flex;gap:7px;overflow:auto;position:relative;margin:8px 0 0}\n.rv-strip button{border:2px solid transparent;padding:2px;height:48px;width:57px;flex:none;overflow:hidden}\n.rv-strip img{border-radius:3px;object-fit:cover}\n.rv-strip [aria-pressed=true]{border-color:var(--copper)}\n.rv-col p{overflow-wrap:anywhere}\n.rv-answer{border-top:1px solid var(--line);margin-top:5px;padding-top:13px}\n[data-choice=same]{color:var(--green);border-color:#47634e;background:#1f2e23}\n.rv-empty{padding:32px;text-align:center}\n@media(max-width:850px){\n.rv-grid{grid-template-columns:minmax(0,1fr);gap:10px}\n[data-queue]{display:flex;max-height:none;overflow:auto}\n[data-queue] button{width:230px;flex:none;border-right:1px solid var(--line)}\n.rv-head{padding:7px 12px}\n.rv-card{padding:0 10px 10px}\n.rv-compare{gap:8px}\n.rv-caption{gap:6px 12px}\n.rv-caption small{margin-left:0}\n.rv-main{height:clamp(130px,32vw,260px)}\n.rv-col strong{font-size:11px}\n.rv-strip button{height:39px;width:45px}\n}\n@media(min-width:851px) and (max-height:970px){\n  #panel:has([data-view=review][aria-pressed=true]) .page{padding-top:15px}\n  #panel:has([data-view=review][aria-pressed=true]) .heading{margin-bottom:11px}\n  #panel:has([data-view=review][aria-pressed=true]) .views{margin-bottom:10px}\n  #panel:has([data-view=review][aria-pressed=true]) .controls{margin-bottom:10px}\n  .rv-main{height:clamp(175px,calc(100vh - 682px),283px)}\n  .rv-card{padding:0 15px 12px}\n  .rv-caption{min-height:44px;padding:6px 0;margin-bottom:8px}\n  .rv-answer{padding-top:8px}\n  .rv-strip button{height:39px;width:47px}\n  .rv-queue [data-queue]{max-height:clamp(365px,calc(100vh - 377px),620px)}\n}\n\n#history-view .hv-actions,#history-view .hv-nav,#history-view .hv-heading,#history-view .hv-filters,#history-view .hv-pages{display:flex;align-items:center;flex-wrap:wrap;gap:8px}\n#history-view .hv-actions label{display:flex;gap:7px;align-items:center;color:var(--muted);font-size:12px;cursor:pointer;margin-left:5px}\n#history-view input[type=checkbox]{accent-color:var(--copper);margin:0;width:15px;height:15px}\n#history-view [data-hv=scan]{background:#e5b48b;border-color:#e5b48b;color:#221c18;font-weight:650}\n#history-view [data-hv=scan]:hover:not(:disabled){background:#f1c69f}\n#history-view [data-hv=progress]{font-size:12px;color:#e5c498;white-space:pre-wrap}\n#history-view .hv-note{margin-top:9px}\n#history-view .hv-heading{justify-content:space-between;margin-top:20px;padding-top:18px;border-top:1px solid var(--line)}\n#history-view h2{margin:0;font-size:17px;font-weight:550;letter-spacing:-.02em}\n#history-view [data-hv=caption]{white-space:pre-wrap;color:var(--ink)}\n#history-view .hv-nav button{font-size:12px;padding:5px 9px}\n#history-view .hv-badges{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:7px;margin:17px 0}\n#history-view .hv-missing{--hv-color:#f0a999}\n#history-view .hv-moved{--hv-color:#9fc7ee}\n#history-view .hv-changed{--hv-color:#c1b5f0}\n#history-view .hv-replaced{--hv-color:#e5b981}\n#history-view .hv-new{--hv-color:var(--green)}\n#history-view .hv-badges button{display:flex;flex-direction:column;align-items:start;padding:13px 15px;gap:4px;text-align:left;white-space:normal;color:var(--ink)}\n#history-view .hv-badges span{font-size:12px;color:var(--hv-color)}\n#history-view .hv-badges strong{font-size:26px;font-weight:550;letter-spacing:-.03em;line-height:1.25}\n#history-view .hv-badges button[aria-pressed=true]{border-color:var(--hv-color);background:#262523}\n#history-view .hv-filters{margin:16px 0 12px}\n#history-view [type=search]{height:36px;border:1px solid var(--line);border-radius:6px;min-width:145px;width:min(290px,100%);background:var(--field);color:var(--ink);padding:6px 11px;font-size:12.5px}\n#history-view input:focus-visible{outline:2px solid var(--copper);outline-offset:1px}\n#history-view [data-hv=found]{margin-left:auto;color:var(--muted);font-size:12px}\n#history-view .hv-table{border:1px solid var(--line);border-radius:8px;overflow:hidden;background:#191918}\n#history-view table{table-layout:fixed;text-align:left}\n#history-view th,#history-view td{padding:10px 14px;overflow-wrap:anywhere}\n#history-view th:first-child{width:148px}\n#history-view th:nth-child(2){width:110px}\n#history-view th:last-child{width:150px}\n#history-view td:nth-child(2){font:12px/1.5 \"IBM Plex Mono\",ui-monospace,Menlo,monospace}\n#history-view td:last-child,#history-view .hv-path{font-size:12px;color:var(--muted)}\n#history-view td:last-child{white-space:nowrap}\n#history-view td b{font-weight:550}\n#history-view td small{display:block;color:var(--muted);font-size:11.5px;line-height:1.5;margin-top:2px}\n#history-view .hv-event{font-size:12px;color:var(--hv-color,var(--muted))}\n#history-view [data-hv=empty]{padding:30px 12px;color:var(--muted);text-align:center}\n#history-view .hv-pages{justify-content:center;gap:15px;color:var(--muted);font-size:12px;margin:13px 0 0}\n@media(max-width:800px){\n  #history-view .hv-badges{grid-template-columns:repeat(3,minmax(0,1fr))}\n  #history-view .hv-badges button{padding:10px}\n  #history-view .hv-actions label{margin-left:0}\n  #history-view .hv-table thead{display:none}\n  #history-view .hv-table table,#history-view .hv-table tbody{display:block}\n  #history-view .hv-table tr{display:grid;grid-template-columns:1fr 1fr;gap:5px;padding:12px;border-bottom:1px solid var(--line)}\n  #history-view .hv-table tr:last-child{border-bottom:0}\n  #history-view .hv-table td{padding:0;border-bottom:0}\n  #history-view td:first-child small{display:inline;margin-left:6px}\n  #history-view td:nth-child(2){text-align:right}\n  #history-view td:nth-child(3),#history-view td:last-child{grid-column:1/3}\n  #history-view td:last-child{font-size:11px}\n  #history-view td:last-child:before{content:'Изменено · '}\n}\n@media(max-width:490px){\n  #history-view .hv-badges{grid-template-columns:repeat(2,minmax(0,1fr))}\n  #history-view .hv-badges button:last-child{grid-column:1/-1;flex-direction:row;align-items:center;justify-content:space-between}\n  #history-view .hv-actions button{font-size:12px;padding:5px 9px}\n  #history-view .hv-filters [type=search]{flex:1}\n  #history-view .hv-filters select{max-width:45%}\n  #history-view .hv-nav{gap:4px}\n}\n#history-view .hv-bin{padding:10px 14px;border:1px solid var(--line);border-radius:8px;margin:15px 0}\n#history-view .hv-bin summary{cursor:pointer;color:var(--copper)}\n#history-view .hv-bin p{max-width:970px}\n#history-view .hv-bin [data-bin=status]{color:var(--muted);white-space:pre-wrap;font-size:12px}\n#history-view .hv-bin td:last-child:before{content:''}\n@media(max-width:800px){#history-view .hv-bin td:last-child:before{content:'В Корзину · '}}\n.hv-props{margin-top:4px;color:var(--muted);font-size:11.5px}\n.hv-props summary{cursor:pointer;color:#d9b698}\n.hv-props div{margin-top:3px}\n";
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
  const titles = {summary:'Сводка съёмок',times:'Сроки по съёмкам',review:'Сверка 03 → 05',history:'История'};
  let report='summary', reviewer=null, displayedRows;
  const reviewNames=new Map();
  const limits = { review:'', site:'' };
  const expanded = new Map();
  let cache, previousReport, live = false, showingPrevious = false, previousMarkup = '';
  const asOf = t=>new Date(t).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
  const options = Object.keys(labels).map(k => '<button data-mode="'+k+'">'+labels[k]+'</button>').join('');
  root.innerHTML = '<style>' + styleText + '</style>' +
    '<nav aria-label="Разделы витрины"><button id="back" aria-pressed="true">Съёмки</button>' +
    '<button id="show" aria-controls="panel" aria-pressed="false">' + svg('M3 20h18M5 16v-5m7 5V4m7 12V8') + 'Данные</button></nav>' +
    '<section id="panel" aria-labelledby="title" hidden>' +
    '<div class="page"><div class="heading"><div><h1 id="title">Сводка съёмок</h1><p id="catalog"></p></div>' +
    '<div class="sync"><span id="feedback" role="status"></span>' +
    '<button id="live" hidden>Показать текущую проверку</button><button id="refresh">'+svg('M20 5v5h-5M4 19v-5h5M5 9a7.5 7.5 0 0 1 13-2l2 3M4 14l2 3a7.5 7.5 0 0 0 13-2')+'Обновить</button></div></div>' +
    '<div class="views" role="group" aria-label="Отчёты"><button data-view="summary" aria-pressed="true">Сводка</button><button data-view="times" aria-pressed="false">Сроки</button>' +
    '<button data-view="review" aria-pressed="false">Сверка 03 → 05</button><button data-view="history" aria-pressed="false">История</button></div>' +
    '<div class="controls"><div class="modes" role="group" aria-label="Период съёмки">'+options+'</div>' +
    '<select id="period" aria-label="Выбрать период" hidden></select>' +
    '<select id="type" aria-label="Тип съёмки"></select>' +
    '<div class="space"></div><label class="search">'+svg('M20 20l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0') +
    '<input type="search" aria-label="Поиск по съёмке или артикулу" placeholder="Съёмка или артикул"></label>' +
    '<select id="stage" aria-label="Статус или этап">'+opt('','Все статусы')+opt('active','В работе')+opt('finished','Завершены')+
      opt('done','Сдана полностью')+opt('closed','Сдана с браком')+opt('partial','Частично сдана')+opt('empty','Нет артикулов')+opt('error','Неполные данные')+opt('check','Сверить привязку к 05')+
      '<optgroup label="Есть артикулы на этапе">'+stageKeys.map(k => opt(k,stages[k])).join('')+'</optgroup></select>' +
    '<button id="reset" title="Очистить все фильтры" hidden>Сбросить</button></div>' +
    '<div id="plans" hidden><span>План от даты съёмки, календарных дней</span>' +
    '<label>До первой сдачи в 04 <input id="due-review" type="number" min="0" max="3650" step="1" placeholder="—"></label>'+
    '<label>До полной сдачи в 05 <input id="due-site" type="number" min="0" max="3650" step="1" placeholder="—"></label></div>'+
    '<div id="warning" hidden></div><div id="check-note" hidden></div><details id="orphans" hidden><summary></summary><div></div></details><div id="metrics"></div><div id="info"></div>' +
    '<div class="table-wrap" id="summary-table"><table aria-label="Съёмки"><thead><tr></tr></thead><tbody id="rows"></tbody></table>' +
    '<div id="nothing" hidden></div></div>' +
    '<div id="review-status" role="status" hidden></div><div id="review-tools" hidden></div>' +
    '<div id="review-view" hidden></div><div id="history-view" hidden></div>' +
    '<footer id="time-note" hidden>Время московское. Если у переходов нет пар отметок, наверху показываем доступную статистику по дням. Даты на папках отражают день партии. Их показываем отдельно от зафиксированных действий. Сроки от съёмки до первой и последней найденной партии в 05 видны и при частичной сдаче. Прочерк означает, что подтверждения нет.</footer>' +
    '<footer id="summary-note">Дата взята из названия съёмки. «На сайте» учитывает фото и видео в 05, включая «05_САЙТ/ГОТОВО», и в «Готово» внутри архива. В каждой съёмке артикул учитывается один раз.</footer></div></section>';
  head.insertBefore(host, anchor);
  const panel = $('#panel');
  const reviewParts={host:$('#review-view'),historyHost:$('#history-view'),tools:$('#review-tools')};
  function disposeReview() {
    const old=reviewer;
    reviewer=null;
    displayedRows=null;
    reviewNames.clear();
    try { old?.close(); } catch {}
    for (const element of Object.values(reviewParts)) {
      element.hidden=true;
      element.replaceChildren();
    }
    $('#review-status').textContent='';
  }
  function hideReview() {
    try { reviewer?.hide(); } catch { disposeReview(); }
    for (const element of Object.values(reviewParts)) element.hidden=true;
  }
  function reviewFilter(shoot,code,other) {
    const text=!filter.q || [shoot,code,other].some(value=>norm(value || '').includes(filter.q));
    if (!shoot) return text && !filter.type && filter.mode==='all';
    const id=norm(shoot);
    let row=reader?.rows.get(id) || reviewNames.get(id);
    // В 03/Готово бывают съёмки, которых нет в основной таблице. Их даты
    // и типы должны быть доступны в списках фильтров на вкладке сверки.
    if (!row) {
      row={day:shootDay(shoot),type:shootType(shoot)};
      reviewNames.set(id,row);
      schedule();
    }
    return text && inPeriod(row,filter) && (!filter.type || row.type===filter.type);
  }
  const fit = () => { panel.style.top = Math.max(0, head.getBoundingClientRect().bottom) + 'px'; };
  const resize = new ResizeObserver(fit);
  resize.observe(head);
  const summaryColumns = [['day','Дата'],['name','Съёмка'],['status','Статус'],['n','Всего'],['source','Отбор'],
    ['approval','Соглас.'],['retouch','Ретушь'],['review','Проверка'],['rework','Дораб.'],['reject','Брак'],['site','На сайте']];
  let columns = summaryColumns;
  function tableHead() {
    $('#summary-table > table > thead > tr').innerHTML = columns.map(([k,label]) => '<th scope="col" class="c-'+k+'" '+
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
  function hint(a,shoot) {
    const otherKind=name=>typeof shootKindConflict==='function' && shootKindConflict(shoot,name);
    const other=a.otherShoots?.length ? '<div class="candidate">Код сдан в другой съёмке. Здесь сдача не подтверждена.'+
      a.otherShoots.map(name=>'<div>'+(otherKind(name)?'Другой тип съёмки · '+shootKindLabel(name)+' · ':'')+esc(name)+'</div>').join('')+'</div>' : '';
    if (!a.candidate) return other;
    const caption='Есть код в 05 без имени съёмки. Проверьте привязку.';
    return '<div class="candidate">'+caption+(a.alternatives || []).map(p=>'<div>'+esc(p)+'</div>').join('')+'</div>'+other;
  }
  function detail(r, selected) {
    if (r.status === 'pending') {
      if (!r.items.length) return '<p>Съёмка в начале очереди. Читаю папки и карточки…</p>';
      return '<p>Найдены артикулы. Этапы уточняются.</p><p>'+r.items.map(a=>esc(a.code)).join(' · ')+'</p>';
    }
    let text = r.issues.size ? '<p class="notice">Не удалось прочитать все данные. Проверьте разделы «'+esc([...r.issues].join('», «'))+'». Съёмка исключена из итогов по артикулам.</p>' : '';
    if (r.omitted?.size) text+='<p>Пустые папки «не сняли» не включены в количество артикулов — '+[...r.omitted].map(esc).join(' · ')+'.</p>';
    if (r.similar?.size) text+='<p class="candidate">В тот же день совпали коды в другой папке. Проверьте название съёмки — '+[...r.similar].map(esc).join(' · ')+'. Строки посчитаны раздельно.</p>';
    if (!r.items.length) return text + '<p>Не нашлось папок с кодами артикулов или заполненных карточек.</p>';
    const list = selected ? r.items.filter(a=>a.stage===selected) : r.items;
    const chip = (k,label,n) => '<button data-pick="'+k+'" aria-pressed="'+(k===selected)+'">'+label+' <b>'+n+'</b></button>';
    return text+'<div class="picks">'+chip('','Все',r.items.length)+stageKeys.filter(k=>r.counts[k]).map(k=>chip(k,stages[k],r.counts[k])).join('')+'</div>' +
      '<table class="articles" aria-label="Артикулы съёмки '+esc(r.name)+'"><thead><tr><th>'+(r.items[0].card?'Карточка':'Артикул')+'</th><th>Текущий этап</th><th>Ретушёр</th><th>По каким данным</th></tr></thead><tbody>'+
      list.map(a=>'<tr'+(filter.q && norm(a.code).includes(filter.q)?' class="hit"':'')+'><td>'+esc(a.code)+'</td><td><i class="tone-'+a.stage+'"></i>'+stages[a.stage]+'</td><td>'+esc(a.letter || '—')+'</td><td>'+esc(a.source)+(a.unconfirmed?' · В карточке есть отметка о сдаче, файлы не подтверждены':'')+hint(a,r.name)+'</td></tr>').join('')+'</tbody></table>';
  }
  function nameLink(r,active) {
    const dest = destination(r,active || filter.stage);
    const text = esc(r.name);
    if (showingPrevious || !dest || r.status === 'pending') return text;
    if (!dest.path && !demo) {
      const url = folderURL(dest.folder);
      return url ? '<a class="open-name" title="Открыть папку этапа на Диске" target="_blank" rel="noopener noreferrer" href="'+esc(url)+'">'+text+' ↗</a>' : text;
    }
    return '<button class="open-name" data-open title="Открыть съёмку · '+esc(dest.label)+'">'+text+'</button>';
  }
  async function jump(key) {
    const row = displayedRows?.get(key);
    if (!row || showingPrevious || !api?.current() || jumping) return;
    const dest = destination(row,expanded.get(key) || filter.stage);
    if (!dest) return;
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
    const candidates = r.items.filter(a=>a.candidate || a.otherShoots?.length).length;
    const alert = candidates ? '<small class="candidate">Сверить в 05 · '+fmt(candidates)+'</small>' : '';
    const duplicate = r.similar?.size ? '<small class="candidate">Проверить совпадение</small>':'';
    const common = '<tr class="shoot'+(visible?' opened':'')+'" data-key="'+key+'">' +
      '<td class="c-day"><button data-toggle aria-expanded="'+visible+'" aria-label="'+(times ? 'Даты этапов' : 'Артикулы')+' · '+esc(r.name)+'">'+arrow+shortDate(r.day)+'</button></td>' +
      '<td class="c-name">'+nameLink(r,active)+(group ? '<small>'+group+'</small>' : '')+alert+duplicate+'</td>';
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
  function renderFilters(rows,extra) {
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
    root.querySelectorAll('.controls [data-mode]').forEach(b=>b.setAttribute('aria-pressed', b.dataset.mode===filter.mode));
    $('#stage').value = filter.stage;
    $('#reset').hidden = !(filter.q || (!extra && filter.stage) || filter.type || filter.mode !== 'all');
  }
  function render() {
    if (!open) return;
    if (api && !api.current()) { close(true); return; }
    if (previousReport && cache && !cache.current()) previousReport=null;
    const extra=report==='review' || report==='history';
    const saved=!!previousReport && !live;
    showingPrevious=saved && !extra;
    $('#title').textContent=titles[report];
    root.querySelectorAll('.views > [data-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===report)));
    $('.controls').hidden=report==='history';
    $('#stage').hidden=extra;
    $('#plans').hidden=extra || !times;
    $('#metrics').hidden=$('#summary-table').hidden=extra;
    $('#info').hidden=$('#summary-note').hidden=extra || times;
    $('#time-note').hidden=extra || !times;
    $('#live').hidden=extra || !busy || !previousReport;
    $('#live').textContent=showingPrevious?'Показать текущую проверку':'Предыдущая сводка';
    $('#refresh').disabled=busy;
    $('#refresh').hidden=report==='history';
    feedback();
    let corrections='';
    if (!extra) hideReview();
    displayedRows=saved ? previousReport.rows : reader?.rows;
    if (!extra) {
      $('#review-status').hidden=true;
      if (reviewer && !saved) {
        try {
          const overlay=reviewer.rows();
          corrections=reviewer.note() || '';
          if (overlay) displayedRows=overlay;
        } catch { disposeReview(); displayedRows=reader?.rows; }
      }
    }
    const rows = report!=='history' && displayedRows ? [...displayedRows.values()] : [];
    if (report==='review') rows.push(...reviewNames.values());
    if (report!=='history') renderFilters(rows,extra);
    if (extra) {
      $('#warning').hidden=$('#check-note').hidden=$('#orphans').hidden=true;
      const status=$('#review-status');
      if (reviewer && (report==='history' || !busy)) {
        status.hidden=true;
        reviewParts.tools.hidden=false;
        reviewParts.host.hidden=report!=='review';
        reviewParts.historyHost.hidden=report!=='history';
        try { reviewer.show(report,reviewFilter); return; } catch { disposeReview(); }
      }
      hideReview();
      status.textContent=busy ? 'Читаю каталог. Раздел откроется после завершения проверки.' :
        issue || 'Не удалось подготовить раздел. Обновите сводку.';
      status.hidden=false;
      return;
    }
    const view = sorted(rows.filter(r => matches(r, filter)));
    const t = totals(view), pending = rows.filter(r=>r.status==='pending').length;
    const warnings = [...((showingPrevious ? previousReport : reader)?.warnings || [])];
    let warning = issue;
    if (showingPrevious) warning = 'Сохранённая сводка за '+asOf(previousReport.updated)+
      (previousReport.partial?' · неполная. ':'. ')+(busy ? 'Идёт новая сверка. До её окончания переходы в папки отключены.' : 'Обновление не завершилось. '+issue);
    else if (busy && !issue && (pending || reader.hasHistory)) warning += times ? 'Даты и интервалы уточняются по мере чтения съёмок.' :
      '≈ означает предварительную оценку. '+(reader.hasHistory ? 'Итоги уточняются с учётом истории сдач в 05.' :
      'Сдачу подтверждаем по файлам.')+' Раскройте нужную съёмку, чтобы проверить её раньше.';
    if (warnings.length) warning += ' Не все папки прочитаны ('+warnings.join(', ')+'). Итоги предварительные.';
    if (t.errors) warning += ' Съёмок с неполными данными — '+t.errors+'. Их артикулы не входят в итоги.';
    $('#warning').textContent = warning;
    $('#warning').hidden = !warning;
    const suspect=view.reduce((n,r)=>n+r.items.filter(a=>a.candidate).length,0);
    const elsewhere=view.reduce((n,r)=>n+r.items.filter(a=>a.otherShoots?.length).length,0);
    const missingLabels=!showingPrevious && !busy && reader?.unplaced?.size || 0;
    const note=$('#check-note');

    note.textContent=(corrections?corrections+' ':'')+(suspect?'Коды в 05 без имени съёмки — '+fmt(suspect)+'. ':'')+
      (elsewhere?'Совпадения в других съёмках — '+fmt(elsewhere)+'. ':'')+
      (suspect || elsewhere?'В сдачу этой съёмки не включены. Выберите «Сверить привязку к 05» и раскройте строку в «Сводке». ':'')+
      (missingLabels?'Во всём каталоге папок с файлами без имени съёмки в 05 — '+fmt(missingLabels)+'.':'');
    note.hidden=!note.textContent;
    const unplaced=$('#orphans');
    unplaced.hidden=!missingLabels;
    if (missingLabels) {
      unplaced.querySelector('summary').textContent='Пути в 05 без имени съёмки ('+missingLabels+')';
      if (unplaced.open && !unplaced.querySelector('div').childElementCount) renderPaths();
    }
    $('#summary-table').classList.toggle('time-table',times);
    $('#metrics').classList.toggle('time-summary',times);
    if (times) $('#metrics').innerHTML = timingStats(view,metric,esc);
    else renderStats(t);
    const focus = root.activeElement, key = focus?.closest('[data-key]')?.dataset.key;
    const target = focus?.closest('#rows') ? { key, pick:focus.dataset.pick } : null;
    const body = $('#rows');
    const html=view.map(rowHTML).join('');
    if (html!==previousMarkup) {body.innerHTML=html;previousMarkup=html;}
    if (target) {
      const btn = Array.from(body.querySelectorAll('[data-toggle],[data-pick]')).find(el=>
        el.closest('[data-key]').dataset.key === key && el.dataset.pick === target.pick);
      btn?.focus({preventScroll:true});
    }
    $('#nothing').hidden = !!view.length;
    $('#nothing').textContent = busy ? 'Читаю каталог…' : issue ? '' : rows.length ? 'По этим условиям съёмок нет. Измените период или сбросьте фильтры.' : 'В этом каталоге нет съёмок.';
  }
  function renderPaths() {
    const box=$('#orphans div');
    box.innerHTML=showingPrevious || busy || !reader ? '' :
      [...reader.unplaced].sort(compare).map(p=>'<p>'+esc(p)+'</p>').join('');
  }
  $('#orphans').ontoggle=renderPaths;
  function schedule() {
    if (previousReport && !live && busy) return;
    if (!timer && open) timer = setTimeout(()=>{timer = null; render();}, 180);
  }
  // Проверяем также замену идентификатора на том же объекте пользователя.
  // Переход в редактор при неизменном аккаунте и каталоге не меняет сессию.
  function sessionAPI(source) {
    if (!source || demo) return source;
    const cp=window.CP,user=cp?.user,uid=user?.uid,login=user?.login,catalog=source.catalog;
    return {...source,current:()=>source.current() && source.catalog===catalog &&
      window.CP===cp && cp?.user===user && user?.uid===uid && user?.login===login};
  }
  async function load(fresh) {
    clearInterval(pulse);
    disposeReview();
    live = false;
    $('#orphans').open=false;
    $('#orphans div').replaceChildren();
    const prior=reader, oldTime=updated, oldCache=cache;
    const last=prior && oldTime && prior.api.current() && (!oldCache || oldCache.current()) ?
      {rows:prior.rows,updated:oldTime,warnings:prior.warnings,partial:!!prior.warnings.size||[...prior.rows.values()].some(r=>r.status==='error')}:null;
    oldCache?.cancel(); cache=null;
    previousReport=null;
    reader?.cancel();
    api = sessionAPI(getAPI(fresh));
    issue = ''; updated = 0;
    if (!api || !api.roots.length) {
      $('#catalog').textContent = '';
      reader = null; busy = false;
      issue = 'Откройте каталог со съёмками на витрине и нажмите «Обновить».';
      render(); return;
    }
    $('#catalog').textContent = (demo ? 'Демонстрационные данные' : leaf(api.catalog))+'  /  '+ (demo ? 'Без подключения к Диску' : 'Только чтение');
    busy = true;
    cache=demo?null:snapshotCache(api);
    const ownCache=cache;
    if(last && !demo && Date.now()-oldTime < 86400000 && prior.api.catalog===api.catalog && prior.api.current() &&
      JSON.stringify(prior.api.roots)===JSON.stringify(api.roots)) previousReport=last;
    const mine = reader = catalogReader(api, schedule, queue => {
      const i = queue.findIndex(r=>expanded.has(r.id));
      if (i>=0) return i;
      const p = queue.findIndex(r=>inPeriod(r, filter) && (!filter.type || filter.type === r.type) && (!filter.q || r.id.includes(filter.q)));
      return Math.max(p,0);
    });
    // Снимки в облаке доступны сразу, даже пока на Диске читается основная сводка.
    if (typeof createReview==='function') {
      try {
        reviewer=createReview({...reviewParts,reader:mine,esc,changed:()=>{
          if (reader===mine && reviewer) schedule();
        }});
        if (!open) hideReview();
      } catch { disposeReview(); }
    }
    try {
      if (!previousReport && ownCache) void ownCache.read().then(s=>{
        if (!s || !busy || reader!==mine || !ownCache.current() || previousReport) return;
        previousReport=s;
        render();
      }).catch(()=>{});
      const run = mine.run();
      render();
      pulse = setInterval(()=>{
        if (!api?.current()) { close(true);return; }
        if (previousReport && cache && !cache.current()) {previousReport=null;render();}
        if (open) feedback();
      }, 1000);
      await run;
      if (reader===mine && api.current()) {
        const failed = mine.warnings.size || (mine.rows.size && [...mine.rows.values()].every(r=>r.issues.size));
        if (!failed || !previousReport) {
          previousReport=null;
          updated=Date.now();
          if (!failed && ownCache?.current()) void ownCache.save(mine).catch(()=>{});
        } else {live=false;issue='Не все папки ответили. Повторите сверку.';}
        // К сравнению приступаем только после проверки всех путей 03 и 05.
        try { reviewer?.catalogReady(); } catch { disposeReview(); }
      }
    }
    catch (e) { if (reader === mine && e !== stopped) { live=false; issue = 'Сверка прервалась. Обновите сводку.'; reviewer?.catalogFailed(); } }
    finally { if (reader === mine) { clearInterval(pulse); busy = false; render(); } }
  }
  function reset() { filter = blank(); $('.search input').value = ''; expanded.clear(); }
  function close(clear = false) {
    open = false; panel.hidden = true;
    if (clear) disposeReview();
    else hideReview();
    $('#show').setAttribute('aria-pressed','false');
    $('#back').setAttribute('aria-pressed','true');
    clearTimeout(timer); timer = null;
    if (clear || !busy) clearInterval(pulse);
    if (clear) {
      $('#orphans div').replaceChildren(); $('#orphans').hidden=true;
      cache?.cancel(); cache=previousReport=null; showingPrevious=false; previousMarkup='';
      reader?.cancel(); api = reader = null; updated = 0; busy = false;
      $('#rows').replaceChildren(); $('#metrics').replaceChildren(); $('#info').replaceChildren();
    }
    if (clear) {
      for (const k of Object.keys(limits)) { limits[k] = ''; $('#due-'+k).value = ''; }
      returning = false;
      reset();
      $('#catalog').textContent = ''; $('#period').replaceChildren();
      $('#warning').textContent = ''; $('#check-note').textContent=''; $('#feedback').textContent = '';
    }
  }
  function show() {
    if (open) return;
    if (api && !api.current()) close(true);
    open = true; fit(); panel.hidden = false;
    $('#show').setAttribute('aria-pressed','true');
    $('#back').setAttribute('aria-pressed','false');
    $('#show').focus({preventScroll:true});
    // Уже начатый поиск расхождений и его результаты сохраняются до явного
    // обновления или смены аккаунта/каталога. Для остальных отчётов срок прежний.
    const retained=reviewer?.hasReview?.() || reviewer?.maintaining();
    if (!reader || (!busy && Date.now() - updated > 60000 && !retained)) load(false);
    else { if (busy && !pulse) pulse=setInterval(feedback,1000); render(); }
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
    if (e.target.closest('#review-tools,#review-view,#history-view')) return;
    const b = e.target.closest('button');
    if (b?.id==='show') return show();
    if (b?.id==='back') return close();
    if (b?.id==='refresh') return load(true);
    if (b?.id==='live') { live=!live; return render(); }
    const row = e.target.closest('[data-key]'), key = row?.dataset.key;
    if (e.target.closest('a.open-name')) return;
    if (b?.hasAttribute('data-open')) return jump(key);
    if (b?.dataset.view && Object.hasOwn(titles,b.dataset.view)) {
      report=b.dataset.view;
      if (report==='times' || report==='summary') {
        times = report==='times';
        columns = times ? timeColumns : summaryColumns;
        if (!columns.some(([k])=>k===order)) { order = 'day'; direction = -1; }
        tableHead();
      }
    } else if (b?.id==='reset') {
      const stage=filter.stage;
      reset();
      if (report==='review') filter.stage=stage;
    } else if (b?.dataset.mode) { filter.mode = b.dataset.mode; filter.period = ''; }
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
