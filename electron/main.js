'use strict';
// مُقلِع رواتبي: يفكّ تشفير ملفات البرنامج في الذاكرة فقط، ثم يشغّل app.js
const fs = require('fs'), path = require('path'), Module = require('module'), crypto = require('crypto');
const { app, protocol, net } = require('electron');
const { pathToFileURL, fileURLToPath } = require('url');
const P = [223,157,97,119,249,147,169,50,61,141,226,60,136,69,139,251,91,38,169,37,65,154,28,119,15,213,90,21,43,48,47,200], X = [55,140,90,181,25,11,172,6];
const KEY = Buffer.from(P.map((v, i) => v ^ X[i % X.length]));
const MAGIC = Buffer.from('RWBE1');
const isEnc = b => b.length > 33 && b.subarray(0, 5).equals(MAGIC);
const dec = b => { const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(5, 17)); d.setAuthTag(b.subarray(17, 33)); return Buffer.concat([d.update(b.subarray(33)), d.final()]); };
// ملفات المحرّك (JS) تُقرأ عبر require
const ext = Module._extensions;
const js = ext['.js'];
ext['.js'] = function (m, f) { const b = fs.readFileSync(f); return isEnc(b) ? m._compile(dec(b).toString('utf8'), f) : js(m, f); };
// ملفات الواجهة تُقدَّم عبر file:// بعد فك تشفيرها
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' };
app.whenReady().then(() => {
  protocol.handle('file', async req => {
    let p; try { p = fileURLToPath(req.url); } catch (_) { return new Response('', { status: 400 }); }
    try {
      const fd = await fs.promises.open(p, 'r'), h = Buffer.alloc(5);
      try { await fd.read(h, 0, 5, 0); } finally { await fd.close(); }
      if (!h.equals(MAGIC)) return net.fetch(pathToFileURL(p).toString(), { bypassCustomProtocolHandlers: true });
      const out = dec(await fs.promises.readFile(p));
      return new Response(out, { headers: { 'content-type': MIME[path.extname(p).toLowerCase()] || 'application/octet-stream' } });
    } catch (_) { return new Response('', { status: 404 }); }
  });
});
require('./app.js');
