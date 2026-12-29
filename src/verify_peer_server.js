// Minimal PeerJS-compatible signaling server for LOCAL VERIFICATION ONLY.
// Production uses the PeerJS public cloud (broker only). This exists because
// the verification environment's proxy does not tunnel wss to 0.peerjs.com.
const http = require('http'); const crypto = require('crypto');
const WebSocket = require('/home/hatch/workspace/web-toilet-td/node_modules/ws');
const clients = new Map();
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/plain' });
  if (req.url.includes('/id')) { res.end(crypto.randomBytes(8).toString('hex')); return; }
  res.end('ok');
});
const wss = new WebSocket.Server({ server });
wss.on('connection', (ws, req) => {
  const u = new URL(req.url, 'http://x');
  const id = u.searchParams.get('id');
  if (!id) { ws.close(); return; }
  if (clients.has(id)) {
    ws.send(JSON.stringify({ type: 'ID-TAKEN', payload: { msg: 'ID is taken' } }));
    ws.close(); return;
  }
  clients.set(id, ws);
  ws.send(JSON.stringify({ type: 'OPEN' }));
  ws.on('message', data => {
    let msg; try { msg = JSON.parse(data); } catch (e) { return; }
    if (msg.type === 'HEARTBEAT') return;
    console.log('relay', msg.type, id, '->', msg.dst, msg.payload && msg.payload.candidate ? JSON.stringify(msg.payload.candidate).slice(0,220) : '');
    const dst = clients.get(msg.dst);
    if (dst && dst.readyState === WebSocket.OPEN)
      dst.send(JSON.stringify({ ...msg, src: id }));
    else if (msg.dst) ws.send(JSON.stringify({ type: 'EXPIRE', src: msg.dst, dst: id }));
  });
  ws.on('close', () => { if (clients.get(id) === ws) clients.delete(id); });
});
server.listen(9000, '127.0.0.1', () => console.log('peer signaling on 9000'));
