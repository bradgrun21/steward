// Stand-in for Honeywell's service, for testing only. Readings come from mock-state.json.
const http = require('http'); const fs = require('fs'); const path = require('path');
const STATE = path.join(__dirname, 'mock-state.json');
let issued = 0; let current = null; const log = [];
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost:3200');
  const send = (code, body, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...headers }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  if (u.pathname === '/oauth2/authorize') {
    log.push('authorize client_id=' + u.searchParams.get('client_id'));
    const back = new URL(u.searchParams.get('redirect_uri')); back.searchParams.set('code', 'one-time-code'); back.searchParams.set('state', u.searchParams.get('state'));
    return send(302, '', { Location: back.toString() });
  }
  if (u.pathname === '/oauth2/token' && req.method === 'POST') {
    let body = ''; req.on('data', c => body += c); req.on('end', () => {
      const p = new URLSearchParams(body);
      const okAuth = req.headers.authorization === 'Basic ' + Buffer.from('test-id:test-secret').toString('base64');
      const okGrant = (p.get('grant_type') === 'authorization_code' && p.get('code') === 'one-time-code') || (p.get('grant_type') === 'refresh_token' && p.get('refresh_token') === 'refresh-' + issued);
      log.push('token ' + p.get('grant_type') + ' auth=' + okAuth + ' grant=' + okGrant);
      if (!okAuth || !okGrant) return send(401, { error: 'invalid' });
      issued++; current = 'access-' + issued;
      send(200, { access_token: current, refresh_token: 'refresh-' + issued, expires_in: '61' });
    }); return;
  }
  if (u.pathname === '/v2/locations') {
    const ok = req.headers.authorization === 'Bearer ' + current && u.searchParams.get('apikey') === 'test-id';
    log.push('locations auth=' + ok);
    if (!ok) return send(401, { error: 'unauthorized' });
    return send(200, fs.readFileSync(STATE, 'utf8'));
  }
  if (u.pathname === '/log') return send(200, log);
  send(404, {});
}).listen(3200, () => console.log('mock honeywell on 3200'));
