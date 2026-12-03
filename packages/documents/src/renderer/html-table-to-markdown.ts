/** Convert the first HTML table in clipboard markup to a GFM table.
 *
 *  Clipboard HTML is untrusted; this only extracts text and link URLs, and
 *  never injects tags or attributes into the Markdown document.
 */
export function htmlTableToMarkdown(html: string): string | null {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const table = parsed.querySelector('table');
  if (!table) return null;

  const rows = Array.from(table.rows)
    .map(row => Array.from(row.cells).map(cell => cellText(cell)))
    .filter(cells => cells.length > 0);
  if (rows.length === 0) return null;

  const columns = Math.max(...rows.map(cells => cells.length));
  const normalized = rows.map(cells => Array.from({ length: columns }, (_, i) => cells[i] ?? ''));
  const [header, ...body] = normalized;
  if (!header) return null;

  const delimiter = formatRow(Array.from({ length: columns }, () => '---'));
  const lines = [formatRow(header), delimiter, ...body.map(formatRow)];
  return lines.join('\n');
}

function formatRow(cells: string[]): string {
  return `| ${cells.join(' | ')} |`;
}

function cellText(cell: HTMLTableCellElement): string {
  const clone = cell.cloneNode(true) as HTMLTableCellElement;
  clone.querySelectorAll('script, style, template').forEach(node => node.remove());
  const parts: string[] = [];
  clone.querySelectorAll<HTMLElement>('[href]').forEach(link => {
    const href = link.getAttribute('href') ?? '';
    if (/^(https?:\/\/|mailto:)/i.test(href)) {
      parts.push(`[${link.textContent?.trim() || href}](${href})`);
    }
  });
  clone.querySelectorAll('br').forEach(node => node.replaceWith(document.createTextNode(' ')));
  const text = (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
  const markdown = parts.length > 0 && text
    ? parts.join(' ')
    : text;
  return markdown
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|');
}
