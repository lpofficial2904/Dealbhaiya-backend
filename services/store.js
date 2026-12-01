const fs = require("node:fs");
const path = require("node:path");
const samples = require("../seed/properties.json");
const { defaults: siteDefaults, clone } = require("./siteContent");
const { recordMarketSnapshot } = require("./marketData");
const createLiveUpdates = require("./liveUpdates");

function readLocalStore(dataDir) {
  const storePath = path.join(dataDir, "store.json");
  return fs.existsSync(storePath)
    ? JSON.parse(fs.readFileSync(storePath, "utf8"))
    : { users: [], properties: [], enquiries: [] };
}

function writeLocalStore(dataDir, db) {
  const storePath = path.join(dataDir, "store.json");
  const tmp = `${storePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, storePath);
}

function createStore({ dataDir, mongoUri }, mongo) {
  if (mongoUri && !mongo) {
    throw new Error(
      "MongoDB is configured but not connected. Refusing to save to local JSON.",
    );
  }
  const uploadsDir = path.join(dataDir, "uploads");
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = mongo?.db ?? readLocalStore(dataDir);
  const persistData = mongo?.persist ?? (() => writeLocalStore(dataDir, db));
  const liveUpdates = createLiveUpdates();
  const adminUpdates = createLiveUpdates();
  const persist = async () => {
    recordMarketSnapshot(db);
    await persistData();
    liveUpdates.publish({
      site: db.site,
      properties: allProperties(),
      advertisers: db.users.map(
        ({ id, name, accountType, status, publicProfile }) => ({
          id,
          name,
          accountType,
          status,
          publicProfile,
        }),
      ),
    });
    adminUpdates.publish({
      users: db.users.map(
        ({
          id,
          name,
          email,
          accountType,
          role,
          status,
          lastLoginAt,
          saved,
          publicProfile,
        }) => ({
          id,
          name,
          email,
          accountType,
          role,
          status,
          lastLoginAt,
          saved,
          publicProfile,
        }),
      ),
      properties: db.properties,
      enquiries: db.enquiries,
      siteRevision: db.siteRevision,
    });
  };
  if (!db.contentVersion) {
    const existing = new Set(db.properties.map((p) => p.id));
    db.properties = [
      ...samples
        .filter((p) => !existing.has(p.id))
        .map((p, index) => ({
          ...p,
          publicationStatus: "published",
          isFeatured: index < 4,
        })),
      ...db.properties,
    ];
    db.contentVersion = 1;
  }
  db.site ||= clone(siteDefaults);
  db.siteRevision ||= 1;
  db.site.home.featuredMode ||= "all";
  // Add new CMS fields without replacing existing administrator content.
  db.site.home.text = { ...siteDefaults.home.text, ...db.site.home.text };
  db.site.footer.socialLinks = {
    ...siteDefaults.footer.socialLinks,
    ...db.site.footer.socialLinks,
  };
  db.site.home.featuredCategories ||= [...db.site.catalogs.propertyTypes];
  db.site.home.featuredLimit ??= 6;
  require("./coverage")(db, siteDefaults);
  db.audit ||= [];
  for (const user of db.users) {
    user.role ||= "user";
    user.status ||= "active";
  }
  const allProperties = () =>
    db.properties.filter(
      (p) =>
        !["draft", "archived"].includes(p.publicationStatus) &&
        !["sold", "rented", "paused"].includes(p.availability) &&
        !db.users.some((u) => u.id === p.ownerId && u.status === "blocked"),
    );
  return { db, persist, allProperties, uploadsDir, liveUpdates, adminUpdates };
}

module.exports = createStore;
module.exports.readLocalStore = readLocalStore;
module.exports.writeLocalStore = writeLocalStore;
