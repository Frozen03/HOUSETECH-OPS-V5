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

module.exports = { getThumbsDir, THUMB_NAME_RE, resolveThumbPath, createThumbnail, stripClientThumbs };
