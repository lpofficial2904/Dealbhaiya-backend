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
    const state = await db
      .collection("marketplace_state")
      .findOne(
        { _id: "marketplace" },
        {
          projection: { "data.properties.id": 1, "data.users.accountType": 1 },
        },
      );
    console.log(
      JSON.stringify({
        connected: true,
        database: db.databaseName,
        collection: "marketplace_state",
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
