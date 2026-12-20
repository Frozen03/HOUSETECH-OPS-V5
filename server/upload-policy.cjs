const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_FILES = 10;

const STORED_EXT = {
  jpeg: '.jpg',
  png: '.png',
  webp: '.webp',
  heic: '.heic',
  pdf: '.pdf',
  xlsx: '.xlsx',
  xls: '.xls',
  csv: '.csv',
  dwg: '.dwg',
  dxf: '.dxf'
};

const ACCEPTED_EXT = {
  jpeg: new Set(['.jpg', '.jpeg']),
  png: new Set(['.png']),
  webp: new Set(['.webp']),
  heic: new Set(['.heic']),
  pdf: new Set(['.pdf']),
  xlsx: new Set(['.xlsx']),
  xls: new Set(['.xls']),
  csv: new Set(['.csv']),
  dwg: new Set(['.dwg']),
  dxf: new Set(['.dxf'])
};

const INLINE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf']);
const HEIC_BRANDS = new Set(['heic', 'heix', 'mif1', 'msf1']);
const VBA_NAME = Buffer.from('xl/vbaProject.bin');

function readBytes(file) {
  if (Buffer.isBuffer(file)) return file;
  if (Buffer.isBuffer(file?.buffer)) return file.buffer;
  if (file?.path) return fs.readFileSync(file.path);
  return Buffer.alloc(0);
}

function startsWith(buf, bytes) {
  if (buf.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) if (buf[i] !== bytes[i]) return false;
  return true;
}

function isHeic(buf) {
  if (buf.length < 12 || buf.subarray(4, 8).toString('ascii') !== 'ftyp') return false;
  if (HEIC_BRANDS.has(buf.subarray(8, 12).toString('ascii'))) return true;
  const boxSize = buf.readUInt32BE(0);
  const end = Math.min(buf.length, boxSize > 0 ? boxSize : buf.length);
  for (let i = 16; i + 4 <= end; i += 4) {
    if (HEIC_BRANDS.has(buf.subarray(i, i + 4).toString('ascii'))) return true;
  }
  return false;
}

function isDxf(buf) {
  let text;
  try { text = buf.toString('utf8'); }
  catch { return false; }
  return /^\uFEFF?\s*0[ \t]*\r?\n[ \t]*SECTION/.test(text);
}

function detectType(buf) {
  if (!buf.length) return null;
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === '%PDF') return 'pdf';
  if (startsWith(buf, [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])) return 'png';
  if (startsWith(buf, [0xFF, 0xD8, 0xFF])) return 'jpeg';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  if (isHeic(buf)) return 'heic';
  if (startsWith(buf, [0xD0, 0xCF, 0x11, 0xE0])) return 'xls';
  if (startsWith(buf, [0x50, 0x4B, 0x03, 0x04])) {
    if (buf.includes(VBA_NAME)) return null;
    return 'xlsx';
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'AC10') return 'dwg';
  if (buf.includes(0)) return null;
  if (isDxf(buf)) return 'dxf';
  return 'csv';
}

function checkUpload(file) {
  const original = String(file?.originalname || file?.originalName || '');
  const ext = path.extname(original).toLowerCase();
  const bytes = readBytes(file);
  const type = detectType(bytes);
  if (!type || !ACCEPTED_EXT[type].has(ext)) return { ok: false, error: 'UPLOAD_TYPE_DENIED' };
  return { ok: true, type, ext: STORED_EXT[type], size: bytes.length };
}

function denied() {
  const err = new Error('UPLOAD_TYPE_DENIED');
  err.code = 'UPLOAD_TYPE_DENIED';
  return err;
}

function fileFilter(req, file, cb) {
  const ext = path.extname(String(file?.originalname || '')).toLowerCase();
  const allowed = Object.values(ACCEPTED_EXT).some(set => set.has(ext));
  if (!allowed) return cb(denied());
  cb(null, true);
}

function moveFile(from, to, cb) {
  fs.rename(from, to, err => {
    if (!err) return cb();
    if (err.code !== 'EXDEV') return cb(err);
    fs.copyFile(from, to, copyErr => fs.unlink(from, () => cb(copyErr)));
  });
}

// Resize only newly uploaded, decodable photographs before persistent storage.
let photoQueue = Promise.resolve();
async function resizePhoto(file, type) {
  if (!['jpeg', 'png', 'webp', 'heic'].includes(type)) return null;
  const sharp = require('sharp');
  const input = sharp(file, { limitInputPixels: 100_000_000, sequentialRead: true });
  let meta;
  try { meta = await input.metadata(); }
  catch (err) {
    // Preserve legacy upload handling for unrecognizable or unsupported images.
    // These are not successfully decoded photographs.
    return null;
  }
  if (!meta.width || !meta.height) return null;
  const portrait = [5, 6, 7, 8].includes(meta.orientation);
  const width = portrait ? meta.height : meta.width;
  const height = portrait ? meta.width : meta.height;
  const bounds = width >= height ? [2560, 1440] : [1440, 2560];
  if (width <= bounds[0] && height <= bounds[1]) return null;
  const output = file + '.resized';
  const format = type === 'heic' ? 'jpeg' : type;
  try {
    let image = input.rotate().resize(bounds[0], bounds[1], { fit: 'inside', withoutEnlargement: true });
    if (format === 'jpeg') image = image.jpeg({ quality: 85, mozjpeg: true });
    else if (format === 'webp') image = image.webp({ quality: 85 });
    else image = image.png({ compressionLevel: 9 });
    await image.toFile(output);
    const size = fs.statSync(output).size;
    fs.renameSync(output, file);
    return { type: format, ext: STORED_EXT[format], size };
  } finally { try { fs.unlinkSync(output); } catch {} }
}
function queuePhoto(file, type) {
  const task = photoQueue.then(() => resizePhoto(file, type));
  photoQueue = task.catch(() => {});
  return task;
}

function policyStorage(destination, options = {}) {
  return {
    _handleFile(req, file, cb) {
      const tmp = path.join(os.tmpdir(), 'ht-upload-' + crypto.randomUUID());
      const out = fs.createWriteStream(tmp);
      let settled = false;
      const finish = (err, info) => {
        if (settled) return;
        settled = true;
        cb(err || null, info);
      };
      const fail = err => fs.unlink(tmp, () => finish(err));
      file.stream.on('error', err => { out.destroy(); fail(err); });
      out.on('error', fail);
      file.stream.on('limit', () => {
        file._htLimited = true;
        file.stream.unpipe(out);
        file.stream.resume();
        out.end();
      });
      out.on('finish', async () => {
        if (file._htLimited) return finish(null, { path: tmp, size: out.bytesWritten });
        let result;
        try { result = checkUpload({ originalname: file.originalname, path: tmp }); }
        catch (err) { return fail(err); }
        if (!result.ok) return fail(denied());
        if (options.resizePhotos) {
          try {
            const resized = await queuePhoto(tmp, result.type);
            if (resized) {
              if (result.type !== resized.type) {
                file.originalname = file.originalname.slice(0, -path.extname(file.originalname).length) + resized.ext;
                file.mimetype = 'image/jpeg';
              }
              result = { ...result, ...resized };
            }
          } catch (err) { return fail(err); }
        }
        destination(req, file, (destErr, dir) => {
          if (destErr) return fail(destErr);
          let filename;
          try {
            fs.mkdirSync(dir, { recursive: true });
            filename = crypto.randomUUID() + result.ext;
          } catch (err) { return fail(err); }
          const finalPath = path.join(dir, filename);
          moveFile(tmp, finalPath, moveErr => {
            if (moveErr) return fail(moveErr);
            finish(null, { path: finalPath, filename, size: result.size, destination: dir });
          });
        });
      });
      file.stream.pipe(out);
    },
    _removeFile(req, file, cb) {
      if (!file?.path) return cb(null);
      fs.unlink(file.path, err => cb(err && err.code !== 'ENOENT' ? err : null));
    }
  };
}

function cleanupRequestFiles(req) {
  const files = [];
  if (req.file) files.push(req.file);
  if (Array.isArray(req.files)) files.push(...req.files);
  else if (req.files && typeof req.files === 'object') {
    for (const list of Object.values(req.files)) if (Array.isArray(list)) files.push(...list);
  }
  for (const file of files) {
    if (!file?.path) continue;
    try { fs.unlinkSync(file.path); } catch {}
  }
}

function createUploader(destination, options = {}) {
  const dest = typeof destination === 'function'
    ? destination
    : (req, file, cb) => cb(null, destination);
  const instance = multer({
    storage: policyStorage(dest, options),
    limits: { fileSize: Math.min(options.fileSize ?? MAX_FILE_BYTES, MAX_FILE_BYTES), files: MAX_FILES },
    fileFilter
  });
  const wrap = middleware => (req, res, next) => middleware(req, res, err => {
    if (!err) return next();
    req.resume();
    cleanupRequestFiles(req);
    if (err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(413).json({ error: 'UPLOAD_TOO_LARGE' });
    }
    if (err.code === 'UPLOAD_TYPE_DENIED') return res.status(415).json({ error: 'UPLOAD_TYPE_DENIED' });
    return next(err);
  });
  return {
    single: name => wrap(instance.single(name)),
    array: (name, maxCount) => wrap(instance.array(name, maxCount)),
    fields: fields => wrap(instance.fields(fields)),
    any: () => wrap(instance.any())
  };
}

const SUMNIKI = { č: 'c', ć: 'c', š: 's', ž: 'z', đ: 'd', Č: 'C', Ć: 'C', Š: 'S', Ž: 'Z', Đ: 'D' };

function recoverUtf8Mojibake(value) {
  const source = String(value ?? '');
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) > 255) return source;
  }
  let high = false;
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) > 127) { high = true; break; }
  }
  if (!high) return source;
  let utf8;
  try {
    utf8 = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(source, 'latin1'));
  } catch {
    return source;
  }
  if (!utf8 || utf8 === source) return source;
  for (let i = 0; i < utf8.length; i++) {
    if (utf8.charCodeAt(i) > 127) return utf8;
  }
  return source;
}

function decodeUploadFilename(raw) {
  const recovered = recoverUtf8Mojibake(String(raw ?? '').replace(/\u0000/g, ''));
  const flat = recovered.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\\/g, '/');
  const base = flat.split('/').filter(part => part && part !== '.' && part !== '..').pop() || '';
  const named = base.replace(/^\.+/, '').trim();
  if (!named || named === '.' || named === '..') return '';
  return named;
}

function asciiFilename(name) {
  let out = '';
  for (const ch of String(name || '')) {
    if (SUMNIKI[ch]) { out += SUMNIKI[ch]; continue; }
    const code = ch.charCodeAt(0);
    if (code >= 32 && code < 127 && ch !== '"' && ch !== '\\' && ch !== '/' && ch !== ';') out += ch;
    else out += '_';
  }
  out = out.replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  return out || 'datoteka';
}

function encodeRFC5987(value) {
  return encodeURIComponent(String(value || '')).replace(/['()*]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
}

function contentDisposition(filename, options) {
  const inline = !!(options && options.inline);
  let name = decodeUploadFilename(filename).replace(/["\r\n]/g, '');
  if (!name) name = 'datoteka';
  const ascii = asciiFilename(name).replace(/["\r\n\\]/g, '');
  const type = inline ? 'inline' : 'attachment';
  return type + '; filename="' + (ascii || 'datoteka') + '"; filename*=UTF-8\'\'' + encodeRFC5987(name);
}

function exportFilename(parts, ext) {
  const bits = [];
  for (const part of (Array.isArray(parts) ? parts : [parts])) {
    const cleaned = recoverUtf8Mojibake(part)
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .trim()
      .replace(/\s+/g, '_');
    if (cleaned) bits.push(cleaned);
  }
  let base = bits.join('_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  if (!base) base = 'Izvoz';
  if (base.length > 150) base = base.slice(0, 150).replace(/_+$/, '');
  let extension = String(ext || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
  if (extension && !extension.startsWith('.')) extension = '.' + extension;
  if (extension === '.' || extension === '..') extension = '';
  if (extension && base.toLowerCase().endsWith(extension)) return base;
  return base + extension;
}

function withUtf8Bom(text) {
  const value = String(text ?? '');
  return value.charCodeAt(0) === 0xFEFF ? value : '\uFEFF' + value;
}

function applyDownloadHeaders(res, filePath, downloadName) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  const inline = INLINE_EXT.has(ext);
  const name = typeof downloadName === 'string' ? downloadName.trim() : '';
  if (!name) {
    if (inline) return;
    res.set('Content-Disposition', 'attachment');
    res.set('X-Content-Type-Options', 'nosniff');
    return;
  }
  res.set('Content-Disposition', contentDisposition(name, { inline }));
  res.set('X-Content-Type-Options', 'nosniff');
}

module.exports = {
  MAX_FILE_BYTES,
  MAX_FILES,
  checkUpload,
  fileFilter,
  createUploader,
  applyDownloadHeaders,
  decodeUploadFilename,
  contentDisposition,
  exportFilename,
  withUtf8Bom
};
