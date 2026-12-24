const { Status } = require('discord.js');

// قد تبقى حالة العميل العامة جاهزة رغم تعطل أحد اتصالات البوابة.
function watchConnection(client, onTimeout, timeoutMs = 120000, intervalMs = 15000, onSample = () => {}) {
  let since = Date.now();
  let connectedSince = null;
  const timer = setInterval(() => {
    const now = Date.now();
    const shards = client.ws?.shards;
    const connections = shards ? Array.from(shards.values()) : [];
    const ready = client.isReady() && (!shards || (connections.length > 0 &&
      connections.every(shard => shard.status === Status.Ready)));
    if (ready) {
      since = null;
      connectedSince ??= now;
      // الوقت المسجّل هو وقت آخر نبضة أكّدها Discord. نمهل الاتصال الجديد حتى تصل أول نبضة.
      const lastAck = connections.reduce((oldest, shard) => Math.min(oldest,
        Math.max(connectedSince, shard.lastPingTimestamp ?? -1)), now);
      onSample({ ready: now - lastAck < timeoutMs, heartbeatAge: now - lastAck });
      if (now - lastAck < timeoutMs) return;
    } else {
      connectedSince = null;
      since ??= now;
      onSample({ ready: false, heartbeatAge: null });
      if (now - since < timeoutMs) return;
    }
    clearInterval(timer);
    onTimeout();
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

module.exports = { watchConnection };
