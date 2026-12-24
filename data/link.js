// Обычная витрина. На отдельной странице /data/ надстройку открывает сама страница.
(() => {
  const user = document.getElementById('cpUser');
  if (self !== top || !user || document.querySelector('cp-data-tab, #cpDataLink')) return;
  const css = document.createElement('style');
  css.textContent = '#cpDataLink{font-size:12px;padding:6px 12px;border:1px solid #70543e;border-radius:4px;background:#28221c;color:#edc19e;text-decoration:none}' +
    '#cpDataLink:hover,#cpDataLink:focus-visible{border-color:#e0ac81;color:#ffe4c5}' +
    '#cpUser:empty + #cpDataLink,cp-data-tab ~ #cpDataLink{display:none}';
  document.head.appendChild(css);
  const link = document.createElement('a');
  link.id = 'cpDataLink';
  link.href = './data/';
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = 'Данные';
  link.title = 'Сводка и сроки по текущему каталогу';
  user.after(link);

  // При обычном нажатии остаёмся в текущем каталоге. ⌘/Ctrl-клик открывает прямую ссылку.
  link.onclick = event => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (link.hasAttribute('aria-busy')) return;
    link.setAttribute('aria-busy', 'true');
    link.textContent = 'Открываю…';
    const script = document.createElement('script');
    script.src = new URL('content-pulse-data.user.js?v=1.2.0', link.href).href;
    script.dataset.open = 'true';
    script.onload = script.onerror = () => {
      link.removeAttribute('aria-busy');
      link.textContent = 'Данные';
      if (document.querySelector('cp-data-tab')) link.remove();
      else {
        link.onclick = null;
        link.title = 'Открыть «Данные» в отдельной вкладке';
      }
    };
    document.head.appendChild(script);
  };
})();
