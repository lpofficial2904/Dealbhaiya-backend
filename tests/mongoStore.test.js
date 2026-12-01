const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { prepareLocalPreview } = require("../config/storage");
const {
  loadMongoStore,
  mongoStartupMessage,
} = require("../services/mongoStore");

test("Atlas code 8000 authentication failures identify credentials without exposing secrets", () => {
  const message = mongoStartupMessage({
    code: 8000,
    codeName: "AtlasError",
    message: "bad auth : authentication failed",
  });
  assert.match(message, /database credentials/);
  assert.match(message, /backend\/\.env/);
  assert.doesNotMatch(message, /bad auth/);
});
const createStore = require("../services/store");

test("a duplicate API refuses startup before connecting to or changing MongoDB", async () => {
  const http = require("node:http");
  const { spawn } = require("node:child_process");
  const existing = http.createServer((_req, res) =>
    res.end("existing service"),
  );
  await new Promise((resolve) => existing.listen(0, "0.0.0.0", resolve));
  try {
    const child = spawn(process.execPath, ["server.js"], {
      cwd: path.resolve(__dirname, ".."),
      env: {
        ...process.env,
        PORT: String(existing.address().port),
        MONGODB_URI: "mongodb://127.0.0.1:1/unreachable",
      },
      windowsHide: true,
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const code = await new Promise((resolve) => child.once("exit", resolve));
    assert.equal(code, 1);
    assert.match(stderr, /already in use/);
    assert.match(stderr, /existing API was left unchanged/);
    assert.equal(
      await (await fetch(`http://127.0.0.1:${existing.address().port}`)).text(),
      "existing service",
    );
  } finally {
    await new Promise((resolve) => existing.close(resolve));
  }
});

test("normal backend startup refuses to use JSON when MongoDB is missing", () => {
  const { spawnSync } = require("node:child_process");
  const result = spawnSync(process.execPath, ["server.js"], {
    cwd: path.resolve(__dirname, ".."),
    env: { ...process.env, MONGODB_URI: "" },
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Set MONGODB_URI/);
});

test("MongoDB status reports acknowledged saved counts rather than unsaved memory", async () => {
  const collection = testCollection();
  const store = await loadMongoStore(collection, () => ({
    users: [{ id: "environment-admin" }, { id: "owner" }],
    properties: [{ id: "saved-property" }],
    enquiries: [],
  }));
  await store.persist();
  store.db.properties.push({ id: "not-yet-saved" });
  const status = await store.readStatus();
  assert.equal(status.registeredUsers, 1);
  assert.equal(status.properties, 1);
  assert.equal(status.enquiries, 0);
  assert.equal(status.revision, 1);
  assert.ok(Date.parse(status.lastSavedAt));
  assert.equal(status.users, undefined);
  await store.persist();
  assert.equal((await store.readStatus()).properties, 2);
  collection.findOne = async () => {
    throw new Error("Connection interrupted");
  };
  await assert.rejects(store.readStatus(), { status: 503 });
});

test("configured MongoDB never silently falls back to a local JSON store", () => {
  assert.throws(
    () =>
      createStore({ dataDir: os.tmpdir(), mongoUri: "mongodb://configured" }),
    /Refusing to save to local JSON/,
  );
});

test("failed MongoDB writes are never reported as saved and block subsequent reads", async () => {
  const collection = testCollection();
  const store = await loadMongoStore(collection, () => ({ properties: [] }));
  await store.persist();
  collection.replaceOne = async () => {
    throw new Error("Connection lost");
  };
  store.db.properties.push({ id: "unconfirmed-property" });
  await assert.rejects(store.persist(), { status: 503 });
  await assert.rejects(store.waitForWrites(null, null, assert.fail), {
    status: 503,
  });
  assert.deepEqual((await collection.findOne()).data.properties, []);
});

test("local preview copies listings and uploads once and keeps its own changes", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dealbhaiya-preview-"));
  const source = path.join(root, "source");
  const preview = path.join(root, "preview");
  const sourceStore = path.join(source, "store.json");
  const previewStore = path.join(preview, "store.json");
  const sourceUploads = path.join(source, "uploads");
  const previewUploads = path.join(preview, "uploads");
  const original = '{"properties":[{"id":"original"}]}';
  const changed = '{"properties":[{"id":"preview-change"}]}';
  t.after(() => {
    for (const file of [
      sourceStore,
      previewStore,
      path.join(source, ".session-secret"),
      path.join(sourceUploads, "photo.png"),
      path.join(previewUploads, "photo.png"),
    ])
      fs.rmSync(file, { force: true });
    for (const dir of [sourceUploads, previewUploads, source, preview, root])
      if (fs.existsSync(dir)) fs.rmdirSync(dir);
  });
  fs.mkdirSync(sourceUploads, { recursive: true });
  fs.writeFileSync(sourceStore, original);
  fs.writeFileSync(path.join(source, ".session-secret"), "test source secret");
  fs.writeFileSync(path.join(sourceUploads, "photo.png"), "test photo");

  assert.equal(prepareLocalPreview(source, preview), preview);
  assert.equal(fs.readFileSync(previewStore, "utf8"), original);
  assert.equal(
    fs.readFileSync(path.join(previewUploads, "photo.png"), "utf8"),
    "test photo",
  );
  assert.equal(fs.existsSync(path.join(preview, ".session-secret")), false);
  fs.writeFileSync(previewStore, changed);
  prepareLocalPreview(source, preview);
  assert.equal(fs.readFileSync(previewStore, "utf8"), changed);
  assert.equal(fs.readFileSync(sourceStore, "utf8"), original);
});

function testCollection() {
  let document;
  return {
    async findOne() {
      return structuredClone(document);
    },
    async insertOne(value) {
      assert.equal(document, undefined);
      document = structuredClone(value);
    },
    async replaceOne(filter, value) {
      if (document.revision !== filter.revision) return { matchedCount: 0 };
      document = structuredClone(value);
      return { matchedCount: 1 };
    },
  };
}

test("buyer, owner and dealer accounts survive MongoDB reload and persist successful logins", async (t) => {
  const express = require("express");
  const registerAuthRoutes = require("../routes/auth");
  const collection = testCollection();
  let store = await loadMongoStore(collection, () => ({ users: [] }));
  const routeDb = store.db;
  let rejectWrites = false;
  const app = express();
  app.use(express.json());
  registerAuthRoutes(app, {
    db: routeDb,
    persist: async () => {
      if (rejectWrites)
        throw Object.assign(new Error("Storage unavailable"), { status: 503 });
      await store.persist();
    },
    rateLimit: () => (_req, _res, next) => next(),
    signIn: (res, user) => res.json({ id: user.id }),
    signOut: (res) => res.sendStatus(204),
  });
  app.use((error, _req, res, _next) =>
    res.status(error.status || 500).json({ error: error.message }),
  );
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const request = (route, body) =>
    fetch(`http://127.0.0.1:${server.address().port}/api/auth/${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  for (const accountType of ["buyer", "owner", "dealer-builder"]) {
    const account = {
      name: "Test Account",
      email: `${accountType}@example.test`,
      password: "TestPassword123!",
      accountType,
    };
    assert.equal((await request("register", account)).status, 200);
    const saved = (await collection.findOne()).data.users.find(
      (user) => user.email === account.email,
    );
    assert.equal(saved.accountType, accountType);
    assert.match(saved.passwordHash, /^\$2/);
    assert.equal(saved.password, undefined);
    assert.ok(saved.createdAt);
    assert.equal(saved.lastLoginAt, undefined);
    const reloaded = await loadMongoStore(collection, () =>
      assert.fail("Must load accounts from MongoDB"),
    );
    // Replace the existing object's contents so registered routes read the reloaded data.
    Object.assign(routeDb, reloaded.db);
    store = reloaded;
    const registeredId = saved.id;
    assert.equal((await request("login", account)).status, 200);
    const loggedIn = (await collection.findOne()).data.users.find(
      (user) => user.id === registeredId,
    );
    assert.ok(Date.parse(loggedIn.lastLoginAt) >= Date.parse(saved.createdAt));
    const previousLogin = loggedIn.lastLoginAt;
    assert.equal(
      (await request("login", { ...account, password: "wrong-password" }))
        .status,
      401,
    );
    assert.equal(
      (await collection.findOne()).data.users.find(
        (user) => user.id === registeredId,
      ).lastLoginAt,
      previousLogin,
    );
    rejectWrites = true;
    assert.equal((await request("login", account)).status, 503);
    rejectWrites = false;
  }
  assert.equal((await collection.findOne()).data.users.length, 3);
});

test("MongoDB imports the local store once and keeps an empty inventory after restart", async () => {
  const collection = testCollection();
  const first = await loadMongoStore(collection, () => ({
    properties: [{ id: "legacy-listing" }],
    siteRevision: 3,
  }));
  await first.persist();
  first.db.properties = [];
  await first.persist();

  const restarted = await loadMongoStore(collection, () => {
    assert.fail("The local backup must not overwrite existing MongoDB data");
  });
  assert.deepEqual(restarted.db, { properties: [], siteRevision: 3 });
});

test("MongoDB writes commit in order and API reads wait for confirmation", async () => {
  const collection = testCollection();
  const store = await loadMongoStore(collection, () => ({ properties: [] }));
  await store.persist();
  const replaceOne = collection.replaceOne;
  let releaseWrite;
  const writeAllowed = new Promise((resolve) => {
    releaseWrite = resolve;
  });
  collection.replaceOne = async (...args) => {
    await writeAllowed;
    return replaceOne(...args);
  };

  store.db.properties.push({ id: "first" });
  const first = store.persist();
  store.db.properties.push({ id: "second" });
  const second = store.persist();
  let readReady = false;
  const read = store.waitForWrites(null, null, () => {
    readReady = true;
  });
  assert.equal(readReady, false);
  releaseWrite();
  await Promise.all([first, second, read]);
  assert.equal(readReady, true);
  assert.deepEqual((await collection.findOne()).data.properties, [
    { id: "first" },
    { id: "second" },
  ]);
});

test("a stale MongoDB store refuses to overwrite a newer revision", async () => {
  const collection = testCollection();
  const current = await loadMongoStore(collection, () => ({ users: [] }));
  await current.persist();
  const stale = await loadMongoStore(collection);
  current.db.users.push({ id: "committed" });
  await current.persist();
  stale.db.users.push({ id: "stale" });

  await assert.rejects(stale.persist(), { status: 503 });
  await assert.rejects(stale.waitForWrites(null, null, assert.fail), {
    status: 503,
  });
  assert.deepEqual((await collection.findOne()).data.users, [
    { id: "committed" },
  ]);
});
