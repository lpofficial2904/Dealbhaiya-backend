const { EventEmitter } = require("node:events");
const { createHash, randomUUID } = require("node:crypto");

// Broadcast only an opaque version, never database records or credentials.
module.exports = function createLiveUpdates() {
  const events = new EventEmitter();
  events.setMaxListeners(0);
  let fingerprint;
  let version = randomUUID();
  return {
    publish(content) {
      const next = createHash("sha256")
        .update(JSON.stringify(content))
        .digest("hex");
      if (next === fingerprint) return;
      fingerprint = next;
      version = randomUUID();
      events.emit("change", version);
    },
    connect(req, res) {
      res.set({
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      });
      res.flushHeaders();
      const send = (value) =>
        res.write(
          `event: update\ndata: ${JSON.stringify({ version: value })}\n\n`,
        );
      const close = () => {
        clearInterval(heartbeat);
        events.off("change", send);
      };
      events.on("change", send);
      // Also synchronize after a disconnected client reconnects or the API restarts.
      send(version);
      const heartbeat = setInterval(() => res.write(": heartbeat\n\n"), 15000);
      heartbeat.unref();
      res.once("close", close);
    },
  };
};
