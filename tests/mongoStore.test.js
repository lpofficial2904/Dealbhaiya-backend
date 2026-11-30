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
