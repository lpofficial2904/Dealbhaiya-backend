const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const createApp = require("../app");
const dataDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "dealbhaiya-property-tools-"),
);
const config = { dataDir, site: "http://localhost:5173", port: 0 };
let server, base, owner, buyer, stranger, property;
const listing = {
  title: "Advanced tools family home",
  type: "Apartment",
  purpose: "buy",
  price: 6500000,
  area: 1200,
  bhk: 2,
  locality: "Mansarovar",
  city: "Jaipur",
  state: "Rajasthan",
  image: "https://example.test/home.jpg",
  status: "Ready to move",
  description:
    "A spacious family apartment for testing buyer and owner negotiation workflows.",
  amenities: ["Parking", "Lift"],
};
async function start() {
  const created = createApp(config);
  await created.ready;
  server = await new Promise((resolve) => {
    const s = created.app.listen(0, "127.0.0.1", () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
}
async function request(route, { method = "GET", body, cookie } = {}) {
  const res = await fetch(base + route, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return {
    status: res.status,
    data: await res.json(),
    cookie: res.headers.get("set-cookie")?.split(";")[0],
  };
}
async function createOffer(overrides = {}) {
  return request("/api/offers", {
    method: "POST",
    cookie: buyer,
    body: {
      propertyId: property.id,
      amount: 6000000,
      message: "I would like to discuss this proposal.",
      ...overrides,
    },
  });
}
before(async () => {
  await start();
  for (const [name, accountType] of [
    ["owner", "owner"],
    ["buyer", "buyer"],
    ["stranger", "buyer"],
  ]) {
    const registered = await request("/api/auth/register", {
      method: "POST",
      body: {
        name: `Tools ${name}`,
        email: `${name}@tools.test`,
        password: "ToolsTest123!",
        accountType,
      },
    });
    assert.equal(registered.status, 200);
    const result = await request("/api/auth/login", {
      method: "POST",
      body: {
        email: `${name}@tools.test`,
        password: "ToolsTest123!",
        accountType,
      },
    });
    assert.equal(result.status, 200);
    if (name === "owner") owner = result.cookie;
    else if (name === "buyer") buyer = result.cookie;
    else stranger = result.cookie;
  }
  const created = await request("/api/properties", {
    method: "POST",
    cookie: owner,
    body: listing,
  });
  assert.equal(created.status, 201);
  property = created.data.property;
});
after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("property briefs validate and persist privately to the signed-in account", async () => {
  const preferences = {
    purpose: "buy",
    budget: 7000000,
    city: "Jaipur",
    bhk: 2,
    minArea: 1000,
    amenities: ["Parking", "Lift"],
  };
  assert.equal((await request("/api/account/preferences")).status, 401);
  for (const values of [
    { budget: -1 },
    { bhk: true },
    { minArea: null },
    { amenities: "Parking" },
    { purpose: "sell" },
  ])
    assert.equal(
      (
        await request("/api/account/preferences", {
          method: "PUT",
          cookie: buyer,
          body: { ...preferences, ...values },
        })
      ).status,
      400,
    );
  assert.equal(
    (
      await request("/api/account/preferences", {
        method: "PUT",
        cookie: buyer,
        body: preferences,
      })
    ).status,
    200,
  );
  assert.equal(
    (await request("/api/account/preferences", { cookie: buyer })).data
      .preferences.budget,
    7000000,
  );
  assert.equal(
    (await request("/api/account/preferences", { cookie: owner })).data
      .preferences,
    null,
  );
  assert.equal(
    (await request("/api/auth/me", { cookie: buyer })).data.user.preferences,
    undefined,
  );
});

test("private property notebooks enforce ownership and protect against stale writes", async () => {
  const route = `/api/account/property-notes/${property.id}`;
  assert.equal((await request(route)).status, 401);
  assert.equal((await request(route, { cookie: buyer })).data.note.revision, 0);
  const note = {
    revision: 0,
    checked: ["documents", "visit"],
    notes: "Private question for my next visit.",
  };
  const saved = await request(route, {
    method: "PUT",
    cookie: buyer,
    body: note,
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.note.revision, 1);
  assert.equal(
    (await request(route, { method: "PUT", cookie: buyer, body: note })).status,
    409,
  );
  assert.equal((await request(route, { cookie: owner })).data.note.notes, "");
  assert.equal(
    (await request(route, { cookie: stranger })).data.note.notes,
    "",
  );
  assert.equal(
    (
      await request(route, {
        method: "PUT",
        cookie: buyer,
        body: { ...note, revision: 1, checked: ["not-a-real-check"] },
      })
    ).status,
    400,
  );
  assert.equal(
    (await request("/api/properties/" + property.id)).data.property
      .propertyNotes,
    undefined,
  );
});

test("offers reject anonymous, own, sample, invalid and duplicate proposals", async () => {
  const body = {
    propertyId: property.id,
    amount: 6000000,
    message: "Please consider my proposal.",
  };
  assert.equal(
    (await request("/api/offers", { method: "POST", body })).status,
    401,
  );
  assert.equal(
    (await request("/api/offers", { method: "POST", body, cookie: owner }))
      .status,
    400,
  );
  const sample = (await request("/api/properties")).data.properties.find(
    (p) => p.sample,
  );
  assert.equal((await createOffer({ propertyId: sample.id })).status, 404);
  for (const amount of [-1, 0, true, "", "invalid", 1e12])
    assert.equal((await createOffer({ amount })).status, 400);
  const created = await createOffer();
  assert.equal(created.status, 201);
  assert.equal((await createOffer()).status, 409);
  assert.equal(
    (await request("/api/account/offers", { cookie: stranger })).data.offers
      .length,
    0,
  );
  const route = `/api/offers/${created.data.offer.id}`;
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: stranger,
        body: { action: "accept", revision: 1 },
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: buyer,
        body: { action: "accept", revision: 1 },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: buyer,
        body: { action: "withdraw", revision: 1 },
      })
    ).status,
    200,
  );
});

test("buyer-owner counter-offers use revisions and agreement does not reserve the property", async () => {
  const created = await createOffer();
  const route = `/api/offers/${created.data.offer.id}`;
  const counter = await request(route, {
    method: "PATCH",
    cookie: owner,
    body: {
      action: "counter",
      revision: 1,
      amount: 6200000,
      message: "I can consider this updated amount.",
    },
  });
  assert.equal(counter.status, 200);
  assert.equal(counter.data.offer.revision, 2);
  assert.equal(counter.data.offer.amount, 6200000);
  assert.equal(counter.data.offer.history.length, 2);
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: buyer,
        body: { action: "accept", revision: 1 },
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: owner,
        body: { action: "accept", revision: 2 },
      })
    ).status,
    400,
  );
  const accepted = await request(route, {
    method: "PATCH",
    cookie: buyer,
    body: { action: "accept", revision: 2 },
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.data.offer.status, "accepted");
  assert.equal(accepted.data.offer.amount, 6200000);
  assert.equal((await request("/api/properties/" + property.id)).status, 200);
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: owner,
        body: {
          action: "counter",
          revision: 3,
          amount: 6300000,
          message: "This should be rejected.",
        },
      })
    ).status,
    409,
  );
});

test("unavailable listings block agreement but still let a buyer withdraw", async () => {
  const created = await createOffer();
  const route = `/api/offers/${created.data.offer.id}`;
  await request(`/api/properties/${property.id}/availability`, {
    method: "PATCH",
    cookie: owner,
    body: { availability: "paused" },
  });
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: owner,
        body: { action: "accept", revision: 1 },
      })
    ).status,
    409,
  );
  assert.equal(
    (await request("/api/account/offers", { cookie: buyer })).data.offers.find(
      (o) => o.id === created.data.offer.id,
    ).propertyAvailable,
    false,
  );
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: buyer,
        body: { action: "withdraw", revision: 1 },
      })
    ).status,
    200,
  );
  await request(`/api/properties/${property.id}/availability`, {
    method: "PATCH",
    cookie: owner,
    body: { availability: "available" },
  });
});

test("listing price changes require a fresh proposal rather than agreeing to stale terms", async () => {
  const created = await createOffer();
  const route = `/api/offers/${created.data.offer.id}`;
  const updated = await request(`/api/properties/${property.id}`, {
    method: "PUT",
    cookie: owner,
    body: { ...listing, price: 6800000 },
  });
  assert.equal(updated.status, 200);
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: owner,
        body: { action: "accept", revision: 1 },
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: buyer,
        body: { action: "withdraw", revision: 1 },
      })
    ).status,
    200,
  );
});

test("offers expire and private tools survive a backend restart", async () => {
  const created = await createOffer();
  await new Promise((resolve) => server.close(resolve));
  server = null;
  const file = path.join(dataDir, "store.json"),
    stored = JSON.parse(fs.readFileSync(file, "utf8"));
  stored.offers.find((o) => o.id === created.data.offer.id).expiresAt =
    "2000-01-01T00:00:00.000Z";
  fs.writeFileSync(file, JSON.stringify(stored));
  await start();
  const offers = (await request("/api/account/offers", { cookie: buyer })).data
    .offers;
  assert.equal(
    offers.find((o) => o.id === created.data.offer.id).status,
    "expired",
  );
  assert.equal(
    (
      await request(`/api/offers/${created.data.offer.id}`, {
        method: "PATCH",
        cookie: owner,
        body: { action: "accept", revision: 1 },
      })
    ).status,
    409,
  );
  assert.equal(
    (await request("/api/account/preferences", { cookie: buyer })).data
      .preferences.budget,
    7000000,
  );
  assert.equal(
    (
      await request(`/api/account/property-notes/${property.id}`, {
        cookie: buyer,
      })
    ).data.note.notes,
    "Private question for my next visit.",
  );
  assert.equal((await createOffer()).status, 201);
});
