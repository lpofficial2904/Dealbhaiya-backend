const { createHash } = require("node:crypto");
const accountNames = ["buyer", "owner", "dealer", "admin", "unassigned"];
const arrayNames = {
  properties: "properties",
  audit: "admin_audit",
  offers: "property_offers",
  localityReviews: "locality_reviews",
  marketHistory: "market_history",
  priceTrendHistory: "price_trend_history",
  marketSearches: "market_searches",
};
const relations = {
  publicProfile: "advertiser_profiles",
  saved: "saved_properties",
  searches: "saved_searches",
  recentViews: "recent_views",
  recentSearches: "recent_searches",
  propertyNotes: "property_notes",
  preferences: "buyer_preferences",
};
const homeNames = {
  banners: "home_banners",
  localities: "localities",
  services: "services",
  faqs: "faqs",
};
const bucket = (user) =>
  user.audience === "admin" || user.id === "environment-admin"
    ? "admin"
    : { buyer: "buyer", owner: "owner", "dealer-builder": "dealer" }[
        user.accountType
      ] || "unassigned";
const snake = (key) => key.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase());
const clone = (value) => JSON.parse(JSON.stringify(value));
function row(value, index, id) {
  return {
    ...(value && typeof value === "object" && !Array.isArray(value)
      ? value
      : { _primitive: true, value }),
    _id: id ?? (typeof value?.id === "string" ? value.id : `row:${index}`),
    _storeOrder: index,
  };
}
function value({ _id, _storeOrder, _primitive, ...entry }) {
  return _primitive ? entry.value : entry;
}

function splitState(input) {
  const state = clone(input);
  const tables = new Map();
  const schema = {
    arrays: {},
    siteHomeArrays: [],
    userFields: Object.keys(relations),
  };
  const put = (name, records) => {
    const documents = new Map(records.map((record) => [record._id, record]));
    if (documents.size !== records.length)
      throw new Error(`Duplicate record ID in ${name}.`);
    tables.set(name, documents);
  };
  for (const category of accountNames) {
    put(`${category}_accounts`, []);
    put(`${category}_signups`, []);
    put(`${category}_logins`, []);
  }
  for (const name of Object.values(relations)) put(name, []);
  (state.users || []).forEach((user, index) => {
    const account = { ...user, _relations: [] };
    for (const [key, name] of Object.entries(relations)) {
      if (!(key in account)) continue;
      const field = account[key];
      account._relations.push({ key, array: Array.isArray(field) });
      const entries = Array.isArray(field) ? field : [field];
      entries.forEach((entry, position) => {
        const document = {
          _id: `${user.id}:${position}`,
          userId: user.id,
          value: entry,
          _storeOrder: position,
        };
        tables.get(name).set(document._id, document);
      });
      delete account[key];
    }
    const document = row(account, index, user.id);
    if (tables.get(`${bucket(user)}_accounts`).has(document._id))
      throw new Error("Duplicate account ID.");
    tables.get(`${bucket(user)}_accounts`).set(document._id, document);
  });
  delete state.users;
  for (const [key, suffix] of [
    ["signupRecords", "signups"],
    ["loginRecords", "logins"],
  ]) {
    (state[key] || []).forEach((record, index) => {
      const document = row(record, index);
      tables.get(`${bucket(record)}_${suffix}`).set(document._id, document);
    });
    delete state[key];
  }
  for (const [name, predicate] of [
    ["enquiries", (entry) => entry.kind !== "visit"],
    ["site_visits", (entry) => entry.kind === "visit"],
  ]) {
    put(
      name,
      (state.enquiries || [])
        .map((entry, index) => row(entry, index))
        .filter((entry) => predicate(entry)),
    );
  }
  delete state.enquiries;
  for (const key of new Set([
    ...Object.keys(arrayNames),
    ...Object.keys(state).filter((key) => Array.isArray(state[key])),
  ])) {
    const name = arrayNames[key] || `data_${snake(key)}`;
    schema.arrays[key] = { name, present: key in state };
    put(
      name,
      (state[key] || []).map((entry, index) =>
        row(
          entry,
          index,
          ["priceTrendHistory", "marketHistory"].includes(key)
            ? createHash("sha256")
                .update(
                  JSON.stringify([entry.id || entry.key || index, entry.day]),
                )
                .digest("hex")
            : undefined,
        ),
      ),
    );
    delete state[key];
  }
  const site = state.site;
  schema.sitePresent = Boolean(site);
  if (site) {
    put(
      "navigation_links",
      (site.navigation || []).map((entry, index) => row(entry, index)),
    );
    schema.navigationPresent = "navigation" in site;
    delete site.navigation;
    put(
      "cms_pages",
      Object.entries(site.pages || {}).map(([slug, content], index) => ({
        _id: slug,
        _storeOrder: index,
        slug,
        content,
      })),
    );
    schema.pagesPresent = "pages" in site;
    delete site.pages;
    for (const [key, name] of Object.entries(homeNames)) {
      if (site.home && key in site.home) schema.siteHomeArrays.push(key);
      put(
        name,
        (site.home?.[key] || []).map((entry, index) => row(entry, index)),
      );
      if (site.home) delete site.home[key];
    }
    put(
      "website_settings",
      Object.entries(site).map(([key, entry]) => ({ _id: key, value: entry })),
    );
  } else {
    for (const name of [
      "navigation_links",
      "cms_pages",
      "website_settings",
      ...Object.values(homeNames),
    ])
      put(name, []);
  }
  delete state.site;
  put(
    "app_settings",
    Object.entries(state).map(([key, entry]) => ({ _id: key, value: entry })),
  );
  return { tables, schema };
}

function joinState(tables, schema) {
  const docs = (name) =>
    [...(tables.get(name)?.values() || [])]
      .map(clone)
      .sort((a, b) => (a._storeOrder || 0) - (b._storeOrder || 0));
  const db = Object.fromEntries(
    docs("app_settings").map((entry) => [entry._id, entry.value]),
  );
  db.users = accountNames
    .flatMap((category) => docs(`${category}_accounts`))
    .sort((a, b) => a._storeOrder - b._storeOrder)
    .map((entry) => {
      const { _relations = [], ...user } = value(entry);
      for (const relation of _relations) {
        const records = docs(relations[relation.key])
          .filter((record) => record.userId === user.id)
          .map((record) => record.value);
        user[relation.key] = relation.array ? records : records[0];
      }
      return user;
    });
  for (const [key, suffix] of [
    ["signupRecords", "signups"],
    ["loginRecords", "logins"],
  ])
    db[key] = accountNames
      .flatMap((category) => docs(`${category}_${suffix}`))
      .sort((a, b) => a._storeOrder - b._storeOrder)
      .map(value);
  db.enquiries = [...docs("enquiries"), ...docs("site_visits")]
    .sort((a, b) => a._storeOrder - b._storeOrder)
    .map(value);
  for (const [key, spec] of Object.entries(schema.arrays))
    if (spec.present) db[key] = docs(spec.name).map(value);
  if (schema.sitePresent) {
    db.site = Object.fromEntries(
      docs("website_settings").map((entry) => [entry._id, entry.value]),
    );
    if (schema.navigationPresent)
      db.site.navigation = docs("navigation_links").map(value);
    if (schema.pagesPresent)
      db.site.pages = Object.fromEntries(
        docs("cms_pages").map((entry) => [entry.slug, entry.content]),
      );
    for (const key of schema.siteHomeArrays)
      db.site.home[key] = docs(homeNames[key]).map(value);
  }
  return db;
}

function migrateAuthHistory(db) {
  db.signupRecords ||= [];
  const registered = new Set(db.signupRecords.map((entry) => entry.userId));
  db.signupRecords.push(
    ...(db.users || [])
      .filter(
        (user) => user.id !== "environment-admin" && !registered.has(user.id),
      )
      .map((user) => ({
        id: `legacy-signup:${user.id}`,
        userId: user.id,
        accountType: user.accountType || null,
        name: user.name,
        email: user.email,
        createdAt: user.createdAt,
        source: "existing-account",
      })),
  );
  db.loginRecords ||= [];
  const loggedIn = new Set(db.loginRecords.map((entry) => entry.userId));
  db.loginRecords.push(
    ...(db.users || [])
      .filter((user) => user.lastLoginAt && !loggedIn.has(user.id))
      .map((user) => ({
        id: `legacy-login:${user.id}`,
        userId: user.id,
        accountType: user.accountType || null,
        audience: user.id === "environment-admin" ? "admin" : "website",
        createdAt: user.lastLoginAt,
        source: "last-known-login",
        success: true,
      })),
  );
  return db;
}
module.exports = { splitState, joinState, migrateAuthHistory, accountNames };
