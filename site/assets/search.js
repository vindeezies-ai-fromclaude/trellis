// Client-side search over the generated index.
//
// The index is small because it holds only what a person would search: titles,
// tags, authors, excerpts and the first stretch of each body. The whole site is
// static, so this is the only "backend" there is.

const input = document.getElementById('search');
const grid = document.querySelector('.grid');

// A project site on GitHub Pages is served from a subpath, so nothing here may
// assume the domain root. The builder writes the prefix onto <html>.
const BASE = (document.documentElement.dataset.base || '').replace(/\/+$/, '');

if (input && grid) {
  let indexPromise = null;

  const load = () => {
    if (!indexPromise) {
      indexPromise = fetch(`${BASE}/search-index.json`)
        .then((response) => (response.ok ? response.json() : []))
        .catch(() => []);
    }
    return indexPromise;
  };

  const original = grid.innerHTML;

  const terms = (query) =>
    query
      .toLowerCase()
      .split(/\s+/)
      .map((term) => term.replace(/^#/, ''))
      .filter(Boolean);

  const score = (entry, words) => {
    const title = entry.title.toLowerCase();
    const tags = entry.tags.join(' ').toLowerCase();
    const author = String(entry.author || '').toLowerCase();
    const text = String(entry.text || '').toLowerCase();
    const excerpt = String(entry.excerpt || '').toLowerCase();

    let total = 0;
    let matched = false;

    for (const word of words) {
      let points = 0;
      if (title.includes(word)) points += 10;
      if (tags.includes(word)) points += 8;
      if (author.includes(word)) points += 4;
      if (excerpt.includes(word)) points += 3;
      if (text.includes(word)) points += 1;
      if (points) matched = true;
      total += points;
    }

    return matched ? total : 0;
  };

  const card = (entry) => {
    const href = `${BASE}/s/${encodeURIComponent(entry.id)}/`;
    const tags = entry.tags
      .slice(0, 4)
      .map((tag) => `<span class="chip">#${tag}</span>`)
      .join('');
    return `<a class="card" href="${href}">
  <h2>${escapeText(entry.title)}</h2>
  <p>${escapeText(entry.excerpt || '')}</p>
  <div class="meta"><span>${escapeText(entry.author || '')}</span>${tags}</div>
</a>`;
  };

  const escapeText = (value) =>
    String(value).replace(/[&<>"']/g, (character) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    })[character]);

  let timer = null;

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const query = input.value.trim();

      if (!query) {
        grid.innerHTML = original;
        history.replaceState(null, '', window.location.pathname);
        return;
      }

      const words = terms(query);
      const entries = await load();
      const hits = entries
        .map((entry) => ({ entry, points: score(entry, words) }))
        .filter((hit) => hit.points > 0)
        .sort((a, b) => b.points - a.points)
        .slice(0, 60);

      grid.innerHTML = hits.length
        ? hits.map((hit) => card(hit.entry)).join('')
        : `<p class="empty">Nothing matches “${escapeText(query)}”.</p>`;
    }, 120);
  });

  // A query in the URL survives a reload and can be shared.
  const initial = new URLSearchParams(window.location.search).get('q');
  if (initial) {
    input.value = initial;
    input.dispatchEvent(new Event('input'));
  }

  // Keyboard: "/" focuses search from anywhere, as on most docs sites.
  document.addEventListener('keydown', (event) => {
    const typing = /^(input|textarea|select)$/i.test(document.activeElement.tagName);
    if (event.key === '/' && !typing) {
      event.preventDefault();
      input.focus();
    }
  });

  // Escape clears the search, wherever the caret is.
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      input.value = '';
      input.dispatchEvent(new Event('input'));
      input.blur();
    }
  });
}
