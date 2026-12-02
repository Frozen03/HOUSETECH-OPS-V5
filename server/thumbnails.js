const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');

sharp.cache(false);
sharp.concurrency(1);

const THUMB_NAME_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/i;

function getThumbsDir(dataDir) {
  return path.join(dataDir, 'uploads-thumbs');
}

function resolveThumbPath(dataDir, thumbName) {
  if (typeof thumbName !== 'string' || !THUMB_NAME_RE.test(thumbName)) return null;
  const dir = path.resolve(getThumbsDir(dataDir));
  const resolved = path.resolve(dir, thumbName);
  const rel = path.relative(dir, resolved);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
  if (path.basename(resolved) !== thumbName) return null;
  return path.join(getThumbsDir(dataDir), thumbName);
}

function sniffImage(srcPath) {
  let fd;
  try {
    fd = fs.openSync(srcPath, 'r');
    const buf = Buffer.alloc(12);
    const n = fs.readSync(fd, buf, 0, 12, 0);
    const b = buf.subarray(0, n);
    if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47 && b[4] === 0x0D && b[5] === 0x0A && b[6] === 0x1A && b[7] === 0x0A) return 'png';
    if (b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpeg';
    if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }
}

let pending = Promise.resolve();
function enqueue(task) {
  const run = pending.then(task, task);
  pending = run.then(() => {}, () => {});
  return run;
}

async function renderThumbnail(srcPath, dataDir) {
  let dest = null;
  try {
    if (!sniffImage(srcPath)) return null;
    const dir = getThumbsDir(dataDir);
    fs.mkdirSync(dir, { recursive: true });
    const thumb = crypto.randomUUID() + '.webp';
    dest = path.join(dir, thumb);
    await sharp(srcPath, { limitInputPixels: 50_000_000, sequentialRead: true, animated: false })
      .resize(400, 400, { fit: 'inside', withoutEnlargement: true })
      .webp()
      .toFile(dest);
    return { thumb };
  } catch {
    if (dest) {
      try { fs.unlinkSync(dest); } catch { /* ignore */ }
    }
    return null;
  }
}

function createThumbnail(srcPath, dataDir) {
  return enqueue(() => renderThumbnail(srcPath, dataDir));
}

const uploadThumbIndexes = new Map();

function normalizeUploadUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('/uploads/')) return null;
  if (url.includes('\\') || url.includes('\0') || url.includes('..')) return null;
  let name = url.slice('/uploads/'.length);
  if (!name || name.includes('/') || name.includes('?') || name.includes('#')) return null;
  try { name = decodeURIComponent(name); } catch { return null; }
  if (!name || name !== path.basename(name) || name.includes('/') || name.includes('\\') || name.includes('\0') || name.includes('..')) return null;
  return '/uploads/' + name;
}

function indexFile(dataDir) {
  return path.join(getThumbsDir(dataDir), 'index.json');
}

function indexKey(dataDir) {
  return path.resolve(String(dataDir));
}

function loadUploadThumbIndex(dataDir) {
  const key = indexKey(dataDir);
  const cached = uploadThumbIndexes.get(key);
  if (cached) return cached;
  const map = new Map();
  try {
    const parsed = JSON.parse(fs.readFileSync(indexFile(dataDir), 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [rawUrl, rawThumb] of Object.entries(parsed)) {
        const url = normalizeUploadUrl(rawUrl);
        if (!url || typeof rawThumb !== 'string' || !THUMB_NAME_RE.test(rawThumb) || !resolveThumbPath(dataDir, rawThumb)) continue;
        map.set(url, rawThumb);
      }
    }
  } catch { /* missing or unreadable index */ }
  uploadThumbIndexes.set(key, map);
  return map;
}

function persistUploadThumbIndex(dataDir, map) {
  const dir = getThumbsDir(dataDir);
  fs.mkdirSync(dir, { recursive: true });
  const file = indexFile(dataDir);
  const temporary = file + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
  const body = {};
  for (const key of [...map.keys()].sort()) body[key] = map.get(key);
  try {
    fs.writeFileSync(temporary, JSON.stringify(body));
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function recordUploadThumb(dataDir, url, thumb) {
  const normalized = normalizeUploadUrl(url);
  if (!normalized || typeof thumb !== 'string' || !THUMB_NAME_RE.test(thumb) || !resolveThumbPath(dataDir, thumb)) return false;
  const map = loadUploadThumbIndex(dataDir);
  if (map.get(normalized) === thumb) return true;
  map.set(normalized, thumb);
  persistUploadThumbIndex(dataDir, map);
  return true;
}

function lookupUploadThumb(dataDir, url) {
  const normalized = normalizeUploadUrl(url);
  if (!normalized) return null;
  const thumb = loadUploadThumbIndex(dataDir).get(normalized);
  if (typeof thumb !== 'string' || !THUMB_NAME_RE.test(thumb)) return null;
  const resolved = resolveThumbPath(dataDir, thumb);
  if (!resolved) return null;
  try {
    if (!fs.statSync(resolved).isFile()) return null;
  } catch {
    return null;
  }
  return thumb;
}

function stripClientThumbs(obj) {
  const seen = new WeakSet();
  const walk = value => {
    if (!value || typeof value !== 'object') return;
    if (seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (Object.prototype.hasOwnProperty.call(value, 'thumb')) delete value.thumb;
    for (const key of Object.keys(value)) walk(value[key]);
  };
  walk(obj);
  return obj;
}

module.exports = { getThumbsDir, THUMB_NAME_RE, resolveThumbPath, createThumbnail, stripClientThumbs, recordUploadThumb, lookupUploadThumb };
