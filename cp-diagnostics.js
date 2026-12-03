/* Отчёт содержит коды и позиции в коде приложения. Строки ошибок и URL остаются в браузере. */
var cpDiagnostics = (function () {
  var session = Math.random().toString(16).slice(2, 14).padEnd(12, '0');
  var ua = navigator.userAgent;
  var browser = /\b(Edg)\/(\d+)/.exec(ua) || /\b(Chrome|Chromium|Firefox|Version)\/(\d+)/.exec(ua);
  var browserName = browser ? (browser[1] === 'Version' ? 'Safari' : browser[1]) : 'other';
  var platform = /Windows/.test(ua) ? 'windows' : /Android/.test(ua) ? 'android'
    : /iPhone|iPad/.test(ua) ? 'ios' : /Macintosh/.test(ua) ? 'mac' : /Linux/.test(ua) ? 'linux' : 'other';
  var scriptPattern = /^(?:index\.html|cp-[a-z]{2,20}\.js)$/;
  var origin = new URL('.', location.href);
  var errors = /^(?:Error|TypeError|ReferenceError|SyntaxError|RangeError|AbortError|SecurityError|NotAllowedError|QuotaExceededError|NetworkError|DiskError)$/;
  var stage = 'boot', events = [], sent = 0, requests = 0, timer = null, sending = false;

  function localScript(href) {
    if (!href) return '';
    try {
      var url = new URL(href, origin);
      if (url.origin !== origin.origin || url.pathname.indexOf(origin.pathname) !== 0) return '';
      var name = url.pathname.slice(origin.pathname.length) || 'index.html';
      return scriptPattern.test(name) ? name : '';
    } catch (e) { return ''; }
  }

  function position(error, href, line) {
    var file = localScript(href);
    if (file) return { file: file, line: line || 0 };
    var locations = String(error && error.stack || '').slice(0, 12000).matchAll(/(https?:\/\/[^\s()]+?):(\d+):\d+/g);
    for (var item of locations) {
      file = localScript(item[1]);
      if (file && file !== 'cp-diagnostics.js') return { file: file, line: Number(item[2]) };
    }
    return { file: '', line: 0 };
  }

  function report(rows) {
    return { session: session, version: typeof CP_VERSION === 'string' ? CP_VERSION : 'unknown', platform: platform,
      browser: browserName, major: browser ? Number(browser[2]) : 0, events: rows };
  }

  function schedule() {
    if (!timer && !sending && sent < events.length && requests < 6) timer = setTimeout(flush, 1500);
  }

  function flush() {
    clearTimeout(timer);
    timer = null;
    if (sending || sent >= events.length || requests >= 6 || !window.CPDisk || !CPDisk.hasProxy() || !CPDisk.hasToken()) return;
    var rows = events.slice(sent, sent + 8);
    sending = true;
    requests++;
    CPDisk.proxyDiagnostics(report(rows)).then(function () {
      sent += rows.length;
      sending = false;
      schedule();
    }, function () { sending = false; });
  }

  function record(kind, error, href, line) {
    if (events.length >= 24) return;
    var where = position(error, href, line);
    var event = { kind: kind, stage: stage, file: where.file, line: where.line,
      name: errors.test(error && error.name) ? error.name : '',
      status: Number.isInteger(error && error.status) ? error.status : -1, timeout: !!(error && error.timeout) };
    var key = JSON.stringify(event);
    if (events.some(function (old) { return JSON.stringify(old) === key; })) return;
    events.push(event);
    schedule();
  }

  window.addEventListener('error', function (event) {
    if (event.target && event.target.tagName === 'SCRIPT' && localScript(event.target.src)) record('script', null, event.target.src);
    else if (localScript(event.filename)) record('exception', event.error, event.filename, event.lineno);
  }, true);
  window.addEventListener('unhandledrejection', function (event) { record('promise', event.reason); });
  window.addEventListener('online', schedule);
  if (window.console && typeof console.error === 'function') {
    var logError = console.error;
    console.error = function (label) {
      logError.apply(console, arguments);
      if (typeof label !== 'string' || label === '[CP]' || !/^\[CPQ?\](?: |$)/.test(label)) return;
      var error = Array.prototype.slice.call(arguments, 1).find(function (arg) { return arg && (arg.stack || Number.isInteger(arg.status)); });
      record('console', error || new Error());
    };
  }

  return {
    stage: function (value) { stage = value; }, record: record, schedule: schedule,
    copy: function () {
      record('manual');
      flush();
      var data = JSON.stringify(report(events), null, 2);
      var show = function () { window.prompt('Диагностика Content Pulse — код ' + session, data); };
      if (navigator.clipboard) navigator.clipboard.writeText(data).then(function () {
        cbToast('Диагностика скопирована · код ' + session);
      }, show);
      else show();
    }
  };
})();
