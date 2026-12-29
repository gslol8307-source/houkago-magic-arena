/* PeerJS互換シム（ローカル検証専用）。
   検証環境のVMはUDPが塞がれており実WebRTCデータチャネルが開かない
   （同一ページ内ループバックも失敗を確認済み）ため、DataConnection相当を
   ローカル仲介サーバーのWebSocket経由でエミュレートし、移行ロジック・
   ホスト権威・状態継続を検証する。本番はPeerJS公開クラウド+実WebRTC。 */
(function () {
  function Emitter() { this._h = {}; }
  Emitter.prototype.on = function (ev, fn) {
    (this._h[ev] = this._h[ev] || []).push(fn); return this;
  };
  Emitter.prototype.emit = function (ev, arg) {
    (this._h[ev] || []).forEach(function (fn) { fn(arg); });
  };
  function Conn(peer, remoteId, connId) {
    Emitter.call(this);
    this.peer = remoteId; this.open = false; this._peer = peer; this._connId = connId;
  }
  Conn.prototype = Object.create(Emitter.prototype);
  Conn.prototype.send = function (data) {
    this._peer._send({ type: 'SHIM', dst: this.peer,
      payload: { kind: 'data', connId: this._connId, data: data } });
  };
  Conn.prototype.close = function () {
    this.open = false;
    this._peer._send({ type: 'SHIM', dst: this.peer,
      payload: { kind: 'close', connId: this._connId } });
    this.emit('close');
  };
  function Peer(id, opts) {
    Emitter.call(this);
    this.id = id; this.open = false; this.destroyed = false; this._conns = {};
    var host = (opts && opts.host) || '127.0.0.1';
    var port = (opts && opts.port) || 9000;
    var self = this;
    this._ws = new WebSocket('ws://' + host + ':' + port + '/peerjs?key=peerjs&id=' +
      encodeURIComponent(id));
    this._ws.onmessage = function (ev) {
      var msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.type === 'OPEN') { self.open = true; self.emit('open', self.id); return; }
      if (msg.type === 'ID-TAKEN') { self.emit('error', { type: 'unavailable-id' }); return; }
      if (msg.type !== 'SHIM') return;
      var p = msg.payload || {};
      if (p.kind === 'connect') {
        var conn = new Conn(self, msg.src, p.connId);
        conn.open = true;
        self._conns[p.connId] = conn;
        self.emit('connection', conn);
        self._send({ type: 'SHIM', dst: msg.src,
          payload: { kind: 'connect-ack', connId: p.connId } });
      } else if (p.kind === 'connect-ack') {
        var c2 = self._conns[p.connId];
        if (c2 && !c2.open) { c2.open = true; c2.emit('open'); }
      } else if (p.kind === 'data') {
        var c3 = self._conns[p.connId];
        if (c3) c3.emit('data', p.data);
      } else if (p.kind === 'close') {
        var c4 = self._conns[p.connId];
        if (c4) { c4.open = false; c4.emit('close'); }
      }
    };
    this._ws.onerror = function () { self.emit('error', { type: 'server-error' }); };
  }
  Peer.prototype = Object.create(Emitter.prototype);
  Peer.prototype._send = function (msg) {
    if (this._ws.readyState === 1) this._ws.send(JSON.stringify(msg));
  };
  Peer.prototype.connect = function (remoteId) {
    var connId = 'c' + Math.random().toString(36).slice(2, 10);
    var conn = new Conn(this, remoteId, connId);
    this._conns[connId] = conn;
    var self = this;
    var trySend = function () {
      self._send({ type: 'SHIM', dst: remoteId,
        payload: { kind: 'connect', connId: connId } });
    };
    if (this._ws.readyState === 1) trySend();
    else this._ws.addEventListener('open', trySend);
    return conn;
  };
  Peer.prototype.destroy = function () {
    this.destroyed = true; this.open = false;
    try { this._ws.close(); } catch (e) {}
  };
  window.Peer = Peer;
})();
