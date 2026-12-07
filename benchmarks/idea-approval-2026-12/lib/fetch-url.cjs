'use strict';
// GET a URL and keep the status. A gold source has to answer 2xx to this client.
const http = require('http');
const https = require('https');

function fetchPage(url, timeoutMs = 20000, redirects = 0) {
  return new Promise(resolve => {
    let parsed;
    try { parsed = new URL(url); } catch (err) { return resolve({ url, status: 0, text: '', error: 'bad url' }); }
    const lib = parsed.protocol === 'https:' ? https : http;
    const req = lib.get(url, {
      headers: { 'User-Agent': 'OpenCouncil-bench/1.0' },
      timeout: timeoutMs
    }, res => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location && redirects < 5) {
        res.resume();
        const next = new URL(res.headers.location, url).href;
        return resolve(fetchPage(next, timeoutMs, redirects + 1));
      }
      const chunks = [];
      let size = 0;
      res.on('data', buf => {
        size += buf.length;
        if (size <= 250000) chunks.push(buf);
      });
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        const text = raw.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
        resolve({ url, status: code, text, error: '' });
      });
    });
    req.on('error', err => resolve({ url, status: 0, text: '', error: err.message }));
    req.on('timeout', () => { req.destroy(); resolve({ url, status: 0, text: '', error: 'timeout' }); });
  });
}

module.exports = { fetchPage };
