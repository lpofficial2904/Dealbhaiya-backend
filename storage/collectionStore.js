const {
  splitState,
  joinState,
  migrateAuthHistory,
  accountNames,
} = require("./collectionLayout");
const transactionOptions = {
  readConcern: { level: "snapshot" },
  writeConcern: { w: "majority" },
  readPreference: "primary",
  maxCommitTimeMS: 15000,
};
const storeId = "marketplace";
const unavailable = (cause) =>
  Object.assign(
    new Error("MongoDB collection storage is unavailable.", { cause }),
    { status: 503 },
  );

async function transaction(client, operation) {
  const session = client.startSession();
  try {
    return await session.withTransaction(
      () => operation(session),
      transactionOptions,
    );
  } finally {
    await session.endSession();
  }
}
function metadata(layout, state, revision) {
  return {
    _id: storeId,
    schemaVersion: 2,
    revision,
    updatedAt: new Date().toISOString(),
    schema: layout.schema,
    collections: [...layout.tables.keys()],
    collectionCounts: Object.fromEntries(
      [...layout.tables].map(([name, documents]) => [name, documents.size]),
    ),
  };
}
async function sync(database, previous, next, session) {
  for (const name of new Set([...previous.keys(), ...next.keys()])) {
    const before = previous.get(name) || new Map();
    const after = next.get(name) || new Map();
    const operations = [];
    for (const [id, document] of after) {
      if (JSON.stringify(before.get(id)) !== JSON.stringify(document))
        operations.push({
          replaceOne: {
            filter: { _id: id },
            replacement: document,
            upsert: true,
          },
        });
    }
    for (const id of before.keys())
      if (!after.has(id))
        operations.push({ deleteOne: { filter: { _id: id } } });
    if (operations.length)
      await database
        .collection(name)
        .bulkWrite(operations, { session, ordered: true });
  }
}

async function ensureCollections(database, names) {
  for (const name of names) {
    try {
      await database.createCollection(name);
    } catch (error) {
      if (error.code !== 48) throw error;
    }
  }
}

async function loadCollectionStore(client, database, readInitialData) {
  const meta = database.collection("app_metadata");
  const existing = await meta.findOne({ _id: storeId });
  if (!existing) {
    const legacy = await database
      .collection("marketplace_state")
      .findOne({ _id: storeId });
    if (legacy?.migratedTo)
      throw new Error(
        "Collection migration metadata is missing. Restore the database metadata before starting.",
      );
    const initial = migrateAuthHistory(
      legacy ? structuredClone(legacy.data) : readInitialData(),
    );
    const planned = splitState(initial);
    await ensureCollections(database, [
      "app_metadata",
      "migration_backups",
      ...planned.tables.keys(),
    ]);
    await transaction(client, async (session) => {
      if (await meta.findOne({ _id: storeId }, { session })) return;
      const saved = await database
        .collection("marketplace_state")
        .findOne({ _id: storeId }, { session });
      const state = migrateAuthHistory(
        saved ? structuredClone(saved.data) : structuredClone(initial),
      );
      const layout = splitState(state);
      for (const name of layout.tables.keys()) {
        if (await database.collection(name).findOne({}, { session }))
          throw new Error(
            `Refusing to overwrite existing collection ${name} during migration.`,
          );
      }
      if (saved) {
        await database.collection("migration_backups").insertOne(
          {
            _id: "marketplace-v1",
            migratedAt: new Date().toISOString(),
            snapshot: saved,
          },
          { session },
        );
        const replaced = await database
          .collection("marketplace_state")
          .replaceOne(
            { _id: storeId, revision: saved.revision },
            {
              _id: storeId,
              revision: (saved.revision || 0) + 1,
              migratedTo: "app_metadata",
              backup: "migration_backups/marketplace-v1",
            },
            { session },
          );
        if (replaced.matchedCount !== 1)
          throw new Error("Legacy store changed during migration.");
      }
      await sync(database, new Map(), layout.tables, session);
      await meta.insertOne(
        metadata(layout, state, (saved?.revision || 0) + 1),
        { session },
      );
    });
  }

  // The complete snapshot is read in one transaction, including account relations.
  const loaded = await transaction(client, async (session) => {
    const saved = await meta.findOne({ _id: storeId }, { session });
    if (saved?.schemaVersion !== 2)
      throw new Error("Unsupported MongoDB collection schema.");
    const tables = new Map();
    for (const name of saved.collections) {
      const documents = await database
        .collection(name)
        .find({}, { session })
        .toArray();
      tables.set(
        name,
        new Map(documents.map((document) => [document._id, document])),
      );
    }
    return { saved, tables, db: joinState(tables, saved.schema) };
  });
  for (const category of accountNames) {
    await database.collection(`${category}_accounts`).createIndex({ email: 1 });
    for (const suffix of ["signups", "logins"])
      await database
        .collection(`${category}_${suffix}`)
        .createIndex({ userId: 1, createdAt: -1 });
  }
  await database
    .collection("properties")
    .createIndex({ ownerId: 1, createdAt: -1 });
  for (const name of ["enquiries", "site_visits"]) {
    await database.collection(name).createIndex({ ownerId: 1, status: 1 });
    await database.collection(name).createIndex({ senderId: 1, createdAt: -1 });
    await database.collection(name).createIndex({ propertyId: 1 });
  }

  const db = loaded.db;
  let revision = loaded.saved.revision;
  let committed = JSON.stringify(db);
  let committedTables = loaded.tables;
  let pending;
  let failed = false;
  async function commit(snapshot) {
    if (snapshot === committed) return;
    try {
      const state = JSON.parse(snapshot);
      const layout = splitState(state);
      const next = metadata(layout, state, revision + 1);
      await ensureCollections(
        database,
        [...layout.tables.keys()].filter((name) => !committedTables.has(name)),
      );
      await transaction(client, async (session) => {
        const result = await meta.replaceOne(
          { _id: storeId, revision, schemaVersion: 2 },
          next,
          { session },
        );
        if (result.matchedCount !== 1)
          throw new Error("Store revision changed.");
        await sync(database, committedTables, layout.tables, session);
      });
      revision = next.revision;
      committedTables = layout.tables;
      committed = snapshot;
    } catch (error) {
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
      return await transaction(client, async (session) => {
        const saved = await meta.findOne({ _id: storeId }, { session });
        if (!saved) throw new Error("MongoDB metadata is missing.");
        let registeredUsers = 0;
        for (const category of accountNames)
          registeredUsers += await database
            .collection(`${category}_accounts`)
            .countDocuments({ id: { $ne: "environment-admin" } }, { session });
        const properties = await database
          .collection("properties")
          .countDocuments({}, { session });
        const enquiries =
          (await database
            .collection("enquiries")
            .countDocuments({}, { session })) +
          (await database
            .collection("site_visits")
            .countDocuments({}, { session }));
        return {
          database: database.databaseName,
          schemaVersion: 2,
          collection: "app_metadata",
          documentId: storeId,
          revision: saved.revision,
          lastSavedAt: saved.updatedAt,
          registeredUsers,
          properties,
          enquiries,
          collections: saved.collectionCounts,
          layout: "separate-collections",
        };
      });
    } catch (error) {
      throw unavailable(error);
    }
  }
  return { db, persist, waitForWrites, readStatus };
}
module.exports = { loadCollectionStore };
