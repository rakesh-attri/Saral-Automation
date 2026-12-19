import type { ReactNode } from 'react';

/**
 * A small Markdown renderer for Help → Quick start and What's new (M12a-4): headings, paragraphs,
 * bullet and numbered lists (one level of nesting), fenced code, images, and inline bold, italic,
 * code and links. Builds React elements (never HTML strings).
 */
export interface MiniMarkdownOptions {
  /** URL for an image path in the text; undefined shows the alt text instead. */
  image?: (src: string) => string | undefined;
  /** A link was clicked (external links open through the host, not in Studio). */
  onLink?: (href: string) => void;
}

type Block =
  | { kind: 'h'; level: number; text: string }
  | { kind: 'p'; text: string }
  | { kind: 'img'; alt: string; src: string }
  | { kind: 'code'; text: string }
  | { kind: 'list'; ordered: boolean; items: { text: string; children: string[] }[] };

const LIST = /^(\s*)([-*]|\d+\.)\s+(.*)$/;

export function parseBlocks(md: string): Block[] {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: 'p', text: para.join(' ') });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (line.startsWith('```')) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !(lines[i] ?? '').startsWith('```')) code.push(lines[i] ?? '');
      out.push({ kind: 'code', text: code.join('\n') });
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      out.push({ kind: 'h', level: h[1]?.length ?? 1, text: h[2] ?? '' });
      continue;
    }
    const img = /^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/.exec(line.trim());
    if (img) {
      flush();
      out.push({ kind: 'img', alt: img[1] ?? '', src: img[2] ?? '' });
      continue;
    }
    const li = LIST.exec(line);
    if (li) {
      flush();
      const ordered = /\d/.test(li[2] ?? '');
      const indent = (li[1] ?? '').length;
      const last = out[out.length - 1];
      if (indent >= 2 && last?.kind === 'list' && last.items.length) {
        last.items[last.items.length - 1]?.children.push(li[3] ?? '');
      } else if (last?.kind === 'list' && last.ordered === ordered && indent < 2) {
        last.items.push({ text: li[3] ?? '', children: [] });
      } else out.push({ kind: 'list', ordered, items: [{ text: li[3] ?? '', children: [] }] });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    // A continuation line of a list item (indented, not a new item).
    const last = out[out.length - 1];
    if (!para.length && /^\s{2,}\S/.test(line) && last?.kind === 'list') {
      const item = last.items[last.items.length - 1];
      if (item) {
        if (item.children.length) item.children[item.children.length - 1] += ` ${line.trim()}`;
        else item.text += ` ${line.trim()}`;
      }
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return out;
}

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/;

export function inline(text: string, opts: MiniMarkdownOptions = {}, key = 'i'): ReactNode[] {
  const parts = text.split(INLINE).filter((p) => p !== '');
  return parts.map((p, i) => {
    const k = `${key}-${i}`;
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4)
      return <strong key={k}>{inline(p.slice(2, -2), opts, k)}</strong>;
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2)
      return <code key={k}>{p.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(p);
    if (link) {
      const href = link[2] ?? '';
      if (/^https?:\/\//.test(href) && opts.onLink)
        return (
          <a
            key={k}
            href={href}
            title={href}
            onClick={(e) => {
              e.preventDefault();
              opts.onLink?.(href);
            }}
          >
            {link[1]}
          </a>
        );
      return (
        <span key={k} className="md-ref" title={href}>
          {link[1]}
        </span>
      );
    }
    if (
      ((p.startsWith('*') && p.endsWith('*')) || (p.startsWith('_') && p.endsWith('_'))) &&
      p.length > 2
    )
      return <em key={k}>{inline(p.slice(1, -1), opts, k)}</em>;
    return p;
  });
}

export function MiniMarkdown({ text, ...opts }: { text: string } & MiniMarkdownOptions) {
  return (
    <div className="mini-md">
      {parseBlocks(text).map((b, i) => {
        const k = `b${i}`;
        switch (b.kind) {
          case 'h': {
            const H = (['h3', 'h3', 'h4', 'h5', 'h6'] as const)[b.level] ?? 'h6';
            return <H key={k}>{inline(b.text, opts, k)}</H>;
          }
          case 'p':
            return <p key={k}>{inline(b.text, opts, k)}</p>;
          case 'code':
            return (
              <pre key={k}>
                <code>{b.text}</code>
              </pre>
            );
          case 'img': {
            const url = opts.image?.(b.src);
            return url ? (
              <figure key={k}>
                <img src={url} alt={b.alt} loading="lazy" />
                <figcaption>{b.alt}</figcaption>
              </figure>
            ) : (
              <p key={k} className="muted">
                [{b.alt}]
              </p>
            );
          }
          case 'list': {
            const L = b.ordered ? 'ol' : 'ul';
            return (
              <L key={k}>
                {b.items.map((it, j) => (
                  <li key={j}>
                    {inline(it.text, opts, `${k}-${j}`)}
                    {it.children.length > 0 && (
                      <ul>
                        {it.children.map((c, n) => (
                          <li key={n}>{inline(c, opts, `${k}-${j}-${n}`)}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </L>
            );
          }
        }
      })}
    </div>
  );
}

/** The newest `count` `## ` sections of a CHANGELOG (What's new). */
export function latestSections(changelog: string, count: number): string {
  const parts = changelog.replace(/\r\n/g, '\n').split(/\n(?=## )/);
  const sections = parts.filter((p) => p.startsWith('## '));
  // The CHANGELOG appends: the newest sections are last.
  return sections.slice(-count).reverse().join('\n\n');
}
