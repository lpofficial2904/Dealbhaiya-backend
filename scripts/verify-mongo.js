const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
require("dotenv").config({
  quiet: true,
  path: path.join(__dirname, "../.env"),
});
const { MongoClient } = require("mongodb");
const createApp = require("../app");
const {
  connectMongoStore,
  mongoStartupMessage,
} = require("../services/mongoStore");
const defaults = require("../config/siteDefaults.json");

// Exercise the real Atlas driver and HTTP routes in a unique, disposable database.
// The configured application database is never written to by this check.
async function verify() {
  const mongoUri = process.env.MONGODB_URI?.trim();
  if (!mongoUri) throw new Error("Set MONGODB_URI in backend/.env.");
  const applicationDatabase = process.env.MONGODB_DB || "dealbhaiya";
  const testDatabase = `db_verify_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
  const dataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "dealbhaiya-atlas-verify-"),
  );
  const config = {
    mongoUri,
    mongoDb: testDatabase,
    dataDir,
    site: "http://localhost:5173",
    collectionLayout: 2,
  };
  const inspector = new MongoClient(mongoUri, {
    serverSelectionTimeoutMS: 8000,
  });
  let mongo, server, base;
  const accounts = [];
  const password = randomUUID() + "Aa1!";
  const start = async (readInitialData) => {
    mongo = await connectMongoStore(config, readInitialData);
    const runtime = createApp(config, mongo);
    await runtime.ready;
    server = await new Promise((resolve) => {
      const listener = runtime.app.listen(0, "127.0.0.1", () =>
        resolve(listener),
      );
    });
    base = `http://127.0.0.1:${server.address().port}`;
  };
  const stop = async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    server = undefined;
    await mongo?.close();
    mongo = undefined;
  };
  const request = async (route, { body, cookie, expected = 200 } = {}) => {
    const response = await fetch(base + "/api" + route, {
      method: body ? "POST" : "GET",
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json();
    assert.equal(
      response.status,
      expected,
      `${route}: ${data.error || response.status}`,
    );
    return { data, cookie: response.headers.get("set-cookie")?.split(";")[0] };
  };
  try {
    await inspector.connect();
    const legacySite = structuredClone(defaults);
    legacySite.moderation.requireApproval = false;
    await inspector
      .db(testDatabase)
      .collection("marketplace_state")
      .insertOne({
        _id: "marketplace",
        revision: 4,
        data: {
          users: [
            {
              id: "legacy-owner",
              name: "Existing Owner",
              email: "legacy@atlas-verification.example.test",
              accountType: "owner",
              role: "user",
              status: "active",
              passwordHash: require("bcryptjs").hashSync(password, 4),
              saved: [],
              createdAt: new Date().toISOString(),
            },
          ],
          properties: [
            {
              id: "legacy-property",
              ownerId: "legacy-owner",
              title: "Existing property preserved",
              type: "Apartment",
              purpose: "buy",
              price: 5000000,
              area: 1000,
              city: "Jaipur",
              locality: "Mansarovar",
              publicationStatus: "published",
            },
          ],
          enquiries: [],
          contentVersion: 1,
          site: legacySite,
        },
      });
    await start(() => {
      const site = structuredClone(defaults);
      site.moderation.requireApproval = false;
      return {
        users: [],
        properties: [],
        enquiries: [],
        contentVersion: 1,
        site,
      };
    });
    for (const accountType of ["buyer", "owner", "dealer-builder"]) {
      const credentials = {
        name: `Atlas verification ${accountType}`,
        email: `${accountType}@atlas-verification.example.test`,
        password,
        accountType,
      };
      const signup = await request("/auth/register", { body: credentials });
      const login = await request("/auth/login", { body: credentials });
      assert.ok(login.cookie);
      const created = await request("/properties", {
        cookie: login.cookie,
        expected: 201,
        body: {
          title: `Atlas verification ${accountType} property`,
          type: "Apartment",
          purpose: "buy",
          price: 6500000,
          area: 1200,
          bhk: 2,
          city: "Jaipur",
          state: "Rajasthan",
          locality: "Mansarovar",
          status: "Ready to move",
          image: "https://images.unsplash.com/photo-1600607687920-4e2a09cf159d",
          description:
            "An isolated database persistence verification property with sufficient details.",
          amenities: ["Parking"],
        },
      });
      assert.equal(created.data.property.ownerId, signup.data.user.id);
      accounts.push({
        credentials,
        cookie: login.cookie,
        id: signup.data.user.id,
        propertyId: created.data.property.id,
      });
    }
    await request("/enquiries", {
      cookie: accounts[0].cookie,
      expected: 201,
      body: {
        propertyId: accounts[1].propertyId,
        name: "Atlas test buyer",
        email: accounts[0].credentials.email,
        phone: "9876543210",
        message: "Please send the full details for this verification property.",
      },
    });
    const database = inspector.db(testDatabase);
    assert.equal(await database.collection("properties").countDocuments(), 4);
    assert.equal(await database.collection("enquiries").countDocuments(), 1);
    assert.equal(
      (
        await database
          .collection("properties")
          .findOne({ id: "legacy-property" })
      ).ownerId,
      "legacy-owner",
    );
    assert.equal(
      (
        await database
          .collection("migration_backups")
          .findOne({ _id: "marketplace-v1" })
      ).snapshot.revision,
      4,
    );
    assert.equal(
      (
        await database
          .collection("marketplace_state")
          .findOne({ _id: "marketplace" })
      ).data,
      undefined,
    );
    for (const account of accounts) {
      const category =
        account.credentials.accountType === "dealer-builder"
          ? "dealer"
          : account.credentials.accountType;
      const user = await database
        .collection(`${category}_accounts`)
        .findOne({ id: account.id });
      assert.ok(user.lastLoginAt);
      assert.match(user.passwordHash, /^\$2/);
      assert.equal(user.password, undefined);
      assert.equal(
        (
          await database
            .collection("properties")
            .findOne({ id: account.propertyId })
        ).ownerId,
        account.id,
      );
      assert.equal(
        await database
          .collection(`${category}_signups`)
          .countDocuments({ userId: account.id }),
        1,
      );
      const logins = await database
        .collection(`${category}_logins`)
        .find({ userId: account.id })
        .toArray();
      assert.equal(logins.length, 1);
      assert.equal(logins[0].passwordHash, undefined);
      assert.equal(logins[0].password, undefined);
    }
    await stop();
    await start(() =>
      assert.fail("Restart must load MongoDB, not local files"),
    );
    for (const account of accounts) {
      const login = await request("/auth/login", { body: account.credentials });
      assert.equal(login.data.user.id, account.id);
      const activity = await request("/account", { cookie: login.cookie });
      assert.equal(activity.data.properties.length, 1);
      assert.equal(activity.data.properties[0].id, account.propertyId);
      if (account.credentials.accountType === "owner")
        assert.equal(activity.data.received.length, 1);
      if (account.credentials.accountType === "buyer")
        assert.equal(activity.data.sent.length, 1);
    }
    const status = await mongo.readStatus();
    assert.equal(status.registeredUsers, 4);
    assert.equal(status.properties, 4);
    assert.equal(status.enquiries, 1);
    assert.ok(status.lastSavedAt);
    const legacyUser = mongo.db.users.find(
      (user) => user.id === "legacy-owner",
    );
    legacyUser.saved.push(accounts[0].propertyId);
    legacyUser.accountType = "dealer-builder";
    legacyUser.publicProfile = {
      companyName: "Verified Agency",
      phone: "9876543210",
      address: "Jaipur",
      about: "Atlas profile persistence check.",
      photoUrl: "https://example.test/avatar.jpg",
      reraNumber: "TEST-42",
    };
    mongo.db.site.brand.tagline = "Verified separated CMS content";
    mongo.db.properties.find(
      (property) => property.id === "legacy-property",
    ).title = "Updated legacy property";
    mongo.db.properties.find(
      (property) => property.id === "legacy-property",
    ).moreDetails = {
      about: "Extended property description verified in MongoDB.",
      overview: [{ label: "Floors", value: "2" }],
      specifications: [
        {
          title: "Flooring",
          details: "Vitrified tiles specified by the advertiser.",
        },
      ],
    };
    await mongo.persist();
    assert.equal(
      await database
        .collection("owner_accounts")
        .countDocuments({ id: "legacy-owner" }),
      0,
    );
    assert.equal(
      await database
        .collection("dealer_accounts")
        .countDocuments({ id: "legacy-owner" }),
      1,
    );
    assert.equal(
      (
        await database
          .collection("properties")
          .findOne({ id: "legacy-property" })
      ).title,
      "Updated legacy property",
    );
    assert.equal(
      (await database.collection("website_settings").findOne({ _id: "brand" }))
        .value.tagline,
      "Verified separated CMS content",
    );
    await stop();
    await start(() =>
      assert.fail("Second restart must use separate collections"),
    );
    assert.deepEqual(
      mongo.db.users.find((user) => user.id === "legacy-owner").saved,
      [accounts[0].propertyId],
    );
    assert.equal(mongo.db.site.brand.tagline, "Verified separated CMS content");
    assert.equal(
      mongo.db.properties.find((property) => property.id === "legacy-property")
        .moreDetails.specifications[0].title,
      "Flooring",
    );
    assert.equal(
      (
        await database
          .collection("properties")
          .findOne({ id: "legacy-property" })
      ).moreDetails.overview[0].value,
      "2",
    );
    assert.equal(
      mongo.db.users.find((user) => user.id === "legacy-owner").publicProfile
        .companyName,
      "Verified Agency",
    );
    assert.equal(
      (
        await database
          .collection("advertiser_profiles")
          .findOne({ userId: "legacy-owner" })
      ).value.phone,
      "9876543210",
    );
    assert.equal(
      await database.collection("migration_backups").countDocuments(),
      1,
    );

    // Force a failure after an account update, inside the same multi-collection transaction.
    let rejectProperties = false;
    const failingDatabase = {
      databaseName: database.databaseName,
      collection(name) {
        const collection = database.collection(name);
        return new Proxy(collection, {
          get(target, key) {
            if (
              name === "properties" &&
              key === "bulkWrite" &&
              rejectProperties
            )
              return async () => {
                throw new Error("Injected collection write failure");
              };
            const result = Reflect.get(target, key, target);
            return typeof result === "function" ? result.bind(target) : result;
          },
        });
      },
    };
    const failingStore =
      await require("../storage/collectionStore").loadCollectionStore(
        inspector,
        failingDatabase,
        () => assert.fail("Existing collection data expected"),
      );
    const previousRevision = (
      await database.collection("app_metadata").findOne({ _id: "marketplace" })
    ).revision;
    failingStore.db.users.find((user) => user.id === "legacy-owner").name =
      "Must roll back";
    failingStore.db.properties.find(
      (property) => property.id === "legacy-property",
    ).title = "Must roll back";
    rejectProperties = true;
    await assert.rejects(failingStore.persist(), { status: 503 });
    assert.equal(
      (
        await database
          .collection("app_metadata")
          .findOne({ _id: "marketplace" })
      ).revision,
      previousRevision,
    );
    assert.equal(
      (
        await database
          .collection("dealer_accounts")
          .findOne({ id: "legacy-owner" })
      ).name,
      "Existing Owner",
    );
    assert.equal(
      (
        await database
          .collection("properties")
          .findOne({ id: "legacy-property" })
      ).title,
      "Updated legacy property",
    );
    assert.equal(fs.existsSync(path.join(dataDir, "store.json")), false);
    console.log(
      JSON.stringify({
        verified: true,
        storage: "mongodb",
        signupAndLogin: ["buyer", "owner", "dealer-builder"],
        propertiesSavedAndReloaded: 3,
        enquiriesSavedAndReloaded: 1,
        restartVerified: true,
        localJsonWritten: false,
        applicationDatabaseUnchanged: true,
        collectionLayout: 2,
        legacyUserAndPropertyPreserved: true,
        separateSignupAndLoginCollections: true,
        cmsAndPrivateToolsReloaded: true,
        transactionRollbackVerified: true,
        advertiserProfileReloaded: true,
        propertySpecificationsReloaded: true,
      }),
    );
  } finally {
    await stop();
    // Drop only the exact database generated above, never the application database.
    assert.match(testDatabase, /^db_verify_[a-f0-9]{16}$/);
    assert.notEqual(testDatabase, applicationDatabase);
    try {
      await inspector.db(testDatabase).dropDatabase();
    } finally {
      await inspector.close();
    }
    const secret = path.join(dataDir, ".session-secret");
    if (fs.existsSync(secret)) fs.unlinkSync(secret);
    const uploads = path.join(dataDir, "uploads");
    if (fs.existsSync(uploads)) fs.rmdirSync(uploads);
    fs.rmdirSync(dataDir);
  }
}
verify().catch((error) => {
  console.error(
    JSON.stringify({
      errorType: error.name,
      code: error.code,
      detail: error.message
        .replaceAll(process.env.MONGODB_URI || "[no-uri]", "[redacted]")
        .replace(/mongodb(?:\+srv)?:\/\/\S+/gi, "[redacted]"),
    }),
  );
  console.error(
    error.name === "AssertionError"
      ? error.message
      : mongoStartupMessage(error),
  );
  process.exitCode = 1;
});
