const { MongoClient } = require("mongodb");
const { readLocalStore } = require("./store");

const storeId = "marketplace";

// Preserve existing cross-record updates as a single atomic write.
async function loadMongoStore(collection, readInitialData) {
  const saved = await collection.findOne({ _id: storeId });
  if (saved?.migratedTo)
    throw new Error(
      "This database uses separate collections. Start the updated backend.",
    );
  const db = saved ? saved.data : readInitialData();
  let revision = saved?.revision;
  let committed = saved ? JSON.stringify(saved.data) : undefined;
  let pending;
  let failed = false;

  function unavailable(cause) {
    return Object.assign(
      new Error("MongoDB storage is unavailable.", { cause }),
      {
        status: 503,
      },
    );
  }

  async function commit(snapshot) {
    if (snapshot === committed) return;
    try {
      const data = JSON.parse(snapshot);
      const nextRevision = (revision ?? 0) + 1;
      const updatedAt = new Date().toISOString();
      if (revision === undefined) {
        await collection.insertOne({
          _id: storeId,
          revision: nextRevision,
          data,
          updatedAt,
        });
      } else {
        const result = await collection.replaceOne(
          { _id: storeId, revision },
          { _id: storeId, revision: nextRevision, data, updatedAt },
        );
        if (result.matchedCount !== 1)
          throw new Error("Store revision changed.");
      }
      revision = nextRevision;
      committed = snapshot;
    } catch (error) {
      // A timed-out write may already have committed. Require a reload from
      // MongoDB before serving any more requests against the in-memory state.
      failed = true;
      throw unavailable(error);
    }
  }

  async function persist() {
    if (failed) throw unavailable();
    const snapshot = JSON.stringify(db);
    const write = pending
      ? pending.then(() => commit(snapshot))
      : commit(snapshot);
    pending = write;
    try {
      await write;
    } finally {
      if (pending === write) pending = undefined;
    }
  }

  async function waitForWrites(_req, _res, next) {
    while (pending) await pending;
    if (failed) throw unavailable();
    next();
  }

  async function readStatus() {
    while (pending) await pending;
    if (failed) throw unavailable();
    try {
      const document = await collection.findOne(
        { _id: storeId },
        {
          projection: {
            revision: 1,
            updatedAt: 1,
            "data.users.id": 1,
            "data.properties.id": 1,
            "data.enquiries.id": 1,
          },
        },
      );
      if (!document)
        throw new Error("MongoDB marketplace document is missing.");
      return {
        collection: "marketplace_state",
        documentId: storeId,
        revision: document.revision,
        lastSavedAt: document.updatedAt || null,
        registeredUsers: (document.data.users || []).filter(
          (user) => user.id !== "environment-admin",
        ).length,
        properties: document.data.properties?.length || 0,
        enquiries: document.data.enquiries?.length || 0,
      };
    } catch (error) {
      throw unavailable(error);
    }
  }
  return { db, persist, waitForWrites, readStatus };
}

async function connectMongoStore(
  { mongoUri, mongoDb, dataDir },
  readInitialData = () => readLocalStore(dataDir),
) {
  const client = new MongoClient(mongoUri, {
    serverSelectionTimeoutMS: 8000,
    socketTimeoutMS: 15000,
    writeConcern: { w: "majority" },
  });
  try {
    await client.connect();
    const store =
      await require("../storage/collectionStore").loadCollectionStore(
        client,
        client.db(mongoDb),
        readInitialData,
      );
    return {
      ...store,
      readStatus: async () => ({
        database: mongoDb,
        ...(await store.readStatus()),
      }),
      close: () => client.close(),
    };
  } catch (error) {
    await client.close();
    throw error;
  }
}

function mongoStartupMessage(error) {
  const cause = error.cause ?? error;
  const tlsFailure = [...(error.reason?.servers?.values() || [])].some(
    (server) =>
      server.error?.cause?.code === "ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR",
  );
  if (tlsFailure)
    return "Atlas rejected the TLS handshake. Check the cluster Network Access IP allowlist and network policy. TLS certificate verification remains enabled.";
  if (["querySrv", "queryTxt"].includes(cause.syscall)) {
    return "Atlas DNS lookup failed. Check DNS SRV/TXT resolution or use the standard mongodb:// connection string from Atlas.";
  }
  if (
    [error.name, cause.name].some((name) =>
      ["MongoParseError", "MongoInvalidArgumentError"].includes(name),
    )
  ) {
    return "MongoDB configuration is invalid. Check MONGODB_URI and MONGODB_DB in backend/.env.";
  }
  if (
    cause.code === 18 ||
    cause.codeName === "AuthenticationFailed" ||
    (cause.code === 8000 &&
      /bad auth|authentication failed/i.test(cause.message || ""))
  ) {
    return "Atlas rejected the database credentials. Check the database username and password in backend/.env.";
  }
  if (cause.code === 13 || cause.codeName === "Unauthorized") {
    return "The MongoDB user lacks database permissions. Grant readWrite access to the configured database.";
  }
  if (
    error.name === "MongoServerSelectionError" ||
    error.name?.startsWith("MongoNetwork")
  ) {
    return "Could not reach MongoDB. Check the Atlas IP access list and outbound access to port 27017.";
  }
  if (
    ["EACCES", "EPERM", "ENOENT"].includes(cause.code) ||
    cause instanceof SyntaxError
  ) {
    return "Could not read the local data directory or legacy store.json. Check DATA_DIR and file permissions.";
  }
  return "Could not initialize MongoDB storage. Check the Atlas connection and database permissions.";
}

module.exports = { connectMongoStore, loadMongoStore, mongoStartupMessage };
