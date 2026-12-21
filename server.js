// Mooman AI server — بدون هیچ وابستگی خارجی (Node 18+)
const http = require('http');
const fs = require('fs');
const path = require('path');

// --- بارگذاری .env (ساده) ---
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
} catch (_) {}

const PORT = process.env.PORT || 3000;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL || process.env.MODEL || 'claude-sonnet-4-5';
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4.1-mini';
const RATE = parseInt(process.env.RATE_LIMIT_PER_MIN || '15', 10);
const SYSTEM = fs.readFileSync(path.join(__dirname, 'system-prompt.txt'), 'utf8');
const PUBLIC = __dirname;
const MAX_MSGS = 40, MAX_CHARS = 8000, MAX_BODY = 200 * 1024;

if (!ANTHROPIC_API_KEY && !OPENAI_API_KEY) console.warn('⚠️  هیچ کلید API تنظیم نشده است؛ فایل .env را پیکربندی کنید.');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
};

// --- محدودیت نرخ (در حافظه) ---
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter(t => now - t < 60000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > RATE;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some(t => now - t < 60000)) hits.delete(k); }, 60000).unref();

function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(new Error('big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sanitize(messages) {
  if (!Array.isArray(messages)) return null;
  const out = [];
  for (const m of messages.slice(-MAX_MSGS)) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') return null;
    const content = m.content.slice(0, MAX_CHARS);
    if (!content.trim()) continue;
    out.push({ role: m.role, content });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  // ادغام پیام‌های هم‌نقش پشت سر هم
  const merged = [];
  for (const m of out) {
    const last = merged[merged.length - 1];
    if (last && last.role === m.role) last.content += '\n\n' + m.content; else merged.push({ ...m });
  }
  return merged.length && merged[merged.length - 1].role === 'user' ? merged : null;
}

async function handleChat(req, res) {
  const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  if (limited(clientIp(req))) return send(429, { error: 'درخواست‌ها زیاد است؛ کمی صبر کنید و دوباره امتحان کنید.' });

  let body;
  try { body = JSON.parse(await readBody(req)); } catch { return send(400, { error: 'درخواست نامعتبر است.' }); }
  const messages = sanitize(body.messages);
  if (!messages) return send(400, { error: 'پیام نامعتبر است.' });
  const provider = body.provider === 'openai' ? 'openai' : 'anthropic';
  const apiKey = provider === 'openai' ? OPENAI_API_KEY : ANTHROPIC_API_KEY;
  if (!apiKey) return send(503, { error: provider === 'openai' ? 'اتصال OpenAI هنوز توسط مدیر سایت تنظیم نشده است.' : 'اتصال Claude هنوز توسط مدیر سایت تنظیم نشده است.' });

  const ac = new AbortController();
  res.on('close', () => ac.abort());

  let upstream;
  try {
    if (provider === 'openai') {
      upstream = await fetch(process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1/chat/completions', {
        method: 'POST', signal: ac.signal,
        headers: { 'content-type': 'application/json', 'authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: OPENAI_MODEL, stream: true,
          messages: [{ role: 'system', content: SYSTEM }, ...messages],
        }),
      });
    } else {
      upstream = await fetch((process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com') + '/v1/messages', {
        method: 'POST', signal: ac.signal,
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: ANTHROPIC_MODEL, max_tokens: 2048, system: SYSTEM, messages, stream: true }),
      });
    }
  } catch (e) {
    if (ac.signal.aborted) return;
    return send(502, { error: 'اتصال به سرویس هوش مصنوعی برقرار نشد.' });
  }
  if (!upstream.ok) {
    console.error(`${provider} upstream error`, upstream.status, await upstream.text().catch(() => ''));
    return send(502, { error: upstream.status === 401 ? 'کلید API نامعتبر است.' : 'سرویس موقتاً در دسترس نیست. تنظیمات و اعتبار API را بررسی کنید.' });
  }

  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  const write = obj => res.write('data: ' + JSON.stringify(obj) + '\n\n');

  try {
    const decoder = new TextDecoder();
    let buf = '';
    for await (const chunk of upstream.body) {
      buf += decoder.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        try {
          const data = line.slice(5).trim();
          if (data === '[DONE]') continue;
          const ev = JSON.parse(data);
          if (provider === 'openai') {
            const delta = ev.choices && ev.choices[0] && ev.choices[0].delta;
            if (delta && typeof delta.content === 'string') write({ t: delta.content });
            else if (delta && Array.isArray(delta.content)) {
              for (const part of delta.content) if (part.type === 'text' && part.text) write({ t: part.text });
            }
            if (ev.error) write({ error: 'خطایی در تولید پاسخ رخ داد.' });
          } else {
            if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') write({ t: ev.delta.text });
            else if (ev.type === 'error') write({ error: 'خطایی در تولید پاسخ رخ داد.' });
          }
        } catch (_) {}
      }
    }
    write({ done: true });
  } catch (e) {
    if (!ac.signal.aborted) write({ error: 'ارتباط قطع شد.' });
  }
  res.end();
}


async function getProviderAnswer(provider, messages) {
  const key = provider === 'openai' ? OPENAI_API_KEY : ANTHROPIC_API_KEY;
  if (!key) throw new Error(provider === 'openai' ? 'کلید OpenAI تنظیم نشده است.' : 'کلید Claude تنظیم نشده است.');
  let response;
  if (provider === 'openai') {
    response = await fetch(process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: OPENAI_MODEL, messages: [{ role: 'system', content: SYSTEM }, ...messages] }),
    });
  } else {
    response = await fetch((process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com') + '/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: ANTHROPIC_MODEL, max_tokens: 2048, system: SYSTEM, messages }),
    });
  }
  if (!response.ok) throw new Error(`${provider} error ${response.status}`);
  const data = await response.json();
  if (provider === 'openai') return data.choices?.[0]?.message?.content || 'پاسخی دریافت نشد.';
  return (data.content || []).filter(x => x.type === 'text').map(x => x.text).join('\n') || 'پاسخی دریافت نشد.';
}

async function handleCompare(req, res) {
  const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  if (limited(clientIp(req))) return send(429, { error: 'درخواست‌ها زیاد است؛ کمی صبر کنید و دوباره امتحان کنید.' });
  let body;
  try { body = JSON.parse(await readBody(req)); } catch { return send(400, { error: 'درخواست نامعتبر است.' }); }
  const messages = sanitize(body.messages);
  if (!messages) return send(400, { error: 'پیام نامعتبر است.' });
  if (!OPENAI_API_KEY || !ANTHROPIC_API_KEY) return send(503, { error: 'برای مقایسه، مدیر سایت باید هر دو کلید API را در تنظیمات امن هاست وارد کند.' });
  try {
    const [openai, claude] = await Promise.all([
      getProviderAnswer('openai', messages), getProviderAnswer('anthropic', messages)
    ]);
    return send(200, { openai, claude });
  } catch (e) {
    console.error('Compare request failed:', e.message);
    return send(502, { error: 'دریافت پاسخ از یکی از سرویس‌ها ناموفق بود. تنظیمات API را بررسی کنید.' });
  }
}

function serveStatic(req, res) {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  if (!['/index.html', '/favicon.svg'].includes(p)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('صفحه پیدا نشد'); }
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('صفحه پیدا نشد'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  });
}

http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/api/chat') return handleChat(req, res).catch(() => { try { res.end(); } catch (_) {} });
  if (req.method === 'POST' && req.url === '/api/compare') return handleCompare(req, res).catch(() => { try { res.end(); } catch (_) {} });
  if (req.method === 'GET' && req.url === '/health') { res.writeHead(200); return res.end('ok'); }
  if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res);
  res.writeHead(405); res.end();
}).listen(PORT, () => console.log(`Mooman AI روی http://localhost:${PORT} اجرا شد`));
