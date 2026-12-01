const path = require("node:path");
require("dotenv").config({
  quiet: true,
  path: path.join(__dirname, "../.env"),
});
const { MongoClient } = require("mongodb");
const { mongoStartupMessage } = require("../services/mongoStore");

async function check() {
  if (!process.env.MONGODB_URI?.trim())
    throw new Error("MONGODB_URI is missing in backend/.env.");
  const client = new MongoClient(process.env.MONGODB_URI, {
    serverSelectionTimeoutMS: 8000,
  });
  try {
    await client.connect();
    const db = client.db(process.env.MONGODB_DB || "dealbhaiya");
    await db.command({ ping: 1 });
    const metadata = await db
      .collection("app_metadata")
      .findOne({ _id: "marketplace" });
    if (metadata?.schemaVersion === 2) {
      const collections = Object.fromEntries(
        await Promise.all(
          metadata.collections.map(async (name) => [
            name,
            await db.collection(name).countDocuments(),
          ]),
        ),
      );
      let registeredUsers = 0;
      for (const category of [
        "buyer",
        "owner",
        "dealer",
        "admin",
        "unassigned",
      ])
        registeredUsers += await db
          .collection(`${category}_accounts`)
          .countDocuments({ id: { $ne: "environment-admin" } });
      console.log(
        JSON.stringify({
          connected: true,
          database: db.databaseName,
          layout: "separate-collections",
          schemaVersion: 2,
          revision: metadata.revision,
          lastSavedAt: metadata.updatedAt,
          registeredUsers,
          properties: collections.properties || 0,
          enquiries:
            (collections.enquiries || 0) + (collections.site_visits || 0),
          collections,
        }),
      );
      return;
    }
    const state = await db.collection("marketplace_state").findOne(
      { _id: "marketplace" },
      {
        projection: {
          revision: 1,
          updatedAt: 1,
          "data.properties.id": 1,
          "data.users.id": 1,
          "data.users.accountType": 1,
          "data.users.lastLoginAt": 1,
          "data.enquiries.id": 1,
        },
      },
    );
    console.log(
      JSON.stringify({
        connected: true,
        database: db.databaseName,
        collection: "marketplace_state",
        revision: state?.revision,
        lastSavedAt: state?.updatedAt || null,
        registeredUsers: (state?.data?.users || []).filter(
          (user) => user.id !== "environment-admin",
        ).length,
        successfulLogins: (state?.data?.users || []).filter(
          (user) => user.lastLoginAt,
        ).length,
        enquiries: state?.data?.enquiries?.length || 0,
        properties: state?.data?.properties?.length || 0,
        accounts: Object.fromEntries(
          ["buyer", "owner", "dealer-builder"].map((type) => [
            type,
            (state?.data?.users || []).filter(
              (user) => user.accountType === type,
            ).length,
          ]),
        ),
      }),
    );
  } catch (error) {
    throw new Error(mongoStartupMessage(error));
  } finally {
    await client.close();
  }
}
check().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
