const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  splitState,
  joinState,
  migrateAuthHistory,
} = require("../storage/collectionLayout");
const defaults = require("../config/siteDefaults.json");

test("separate collections preserve accounts, private tools, CMS, history, IDs and ordering", () => {
  const state = {
    users: [
      {
        id: "a",
        name: "Owner",
        accountType: "owner",
        passwordHash: "hash",
        publicProfile: {
          companyName: "Owner Agency",
          photoUrl: "https://example.test/avatar.jpg",
          phone: "9876543210",
        },
        saved: ["p2", "p1"],
        searches: [{ id: "search", filters: { city: "Jaipur" } }],
        preferences: null,
        propertyNotes: [{ propertyId: "p1", revision: 2 }],
        recentViews: [{ propertyId: "p2" }],
        recentSearches: [],
      },
      { id: "environment-admin", name: "Admin", role: "admin", saved: [] },
      {
        id: "b",
        name: "Buyer",
        accountType: "buyer",
        preferences: { budget: 5000000 },
      },
      { id: "d", name: "Dealer", accountType: "dealer-builder" },
      { id: "old", name: "Unassigned" },
    ],
    properties: [
      { id: "p2", ownerId: "a", title: "Two" },
      { id: "p1", ownerId: "a", title: "One" },
    ],
    enquiries: [
      { id: "visit", kind: "visit", senderId: "b", ownerId: "a" },
      { id: "lead", senderId: "b", ownerId: "a" },
    ],
    signupRecords: [{ id: "s1", userId: "a", accountType: "owner" }],
    loginRecords: [
      { id: "l1", userId: "environment-admin", audience: "admin" },
    ],
    site: structuredClone(defaults),
    contentVersion: 1,
    siteRevision: 17,
    priceTrendHistory: [
      { id: '["locality", "Jaipur"]', day: "2026-11-29" },
      { id: '["locality", "Jaipur"]', day: "2026-11-30" },
    ],
    futureFeature: [{ id: "new", content: "Preserved" }],
  };
  const layout = splitState(state);
  assert.deepEqual(joinState(layout.tables, layout.schema), state);
  assert.equal(
    layout.tables.get("owner_accounts").get("a").passwordHash,
    "hash",
  );
  assert.equal(layout.tables.get("owner_accounts").get("a").saved, undefined);
  assert.equal(layout.tables.get("buyer_accounts").size, 1);
  assert.equal(layout.tables.get("dealer_accounts").size, 1);
  assert.equal(layout.tables.get("site_visits").size, 1);
  assert.equal(layout.tables.get("enquiries").size, 1);
  assert.equal(layout.tables.get("saved_properties").size, 2);
  assert.equal(
    layout.tables.get("cms_pages").size,
    Object.keys(defaults.pages).length,
  );
  assert.equal(
    layout.tables.get("website_settings").get("home").value.banners,
    undefined,
  );
  assert.equal(layout.tables.get("price_trend_history").size, 2);
});

test("auth migration is idempotent and records only the known historical login", () => {
  const state = {
    users: [
      {
        id: "a",
        name: "A",
        accountType: "buyer",
        passwordHash: "secret-hash",
        lastLoginAt: "2026-11-30T10:00:00Z",
      },
      { id: "b", accountType: "owner" },
      { id: "environment-admin" },
    ],
    signupRecords: [{ id: "new", userId: "a", accountType: "buyer" }],
  };
  migrateAuthHistory(state);
  migrateAuthHistory(state);
  assert.equal(state.signupRecords.length, 2);
  assert.equal(state.loginRecords.length, 1);
  assert.equal(state.loginRecords[0].source, "last-known-login");
  assert.equal(state.loginRecords[0].createdAt, state.users[0].lastLoginAt);
  assert.equal(state.loginRecords[0].passwordHash, undefined);
});

test("duplicate property IDs fail before a database write can overwrite a record", () => {
  assert.throws(
    () =>
      splitState({
        users: [],
        properties: [{ id: "duplicate" }, { id: "duplicate" }],
      }),
    /Duplicate record ID/,
  );
});
