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

function policyStorage(destination) {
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
      out.on('finish', () => {
        if (file._htLimited) return finish(null, { path: tmp, size: out.bytesWritten });
        let result;
        try { result = checkUpload({ originalname: file.originalname, path: tmp }); }
        catch (err) { return fail(err); }
        if (!result.ok) return fail(denied());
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

function createUploader(destination) {
  const dest = typeof destination === 'function'
    ? destination
    : (req, file, cb) => cb(null, destination);
  const instance = multer({
    storage: policyStorage(dest),
    limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES },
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

function applyDownloadHeaders(res, filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (INLINE_EXT.has(ext)) return;
  res.set('Content-Disposition', 'attachment');
  res.set('X-Content-Type-Options', 'nosniff');
}

module.exports = {
  MAX_FILE_BYTES,
  MAX_FILES,
  checkUpload,
  fileFilter,
  createUploader,
  applyDownloadHeaders
};
