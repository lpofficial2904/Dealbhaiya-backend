const fs = require("node:fs");
const path = require("node:path");

module.exports = function startServer(
  app,
  { port, dataDir, localPreview },
  reservedServer,
) {
  const lockPath = path.join(dataDir, ".server.lock");
  const host = localPreview ? "127.0.0.1" : "0.0.0.0";
  const listening = (error) => {
    if (error) {
      console.error(`API could not listen on port ${port} (${error.code}).`);
      process.exitCode = 1;
      return;
    }
    fs.writeFileSync(lockPath, String(process.pid));
    console.log("DealBhaiya API: http://localhost:" + port);
    if (!localPreview)
      console.log("Storage: " + (app.locals.storageMode || "local-json"));
    if (localPreview)
      console.log(
        "Local preview is active. Changes go to backend/data/local-preview.",
      );
  };
  const server = reservedServer || app.listen(port, host, listening);
  if (reservedServer) {
    server.removeAllListeners("request");
    server.on("request", app);
    listening();
  }
  process.once("exit", () => {
    try {
      if (fs.readFileSync(lockPath, "utf8") === String(process.pid))
        fs.unlinkSync(lockPath);
    } catch {
      /* No active lock. */
    }
  });
  return server;
};
