require("dotenv").config({
  quiet: true,
  path: require("node:path").resolve(__dirname, "../.env"),
});
const fs = require("node:fs");
const path = require("node:path");
const createRuntimeConfig = require("../config/runtime");
const { readLocalStore, writeLocalStore } = require("../services/store");
const { connectMongoStore } = require("../services/mongoStore");
const emailIndex = process.argv.indexOf("--email");
const email = process.argv[emailIndex + 1]?.trim().toLowerCase();
if (emailIndex < 0 || !email || !email.includes("@")) {
  console.error(
    "Usage: npm run make-admin -- --email your-account@example.com",
  );
  process.exit(1);
}
const config = createRuntimeConfig();
const dir = config.dataDir;
const lock = path.join(dir, ".server.lock");
if (fs.existsSync(lock)) {
  const pid = Number(fs.readFileSync(lock, "utf8"));
  if (Number.isInteger(pid) && pid > 0) {
    let running = true;
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error.code === "ESRCH") running = false;
    }
    if (running) {
      console.error(
        "Stop the backend before assigning the first administrator, then restart it afterwards.",
      );
      process.exit(1);
    }
  }
}
promoteAccount().catch(() => {
  console.error(
    config.mongoUri
      ? "Could not update administrator access in MongoDB. Check connection and database access."
      : "Could not update administrator access in local storage.",
  );
  process.exitCode = 1;
});

async function promoteAccount() {
  const mongo = config.mongoUri
    ? await connectMongoStore(config, () => ({ users: [] }))
    : undefined;
  try {
    const db = mongo?.db ?? readLocalStore(dir);
    const user = db.users.find((u) => u.email === email);
    if (!user) {
      console.error(
        "Account not found. Register on the website first. No account was changed.",
      );
      process.exitCode = 1;
      return;
    }
    user.role = "admin";
    user.status = "active";
    if (mongo) await mongo.persist();
    else writeLocalStore(dir, db);
    console.log(
      "Administrator access assigned. Restart the backend and log in to /admin with your existing password.",
    );
  } finally {
    await mongo?.close();
  }
}
