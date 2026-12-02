// A small, deliberately boring Markdown renderer.
//
// The whole document is HTML-escaped before anything else happens, so every
// tag in the output is one this file wrote itself. That makes the preview safe
// by construction rather than by filtering afterwards.

const ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (char) => ESCAPE_MAP[char]);
}

function splitFrontmatter(source) {
  const match = source.match(/^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/);
  return match ? source.slice(match[0].length) : source;
}

// ---------------------------------------------------------------- inline

function renderInline(text, options) {
  const codes = [];

  let html = text.replace(/`([^`\n]+)`/g, (_match, code) => {
    codes.push(code);
    return `\u0000C${codes.length - 1}\u0000`;
  });

  // [[Note]], [[Note|label]], [[Note#Heading]], [[Note^block]]
  html = html.replace(/\[\[([^\]\n]+)\]\]/g, (_match, inner) => {
    const pipe = inner.indexOf('|');
    const label = pipe === -1 ? '' : inner.slice(pipe + 1).trim();
    const raw = (pipe === -1 ? inner : inner.slice(0, pipe)).trim();
    const cut = raw.search(/[#^]/);
    const name = (cut === -1 ? raw : raw.slice(0, cut)).trim();
    const anchor = cut === -1 ? '' : raw.slice(cut);
    const shown = label || name || anchor.replace(/^[#^]/, '');
    const resolved = options.resolveLink ? options.resolveLink(name) : null;
    const className = resolved ? 'wikilink' : 'wikilink is-missing';
    return `<a class="${className}" href="#" data-wikilink="${name}" data-anchor="${anchor}">${shown}</a>`;
  });

  html = html.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (_match, alt, src) => {
    const safe = /^(https?:|data:image\/)/i.test(src) || /^[\w./-]+$/.test(src);
    if (!safe) return alt;
    return `<img src="${src}" alt="${alt}" loading="lazy">`;
  });

  html = html.replace(/\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (_match, label, href) => {
    const external = /^(https?:|mailto:)/i.test(href);
    const safe = external || /^(#|\/|\.\/|[\w./-]+$)/.test(href);
    if (!safe) return label;
    const attrs = external ? ' class="external" rel="noreferrer"' : '';
    return `<a href="${href}"${attrs}>${label || href}</a>`;
  });

  html = html.replace(/(^|[\s(])(https?:\/\/[^\s<)"]+)/g, (_match, lead, url) => {
    return `${lead}<a href="${url}" class="external" rel="noreferrer">${url}</a>`;
  });

  html = html
    .replace(/\*\*([^\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^\n]+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+?)\*/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_([^_\n]+?)_/g, '$1<em>$2</em>')
    .replace(/~~([^\n]+?)~~/g, '<del>$1</del>');

  html = html.replace(/(^|[\s(])#([\p{L}_][\p{L}\p{N}_/-]*)/gu, (_match, lead, tag) => {
    return `${lead}<span class="tag" data-tag="${tag}">#${tag}</span>`;
  });

  return html.replace(/\u0000C(\d+)\u0000/g, (_match, index) => `<code>${codes[Number(index)]}</code>`);
}

// ---------------------------------------------------------------- blocks

function isTableSeparator(line) {
  return /^\s*\|?[\s:|-]*-[\s:|-]*\|[\s:|-]*$/.test(line) && /^[\s|:-]+$/.test(line);
}

function splitRow(line) {
  return line
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function buildList(items, start, indent, options) {
  const ordered = items[start].ordered;
  let html = ordered ? '<ol>' : '<ul>';
  let i = start;

  while (i < items.length) {
    const item = items[i];
    if (item.indent < indent) break;
    if (item.indent > indent) {
      i += 1;
      continue;
    }

    let childStart = i + 1;
    while (childStart < items.length && items[childStart].indent > item.indent) childStart += 1;
    const children =
      childStart > i + 1 ? buildList(items, i + 1, items[i + 1].indent, options) : '';

    const task = item.content.match(/^\[([ xX])\]\s+([\s\S]*)$/);
    if (task) {
      const checked = task[1].toLowerCase() === 'x' ? ' checked' : '';
      html += `<li class="task-list"><input type="checkbox" disabled${checked}>${renderInline(
        task[2],
        options
      )}${children}</li>`;
    } else {
      html += `<li>${renderInline(item.content, options)}${children}</li>`;
    }

    i = childStart;
  }

  html += ordered ? '</ol>' : '</ul>';
  return html;
}

function collectList(lines, start) {
  const items = [];
  let i = start;

  while (i < lines.length) {
    const line = lines[i];
    const match = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (match) {
      items.push({
        indent: match[1].replace(/\t/g, '  ').length,
        ordered: /^\d/.test(match[2]),
        content: match[3],
      });
      i += 1;
      continue;
    }
    if (items.length && line.trim() && /^\s{2,}\S/.test(line)) {
      items[items.length - 1].content += ` ${line.trim()}`;
      i += 1;
      continue;
    }
    break;
  }

  return { items, next: i };
}

function startsBlock(line) {
  return (
    /^\s*(```|~~~)/.test(line) ||
    /^(#{1,6})\s+/.test(line) ||
    /^\s*>/.test(line) ||
    /^\s*([-*+]|\d+[.)])\s+/.test(line) ||
    /^\s*([-*_])(\s*\1){2,}\s*$/.test(line)
  );
}

function renderBlocks(escaped, options) {
  const lines = escaped.split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const fence = line.match(/^\s*(```|~~~)\s*([\w-]*)\s*$/);
    if (fence) {
      const marker = fence[1];
      const language = fence[2];
      const buffer = [];
      i += 1;
      while (i < lines.length && !new RegExp(`^\\s*${marker}\\s*$`).test(lines[i])) {
        buffer.push(lines[i]);
        i += 1;
      }
      i += 1;
      const className = language ? ` class="language-${language}"` : '';
      out.push(`<pre><code${className}>${buffer.join('\n')}</code></pre>`);
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level}>${renderInline(heading[2].trim(), options)}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push('<hr>');
      i += 1;
      continue;
    }

    if (/^\s*>/.test(line)) {
      const buffer = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        buffer.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      out.push(`<blockquote>${renderBlocks(buffer.join('\n'), options)}</blockquote>`);
      continue;
    }

    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const { items, next } = collectList(lines, i);
      out.push(buildList(items, 0, items[0].indent, options));
      i = next;
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      let table = '<table><thead><tr>';
      for (const cell of header) table += `<th>${renderInline(cell, options)}</th>`;
      table += '</tr></thead><tbody>';
      for (const row of rows) {
        table += '<tr>';
        for (let c = 0; c < header.length; c += 1) {
          table += `<td>${renderInline(row[c] || '', options)}</td>`;
        }
        table += '</tr>';
      }
      table += '</tbody></table>';
      out.push(table);
      continue;
    }

    const paragraph = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) {
      if (lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) break;
      paragraph.push(lines[i]);
      i += 1;
    }
    out.push(`<p>${paragraph.map((row) => renderInline(row, options)).join('<br>')}</p>`);
  }

  return out.join('\n');
}

export function renderMarkdown(source, options = {}) {
  const body = splitFrontmatter(String(source || ''));
  return renderBlocks(escapeHtml(body), options);
}

export function firstLineTitle(source) {
  const body = splitFrontmatter(String(source || ''));
  const heading = body.match(/^#\s+(.+)$/m);
  return heading ? heading[1].trim() : '';
}
