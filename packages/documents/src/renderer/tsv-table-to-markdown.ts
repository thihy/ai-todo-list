/** Convert clipboard tab-separated text (Excel / spreadsheet fallback) to GFM.
 *
 *  Only multi-row, multi-column clipboard content is converted so ordinary
 *  text containing a tab still uses the textarea's default paste behavior.
 */
export function tsvTableToMarkdown(text: string): string | null {
  const rows = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.split('\t').map(cell => cell.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\n/g, '<br>')))
    .filter(cells => cells.some(cell => cell.trim()));
  if (rows.length < 2) return null;

  const columns = Math.max(...rows.map(cells => cells.length));
  if (columns < 2) return null;

  const normalized = rows.map(cells => Array.from({ length: columns }, (_, index) => cells[index] ?? ''));
  const [header, ...body] = normalized;
  const delimiter = Array.from({ length: columns }, () => '---').join(' | ');
  return [
    `| ${header.join(' | ')} |`,
    `| ${delimiter} |`,
    ...body.map(cells => `| ${cells.join(' | ')} |`),
  ].join('\n');
}
