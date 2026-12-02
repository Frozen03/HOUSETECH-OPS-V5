const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const sharp = require('sharp');
const policy = require('../server/upload-policy.cjs');

test('photo upload stores only resized raster, preserves small images and documents', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ht-photo-size-'));
  const app = express();
  app.post('/upload', policy.createUploader(dir, { resizePhotos: true }).single('file'), (req,res) => res.json(req.file));
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await fs.rm(dir, {recursive:true,force:true}); });
  await new Promise(resolve => server.once('listening', resolve));
  async function send(bytes, name, mime) {
    const form = new FormData();
    form.append('file', new Blob([bytes], {type:mime}), name);
    const res = await fetch('http://127.0.0.1:'+server.address().port+'/upload', {method:'POST', body:form});
    assert.equal(res.status,200);
    const item = await res.json();
    const stored = await fs.readFile(item.path);
    assert.equal(stored.length, item.size);
    return stored;
  }
  for (const [width,height,expected] of [[3840,2160,[2560,1440]],[2160,3840,[1440,2560]],[4000,3000,[1920,1440]]]) {
    const source = await sharp({create:{width,height,channels:3,background:'red'}}).jpeg().toBuffer();
    const stored = await send(source,'photo.jpg','image/jpeg');
    const meta = await sharp(stored).metadata();
    assert.deepEqual([meta.width,meta.height],expected);
  }
  const small = await sharp({create:{width:800,height:600,channels:3,background:'blue'}}).png().toBuffer();
  assert.deepEqual(await send(small,'small.png','image/png'),small);
  const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
  assert.deepEqual(await send(pdf,'doc.pdf','application/pdf'),pdf);
  assert.equal((await fs.readdir(dir)).length,5);
});
