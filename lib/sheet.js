import { zip } from './zip.js';
import { decodeXml } from './xml.js';
// Writes and reads small Excel files (.xlsx). One sheet with texts only, so nothing in it can act as a formula.
const letters = i => (i >= 26 ? letters(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26);
// XML has no control characters, so Excel writes them as "_x0007_".
const encode = text => text.replace(/_(?=x[\da-f]{4}_)/gi, '_x005F_').replace(/[\x00-\x08\x0b-\x1f\ufffe\uffff]/g, char => '_x' + char.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase() + '_')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const decode = text => decodeXml(text).replace(/_x([\da-f]{4})_/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PACKAGE = 'http://schemas.openxmlformats.org/package/2006/';
export const CELL_LIMIT = 32767;

/** Rows are lists of texts, the first one is the head. Column styles: 0 plain, 1 to fill in, 2 small print. Returns the parts of the file. */
export function writeSheet(rows, columns, name = 'Texts', date) {
  const cell = (text, column, row) => '<c r="' + letters(column) + (row + 1) + '" s="' + (row ? columns[column].style + 2 : 1) + '" t="inlineStr"><is><t xml:space="preserve">' + encode(text) + '</t></is></c>';
  const area = 'A1:' + letters(columns.length - 1) + rows.length;
  const font = more => '<font><sz val="11"/>' + more + '<name val="Calibri"/></font>', fill = color => '<fill><patternFill patternType="solid"><fgColor rgb="' + color + '"/></patternFill></fill>';
  const style = (fonts, fills) => '<xf numFmtId="49" fontId="' + fonts + '" fillId="' + fills + '" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>';
  const files = {
    '[Content_Types].xml': '<Types xmlns="' + PACKAGE + 'content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      [['workbook', 'sheet.main'], ['styles', 'styles'], ['worksheets/sheet1', 'worksheet']].map(([path, type]) => '<Override PartName="/xl/' + path + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.' + type + '+xml"/>').join('') + '</Types>',
    '_rels/.rels': '<Relationships xmlns="' + PACKAGE + 'relationships"><Relationship Id="rId1" Type="' + OFFICE + '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<workbook xmlns="' + MAIN + '" xmlns:r="' + OFFICE + '"><sheets><sheet name="' + encode(name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31)) + '" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="' + PACKAGE + 'relationships"><Relationship Id="rId1" Type="' + OFFICE + '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + OFFICE + '/styles" Target="styles.xml"/></Relationships>',
    'xl/styles.xml': '<styleSheet xmlns="' + MAIN + '"><fonts count="3">' + font('') + font('<b/>').replace(/(<sz[^>]*>)(<b\/>)/, '$2$1') + font('<color rgb="FF6B6B6B"/>') + '</fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' + fill('FFEDEDED') + fill('FFFFF8D6') +
      '</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' + style(1, 2) + style(0, 0) + style(0, 3) + style(2, 0) + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
    'xl/worksheets/sheet1.xml': '<worksheet xmlns="' + MAIN + '"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' + columns.map(({ width }, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + width + '" customWidth="1"/>').join('') + '</cols><sheetData>' +
      rows.map((row, y) => '<row r="' + (y + 1) + '">' + row.map((text, x) => cell(text, x, y)).join('') + '</row>').join('') + '</sheetData><autoFilter ref="' + area + '"/></worksheet>'
  };
  const encoder = new TextEncoder();
  return zip(Object.entries(files).map(([path, text]) => [path, encoder.encode(HEAD + text)]), date);
}

const LIMIT = 100_000_000;
async function unzip(bytes, wanted) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), files = new Map();
  let end = bytes.length - 22, total = 0;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not an Excel file (.xlsx)');
  for (let i = 0, at = view.getUint32(end + 16, true), count = view.getUint16(end + 10, true); i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('a damaged Excel file');
    const method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true), length = view.getUint16(at + 28, true), start = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + length));
    at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (!wanted.test(name)) continue;
    const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true), data = bytes.subarray(from, from + size);
    if (method !== 0 && method !== 8) throw new Error('an Excel file with unknown compression');
    const parts = [];
    for await (const part of method ? new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')) : [data]) {
      // A tiny file can hold gigabytes.
      if ((total += part.length) > LIMIT) throw new Error('an Excel file that is too large');
      parts.push(part);
    }
    // Some programs write <x:row> in place of <row>.
    files.set(name, (await new Blob(parts).text()).replace(/<(\/?)x:/g, '<$1'));
  }
  return files;
}

const words = xml => decode([...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map(([, text]) => text).join(''));

/** The sheets of an Excel file, each as rows of texts. */
export async function readSheets(data) {
  const files = await unzip(new Uint8Array(data), /^xl\/(?:sharedStrings|worksheets\/[^/]+)\.xml$/i).catch(error => { throw error instanceof RangeError || error instanceof TypeError ? new Error('a damaged Excel file') : error; });
  const shared = [...(files.get('xl/sharedStrings.xml') ?? '').matchAll(/<si\s*\/>|<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map(([, text = '']) => words(text));
  return [...files].filter(([name]) => /worksheets/i.test(name)).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })).map(([, sheet]) =>
    [...sheet.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].map(([, row = '']) => {
      const cells = [];
      for (const [, attributes, inside = ''] of row.matchAll(/<c\b((?:[^>"]|"[^"]*")*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const name = /\br="([A-Z]+)\d+"/.exec(attributes)?.[1], type = /\bt="(\w+)"/.exec(attributes)?.[1];
        const column = name ? [...name].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1 : cells.length;
        if (column > 200) continue;
        const value = /<v(?:\s[^>]*)?>([^<]*)<\/v>/.exec(inside)?.[1] ?? '';
        cells[column] = type === 's' ? shared[Number(value)] ?? '' : type === 'inlineStr' ? words(inside) : type === 'b' ? (value === '1' ? 'TRUE' : 'FALSE') : type === 'e' ? '' : decode(value);
      }
      return Array.from(cells, text => text ?? '');
    }));
}
