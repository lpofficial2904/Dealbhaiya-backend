const fs = require("node:fs");
const path = require("node:path");
require("dotenv").config({
  quiet: true,
  path: path.join(__dirname, ".env"),
});
const createApp = require("./app");
const createRuntimeConfig = require("./config/runtime");
const { prepareLocalPreview, localPreviewDir } = require("./config/storage");
const startServer = require("./services/startServer");
const reservePort = require("./services/reservePort");
const {
  connectMongoStore,
  mongoStartupMessage,
} = require("./services/mongoStore");

const config = createRuntimeConfig();
const localPreview = process.argv.includes("--local-preview");

if (require.main === module) {
  start().catch((error) => {
    let message = "Check the local data directory.";
    if (error.code === "EADDRINUSE") {
      message = `Port ${config.port} is already in use. The existing API was left unchanged.`;
    } else if (!localPreview && !config.mongoUri) {
      message = "Set MONGODB_URI in backend/.env for MongoDB mode.";
    } else if (!localPreview && config.mongoUri) {
      message = mongoStartupMessage(error);
    }
    console.error("API startup failed. " + message);
    process.exitCode = 1;
  });
} else {
  module.exports = config.mongoUri ? start : createApp(config).app;
}

async function start() {
  if (!localPreview && !config.mongoUri) {
    throw new Error("MONGODB_URI is required for MongoDB mode.");
  }
  if (localPreview && (await isLocalPreviewRunning(config.port))) {
    console.log(
      `DealBhaiya local preview is already running on http://localhost:${config.port}`,
    );
    return;
  }
  const runtime = localPreview
    ? {
        ...config,
        localPreview: true,
        mongoUri: undefined,
        dataDir: prepareLocalPreview(config.dataDir),
      }
    : config;
  const reservedServer = await reservePort(runtime);
  let mongo;
  try {
    mongo = runtime.mongoUri ? await connectMongoStore(runtime) : undefined;
    const { app, ready } = createApp(runtime, mongo);
    await ready;
    const server = startServer(app, runtime, reservedServer);
    if (mongo) {
      server.once("close", () => void mongo.close());
      server.once("error", () => void mongo.close());
    }
    return server;
  } catch (error) {
    reservedServer.closeAllConnections();
    await new Promise((resolve) => reservedServer.close(resolve));
    await mongo?.close();
    throw error;
  }
}

async function isLocalPreviewRunning(port) {
  try {
    const pid = fs
      .readFileSync(path.join(localPreviewDir, ".server.lock"), "utf8")
      .trim();
    if (!/^\d+$/.test(pid)) return false;
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(1500),
      redirect: "error",
    });
    await response.body?.cancel();
    return (
      response.ok && response.headers.get("x-dealbhaiya-preview-pid") === pid
    );
  } catch {
    return false;
  }
}
