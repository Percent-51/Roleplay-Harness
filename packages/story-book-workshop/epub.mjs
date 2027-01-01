import { deflateRawSync } from 'node:zlib';
import { imageMediaType } from '../media-plugins/image-type.mjs';
import { isValidBase64 } from '../compatibility/base64.mjs';

const MiB = 1024 * 1024;
const limit = () => { throw Object.assign(new Error('成书超过容量限制，请分卷或缩小封面'), { code: 'STORY_BOOK_LIMIT' }); };
export function checkBookSize(meta, chapters) {
  if (chapters.length > 4096) limit();
  let total = 0, readable = false;
  for (const key of ['title', 'author', 'language', 'identifier', 'modified', 'description']) {
    const size = Buffer.byteLength(String(meta[key] ?? ''));
    if (size > (key === 'description' ? MiB : 4096)) limit();
    total += size;
  }
  for (const chapter of chapters) {
    if (typeof chapter?.content !== 'string' || typeof chapter.title !== 'string')
      throw Object.assign(new TypeError('章节标题与正文须为字符串'), { code: 'STORY_BOOK_CHAPTER_INVALID' });
    const size = Buffer.byteLength(chapter.content), title = Buffer.byteLength(chapter.title);
    total += size + title;
    if (size > 2 * MiB || total > 16 * MiB || title > 4096) limit();
    readable ||= !!chapter.content.trim();
  }
  if (!readable) throw Object.assign(new Error('没有可导出的正文'), { code: 'STORY_BOOK_EMPTY' });
}

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Minimal zero-dependency ZIP writer that strictly respects EPUB 3.0:
 * entries with `store: true` are written uncompressed (method 0, zero extra field).
 */
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const data = entry.render ? entry.render() : entry.data;
    const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const crc = crc32(rawBuf);
    const method = entry.store ? 0 : 8;
    const compBuf = method === 0 ? rawBuf : deflateRawSync(rawBuf);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, compBuf);
    centralParts.push(central);
    offset += local.length + compBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function xmlEsc(value) {
  return String(value ?? '')
    .toWellFormed().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/gu, '\ufffd')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseCoverInput(cover) {
  if (!cover) return null;
  const invalid = () => { throw Object.assign(new Error('封面须为本地 PNG、JPEG 或 WebP 图片'), { code: 'STORY_BOOK_COVER_INVALID' }); };
  let bytes = Buffer.isBuffer(cover) ? cover : cover.data, declared = cover.mimeType;
  if (typeof cover === 'string') {
    const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,/i.exec(cover);
    const encoded = match ? cover.slice(match[0].length) : cover;
    declared = match?.[1];
    if (encoded.length > 4 * Math.ceil(10 * MiB / 3)) limit();
    if (!isValidBase64(encoded)) invalid();
    bytes = Buffer.from(encoded, 'base64');
  }
  if (!Buffer.isBuffer(bytes)) invalid();
  if (bytes.length > 10 * MiB) limit();
  const mediaType = imageMediaType(bytes);
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[mediaType];
  if (!ext || declared && String(declared).toLowerCase().replace('image/jpg', 'image/jpeg') !== mediaType) invalid();
  return { bytes, mediaType, ext };
}

export function buildEpubBuffer(storyBook) {
  const meta = storyBook.metadata || {};
  const title = String(meta.title || '未命名互动小说').trim();
  const author = String(meta.author || '佚名').trim();
  const description = String(meta.description || '').trim();
  const language = String(meta.language || 'zh-CN').trim();
  const identifier = String(meta.identifier || `urn:uuid:story-book-${Date.now()}`).trim();
  const modified = String(meta.modified || new Date().toISOString().replace(/\.\d+Z$/, 'Z')).trim();
  const chapters = Array.isArray(storyBook.chapters) ? storyBook.chapters : [];
  checkBookSize(meta, chapters);
  const cover = parseCoverInput(meta.cover);

  const bookCss = [
    'body { font-family: "Noto Serif SC", "Songti SC", serif; line-height: 1.85; margin: 1.2em; color: #222; }',
    'h1, h2 { font-weight: 700; margin: 1.2em 0 0.8em; }',
    'p { text-indent: 2em; margin: 0 0 0.9em; }',
    '.cover-wrap { text-align: center; margin: 1em 0; }',
    '.cover-wrap img { max-width: 100%; height: auto; }',
  ].join('\n');

  const zipEntries = [
    // EPUB 3.0 mandatory first uncompressed entry
    { name: 'mimetype', data: Buffer.from('application/epub+zip', 'ascii'), store: true },
    {
      name: 'META-INF/container.xml',
      data: `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
    },
    { name: 'OEBPS/styles/book.css', data: bookCss },
  ];

  const manifestItems = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '<item id="css" href="styles/book.css" media-type="text/css"/>',
  ];
  const spineItems = [];
  const navLis = [];
  const ncxNavPoints = [];
  let playOrder = 1;

  if (cover) {
    const coverHref = `images/cover.${cover.ext}`;
    zipEntries.push({ name: `OEBPS/${coverHref}`, data: cover.bytes, store: true });
    manifestItems.push(`<item id="cover-image" href="${coverHref}" media-type="${cover.mediaType}" properties="cover-image"/>`);
    manifestItems.push('<item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml"/>');
    spineItems.push('<itemref idref="cover-page"/>');
    zipEntries.push({
      name: 'OEBPS/cover.xhtml',
      data: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${xmlEsc(language)}">
<head><meta charset="utf-8"/><title>${xmlEsc(title)}</title><link rel="stylesheet" type="text/css" href="styles/book.css"/></head>
<body><div class="cover-wrap"><img src="${coverHref}" alt="${xmlEsc(title)}"/><h1>${xmlEsc(title)}</h1></div></body>
</html>`,
    });
  }

  chapters.forEach((ch, idx) => {
    const fileId = `ch-${String(idx + 1).padStart(3, '0')}`;
    const href = `chapter-${String(idx + 1).padStart(3, '0')}.xhtml`;
    const paragraphsHtml = () => `<p>${xmlEsc(ch.content.trim()).replace(/\n+/g, breaks =>
      breaks.length > 1 ? '</p>\n    <p>' : '<br/>')}</p>`;

    zipEntries.push({
      name: `OEBPS/${href}`,
      render: () => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${xmlEsc(language)}">
<head><meta charset="utf-8"/><title>${xmlEsc(ch.title)}</title><link rel="stylesheet" type="text/css" href="styles/book.css"/></head>
<body>
  <section>
    <h2>${xmlEsc(ch.title)}</h2>
    ${paragraphsHtml()}
  </section>
</body>
</html>`,
    });
    manifestItems.push(`<item id="${fileId}" href="${href}" media-type="application/xhtml+xml"/>`);
    spineItems.push(`<itemref idref="${fileId}"/>`);
    navLis.push(`      <li><a href="${href}">${xmlEsc(ch.title)}</a></li>`);
    ncxNavPoints.push(`    <navPoint id="navPoint-${playOrder}" playOrder="${playOrder}">
      <navLabel><text>${xmlEsc(ch.title)}</text></navLabel>
      <content src="${href}"/>
    </navPoint>`);
    playOrder++;
  });

  zipEntries.push({
    name: 'OEBPS/nav.xhtml',
    data: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${xmlEsc(language)}">
<head><meta charset="utf-8"/><title>目录</title><link rel="stylesheet" type="text/css" href="styles/book.css"/></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>目录</h1>
    <ol>
${navLis.join('\n')}
    </ol>
  </nav>
</body>
</html>`,
  });

  zipEntries.push({
    name: 'OEBPS/toc.ncx',
    data: `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${xmlEsc(identifier)}"/>
    <meta name="dtb:depth" content="1"/>
  </head>
  <docTitle><text>${xmlEsc(title)}</text></docTitle>
  <navMap>
${ncxNavPoints.join('\n')}
  </navMap>
</ncx>`,
  });

  zipEntries.push({
    name: 'OEBPS/content.opf',
    data: `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${xmlEsc(language)}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">${xmlEsc(identifier)}</dc:identifier>
    <dc:title>${xmlEsc(title)}</dc:title>
    <dc:creator>${xmlEsc(author)}</dc:creator>
    <dc:language>${xmlEsc(language)}</dc:language>
    ${description ? `<dc:description>${xmlEsc(description)}</dc:description>` : ''}
    <meta property="dcterms:modified">${xmlEsc(modified)}</meta>
  </metadata>
  <manifest>
    ${manifestItems.join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${spineItems.join('\n    ')}
  </spine>
</package>`,
  });

  return buildZip(zipEntries);
}
