const { test } = require("node:test");
const assert = require("node:assert/strict");
const adminUsers = require("../services/adminUsers");
const { publicUser } = require("../utils/values");

test("admin activity attributes listings and leads to account IDs across all account types", () => {
  const db = {
    users: [
      {
        id: "owner",
        name: "Owner",
        email: "shared@test.local",
        accountType: "owner",
        passwordHash: "private",
        lastLoginAt: "2026-11-30T10:00:00Z",
      },
      {
        id: "buyer",
        name: "Buyer",
        email: "buyer@test.local",
        accountType: "buyer",
      },
      {
        id: "dealer",
        name: "Dealer",
        email: "dealer@test.local",
        accountType: "dealer-builder",
      },
      {
        id: "other",
        name: "Other",
        email: "shared@test.local",
        accountType: "owner",
      },
    ],
    properties: [
      { id: "live", ownerId: "owner", publicationStatus: "published" },
      { id: "draft", ownerId: "owner", publicationStatus: "draft" },
      { id: "archive", ownerId: "owner", publicationStatus: "archived" },
      {
        id: "sold",
        ownerId: "owner",
        publicationStatus: "published",
        availability: "sold",
      },
      {
        id: "dealer-listing",
        ownerId: "dealer",
        publicationStatus: "published",
      },
      { id: "buyer-listing", ownerId: "buyer", publicationStatus: "draft" },
    ],
    enquiries: [
      {
        id: "one",
        ownerId: "owner",
        senderId: "buyer",
        propertyId: "live",
        status: "new",
      },
      {
        id: "repeat",
        ownerId: "owner",
        senderId: "buyer",
        propertyId: "live",
        status: "contacted",
      },
      {
        id: "historic",
        ownerId: "owner",
        senderId: "dealer",
        propertyId: "deleted",
        status: "closed",
      },
      {
        id: "spam",
        ownerId: "owner",
        senderId: "other",
        propertyId: "live",
        status: "spam",
      },
      {
        id: "visit",
        ownerId: "owner",
        senderId: "buyer",
        propertyId: "live",
        kind: "visit",
        status: "requested",
      },
    ],
  };
  const users = adminUsers({
    db,
    allProperties: () =>
      db.properties.filter((p) => ["live", "dealer-listing"].includes(p.id)),
    publicUser,
  });
  const owner = users.find((user) => user.id === "owner");
  assert.equal(owner.propertyCount, 4);
  assert.equal(owner.publishedCount, 1);
  assert.equal(owner.draftCount, 1);
  assert.equal(owner.archivedCount, 1);
  assert.equal(owner.enquiriesReceived, 4);
  assert.equal(owner.leadCount, 3);
  assert.equal(owner.uniqueLeadCount, 2);
  assert.equal(owner.newLeadCount, 1);
  assert.equal(owner.visitsReceived, 1);
  assert.equal(owner.lastLoginAt, db.users[0].lastLoginAt);
  assert.equal(owner.passwordHash, undefined);
  const buyer = users.find((user) => user.id === "buyer");
  assert.equal(buyer.enquiriesSent, 2);
  assert.equal(buyer.visitsSent, 1);
  assert.equal(buyer.propertyCount, 1);
  assert.equal(buyer.leadCount, 0);
  assert.equal(users.find((user) => user.id === "dealer").propertyCount, 1);
  assert.equal(users.find((user) => user.id === "other").enquiriesReceived, 0);
});
