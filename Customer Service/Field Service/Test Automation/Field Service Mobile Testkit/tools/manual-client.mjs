(() => {
  const chapters = [...document.querySelectorAll('[data-chapter]')];
  const journeys = chapters.filter((chapter) => chapter.dataset.part === 'guide');
  const byId = (id) => document.getElementById(id);
  const dialogs = [...document.querySelectorAll('dialog')];
  const searchDialog = byId('search-dialog');
  const searchInput = byId('handbook-search');
  const results = byId('search-results');
  const outline = byId('outline-list');
  const pager = byId('chapter-pager');
  let announcementTimer;
  let observer;
  const index = [...document.querySelectorAll('[data-topic]')].map((topic) => {
    const content = topic.cloneNode(true);
    content.querySelectorAll('button').forEach((button) => button.remove());
    content.querySelectorAll('h2,h3,p,li,pre,td,th,summary,.code-toolbar').forEach((block) => {
      block.prepend(' ');
      block.append(' ');
    });
    return {
      id: topic.id,
      title: topic.dataset.searchTitle || topic.querySelector('h2').textContent,
      chapter: topic.closest('[data-chapter]').dataset.title,
      kind: topic.dataset.kind,
      text: content.textContent.replace(/\s+/g, ' ').trim(),
    };
  });

  function announce(message) {
    clearTimeout(announcementTimer);
    byId('announcement').textContent = message;
    announcementTimer = setTimeout(() => { byId('announcement').textContent = ''; }, 6000);
  }

  function renderChapter(moveFocus) {
    announce('');
    let hash;
    try {
      hash = decodeURIComponent(location.hash.slice(1));
    } catch (error) {
      if (!(error instanceof URIError)) throw error;
      hash = 'invalid-hash';
    }
    let target = byId(hash || 'overview');
    let chapter = target?.closest('[data-chapter]');
    if (target?.id === 'main-content') {
      chapter = chapters.find((item) => !item.hidden) || chapters[0];
      target = chapter;
    }
    if (!chapter) {
      chapter = chapters[0];
      target = chapter;
      history.replaceState(null, '', '#' + chapter.id);
      announce('That topic was not found. Showing the handbook overview.');
    }
    chapters.forEach((item) => { item.hidden = item !== chapter; });
    for (let ancestor = target; ancestor && ancestor !== chapter; ancestor = ancestor.parentElement) {
      if (ancestor.tagName === 'DETAILS') ancestor.open = true;
    }
    document.querySelectorAll('[data-chapter-link]').forEach((item) => {
      if (item.dataset.chapterLink === chapter.id) {
        item.setAttribute('aria-current', 'page');
        for (let ancestor = item.parentElement; ancestor; ancestor = ancestor.parentElement) {
          if (ancestor.tagName === 'DETAILS') ancestor.open = true;
        }
      } else item.removeAttribute('aria-current');
    });
    const sidebar = document.querySelector('.sidebar');
    const currentLink = sidebar.querySelector('[aria-current="page"]');
    if (sidebar.clientHeight && currentLink) {
      const inset = sidebar.querySelector('.nav-shortcuts').getBoundingClientRect().height
        + currentLink.closest('.nav-part').querySelector('summary').getBoundingClientRect().height;
      const top = currentLink.getBoundingClientRect().top - sidebar.getBoundingClientRect().top;
      if (top < inset || top + currentLink.clientHeight > sidebar.clientHeight) sidebar.scrollTop += top - inset;
    }
    document.title = chapter.dataset.title + ' | Dynamics 365 Field Service Mobile Testkit handbook';
    outline.replaceChildren();
    const headings = [...chapter.querySelectorAll('[data-outline]')];
    headings.forEach((heading) => {
      const item = document.createElement('li');
      const anchor = document.createElement('a');
      anchor.href = '#' + heading.parentElement.id;
      anchor.textContent = heading.textContent;
      item.append(anchor);
      outline.append(item);
    });
    if (observer) observer.disconnect();
    observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (!visible) return;
      outline.querySelectorAll('a').forEach((item) => {
        if (item.hash === '#' + visible.target.parentElement.id) item.setAttribute('aria-current', 'location');
        else item.removeAttribute('aria-current');
      });
    }, { rootMargin: '-112px 0px -55% 0px' });
    headings.forEach((heading) => observer.observe(heading));
    pager.replaceChildren();
    const position = journeys.indexOf(chapter);
    pager.hidden = position === -1;
    if (position !== -1) {
      [[position - 1, 'Previous chapter', 'previous'], [position + 1, 'Next chapter', 'next']].forEach(([number, label, name]) => {
        if (!journeys[number]) return;
        const item = document.createElement('a');
        const small = document.createElement('small');
        small.textContent = label;
        item.href = '#' + journeys[number].id;
        item.className = name;
        item.append(small, document.createTextNode(journeys[number].dataset.title));
        pager.append(item);
      });
    }
    if (moveFocus) requestAnimationFrame(() => {
      const heading = target.matches('h1,h2,h3,[tabindex]') ? target
        : target.matches('details') ? target.querySelector('summary') : target.querySelector('h1,h2,h3');
      if (heading) heading.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'start' });
    });
  }

  function highlight(container, value, tokens) {
    let position = 0;
    const lower = value.toLowerCase();
    while (position < value.length) {
      let next = -1;
      let length = 0;
      tokens.forEach((token) => {
        const at = lower.indexOf(token, position);
        if (at !== -1 && (next === -1 || at < next)) { next = at; length = token.length; }
      });
      if (next === -1) { container.append(document.createTextNode(value.slice(position))); break; }
      container.append(document.createTextNode(value.slice(position, next)));
      const mark = document.createElement('mark');
      mark.textContent = value.slice(next, next + length);
      container.append(mark);
      position = next + length;
    }
  }

  function search() {
    const query = searchInput.value.trim().toLowerCase();
    const tokens = [...new Set(query.split(/\s+/).filter(Boolean))];
    const matches = index.map((entry) => {
      const title = entry.title.toLowerCase();
      const value = (entry.title + ' ' + entry.chapter + ' ' + entry.kind + ' ' + entry.text).toLowerCase();
      return { ...entry, matches: tokens.every((token) => value.includes(token)),
        score: tokens.reduce((score, token) => score + (title.includes(token) ? 10 : 1), 0) };
    }).filter((entry) => entry.matches).sort((a, b) => b.score - a.score);
    results.replaceChildren();
    byId('search-count').textContent = query ? matches.length + ' matching topic' + (matches.length === 1 ? '' : 's')
      + (matches.length > 30 ? '; showing the first 30. Refine the query for more specific results.' : '') : 'Suggested topics. Search runs entirely on this page.';
    matches.slice(0, query ? 30 : 6).forEach((entry) => {
      const item = document.createElement('li');
      const anchor = document.createElement('a');
      anchor.href = '#' + entry.id;
      const context = document.createElement('span');
      context.className = 'result-context';
      context.textContent = entry.chapter + ' / ' + entry.kind;
      const title = document.createElement('span');
      title.className = 'result-title';
      highlight(title, entry.title, tokens);
      const excerpt = document.createElement('span');
      excerpt.className = 'result-excerpt';
      const at = tokens.length ? entry.text.toLowerCase().indexOf(tokens.find((token) => entry.text.toLowerCase().includes(token)) || '') : 0;
      const start = Math.max(0, at - 45);
      highlight(excerpt, (start ? '...' : '') + entry.text.slice(start, start + 180) + (entry.text.length > start + 180 ? '...' : ''), tokens);
      anchor.append(context, title, excerpt);
      item.append(anchor);
      results.append(item);
    });
    if (!matches.length) {
      const item = document.createElement('li');
      item.className = 'empty-search';
      item.textContent = 'No matching topic. Try a shorter term or browse the reference groups.';
      results.append(item);
    }
  }

  function openSearch() {
    if (dialogs.some((dialog) => dialog.open)) return;
    search();
    searchDialog.showModal();
    searchInput.focus();
  }

  document.documentElement.dataset.enhanced = 'true';
  ['search-open', 'contents-open', 'theme-toggle', 'print-chapter'].forEach((id) => { byId(id).hidden = false; });
  document.querySelectorAll('[data-copy]').forEach((button) => { button.hidden = false; });
  byId('mobile-contents').append(byId('chapter-navigation').cloneNode(true));
  byId('mobile-contents').firstElementChild.removeAttribute('id');
  byId('search-open').addEventListener('click', openSearch);
  byId('contents-open').addEventListener('click', () => byId('contents-dialog').showModal());
  searchInput.addEventListener('input', search);
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      const first = results.querySelector('a');
      if (first) { event.preventDefault(); first.focus(); }
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      const dialog = dialogs.find((item) => item.open);
      if (dialog) { event.preventDefault(); dialog.close(); }
      return;
    }
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey
      && !event.target.closest('input,textarea,select,[contenteditable]') && !dialogs.some((dialog) => dialog.open)) {
      event.preventDefault();
      openSearch();
    }
  });
  byId('print-chapter').addEventListener('click', () => window.print());
  const themeButton = byId('theme-toggle');
  function themeLabel() {
    const dark = document.documentElement.dataset.theme === 'dark';
    themeButton.setAttribute('aria-pressed', String(dark));
    themeButton.textContent = dark ? 'Light theme' : 'Dark theme';
  }
  themeLabel();
  themeButton.addEventListener('click', () => {
    document.documentElement.dataset.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    themeLabel();
  });
  document.addEventListener('click', async (event) => {
    const close = event.target.closest('[data-close]');
    if (close) { close.closest('dialog').close(); return; }
    const copy = event.target.closest('[data-copy]');
    if (copy) {
      const block = byId(copy.dataset.copy);
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard API is unavailable');
        await navigator.clipboard.writeText(block.textContent);
        announce('Example copied as text. Nothing was executed.');
      } catch {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(block);
        selection.removeAllRanges();
        selection.addRange(range);
        announce('Clipboard access unavailable. Example selected; use your browser copy command. Nothing was executed.');
      }
      return;
    }
    const anchor = event.target.closest('a[href^="#"]');
    if (!anchor) return;
    if (anchor.dataset.term) {
      event.preventDefault();
      const definition = byId(anchor.dataset.term);
      byId('term-title').textContent = definition.querySelector('h2').textContent;
      byId('term-description').textContent = definition.querySelector('p').textContent;
      byId('term-full-link').href = '#' + definition.id;
      byId('term-dialog').showModal();
      return;
    }
    dialogs.forEach((dialog) => { if (dialog.open) dialog.close(); });
    if (anchor.hash === location.hash) { event.preventDefault(); renderChapter(true); }
  });
  dialogs.forEach((dialog) => dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  }));
  window.addEventListener('hashchange', () => renderChapter(true));
  renderChapter(false);
})();
