import bidiFactory from 'bidi-js';
const bidi = bidiFactory();
const arabic = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/u;
// Keep each run logical for Fontkit's Arabic shaping. Reordering characters
// first would make Fontkit reverse Arabic twice and break embedded Latin IDs.
function visualRuns(text: string) {
  const embedding = bidi.getEmbeddingLevels(text);
  const indices = Array.from({ length: text.length }, (_, index) => index);
  for (const [start, end] of bidi.getReorderSegments(text, embedding)) {
    const slice = indices.slice(start, end + 1).reverse();
    indices.splice(start, slice.length, ...slice);
  }
  // bidi-js 1.0.3's mirror helper takes the level array, unlike its reorder helper.
  const mirrored = bidi.getMirroredCharactersMap(text, embedding.levels);
  const runs: string[] = [];
  let current: number[] = [];
  const flush = () => {
    if (!current.length) return;
    const start = Math.min(...current),
      end = Math.max(...current);
    runs.push(
      Array.from(
        { length: end - start + 1 },
        (_, offset) => mirrored.get(start + offset) ?? text[start + offset]!,
      )
        .join('')
        .replace(/[\u2066-\u2069]/gu, ''),
    );
    current = [];
  };
  for (const index of indices) {
    const last = current.at(-1);
    if (
      last !== undefined &&
      (embedding.levels[last] !== embedding.levels[index] ||
        index - last !== (embedding.levels[index]! & 1 ? -1 : 1))
    )
      flush();
    current.push(index);
  }
  flush();
  return runs;
}
export function pdfParagraph(
  doc: PDFKit.PDFDocument,
  raw: string,
  size: number,
  color: string,
  locale: string,
  technicalValue?: string,
  align: 'left' | 'center' = 'center',
) {
  const clean = raw
    .normalize('NFC')
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '');
  // Only server-created technical values get LTR isolation. A numeric-only
  // UUID/date must retain its exact order alongside an Arabic label.
  const text =
    locale === 'ar' && technicalValue
      ? clean.replace(technicalValue, '\u2066' + technicalValue + '\u2069')
      : clean;
  doc.fillColor(color).fontSize(size);
  if (locale !== 'ar' && !arabic.test(text)) {
    doc.font('Helvetica').text(text, { align });
    return;
  }
  doc.font('VentroArabic');
  const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  // An explicit features array bypasses PDFKit's word-by-word layout cache,
  // which otherwise preserves LTR word order inside an Arabic shaping run.
  const features: [] = [];
  const measure = (line: string) =>
    visualRuns(line).reduce((sum, run) => sum + doc.widthOfString(run, { features }), 0);
  const draw = (line: string) => {
    const height = doc.currentLineHeight(true);
    if (doc.y + height > doc.page.height - doc.page.margins.bottom) doc.addPage();
    const y = doc.y,
      runs = visualRuns(line);
    let x = doc.page.margins.left + (align === 'center' ? (width - measure(line)) / 2 : 0);
    for (const run of runs) {
      const advance = doc.widthOfString(run, { features });
      doc.text(run, x, y, { lineBreak: false, features });
      x += advance;
    }
    doc.x = doc.page.margins.left;
    doc.y = y + height;
  };
  for (const block of text.split(/\r?\n/u)) {
    let line = '';
    for (const word of block.split(/\s+/u).filter(Boolean)) {
      const next = line ? line + ' ' + word : word;
      if (measure(next) <= width) {
        line = next;
        continue;
      }
      if (line) draw(line);
      line = '';
      // Long words are split at grapheme boundaries, preserving combining marks.
      for (const { segment } of new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(
        word,
      )) {
        if (line && measure(line + segment) > width) {
          draw(line);
          line = '';
        }
        line += segment;
      }
    }
    draw(line);
  }
}
