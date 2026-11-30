import { BadRequestException } from '@nestjs/common';
export const MAX_EXPORT_ROWS = 5000;
export const MAX_EXPORT_BYTES = 8 * 1024 * 1024;
// Quote every cell and neutralize spreadsheet formulas, including after whitespace.
function cell(value: unknown) {
  const raw =
    typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '');
  return '"' + (/^\s*[=+@-]/u.test(raw) ? "'" + raw : raw).replaceAll('"', '""') + '"';
}
export function attendeeCsv(rows: Array<Array<unknown>>) {
  let bytes = 3;
  const lines: string[] = [];
  for (const row of rows) {
    const line = row.map(cell).join(',') + '\r\n';
    bytes += Buffer.byteLength(line, 'utf8');
    if (bytes > MAX_EXPORT_BYTES)
      throw new BadRequestException('Export is too large. Narrow the filters.');
    lines.push(line);
  }
  return '\uFEFF' + lines.join('');
}
