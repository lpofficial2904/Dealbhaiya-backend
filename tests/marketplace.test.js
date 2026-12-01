const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const createApp = require("../app");

const dataDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "dealbhaiya-marketplace-"),
);
let server, base, owner, buyer, stranger;
const listing = {
  title: "Marketplace test apartment",
  type: "Apartment",
  purpose: "buy",
  price: 6500000,
  area: 1200,
  bhk: 2,
  locality: "Mansarovar",
  city: "Jaipur",
  state: "Rajasthan",
  image: "https://example.test/house.jpg",
  status: "Ready to move",
  description:
    "A spacious apartment for testing real marketplace buyer and owner workflows.",
  amenities: ["Parking", "Lift"],
  furnishing: "Semi-furnished",
  bathrooms: 2,
  balconies: 1,
  parking: 1,
  transactionType: "Resale",
  projectDetails: { reraNumber: "TEST-RERA-123" },
};
async function request(route, { method = "GET", body, cookie } = {}) {
  const response = await fetch(base + route, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return {
    status: response.status,
    data: await response.json(),
    cookie: response.headers.get("set-cookie")?.split(";")[0],
  };
}
before(async () => {
  const created = createApp({
    dataDir,
    site: "http://localhost:5173",
    port: 0,
  });
  await created.ready;
  server = await new Promise((resolve) => {
    const s = created.app.listen(0, "127.0.0.1", () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
  for (const [name, accountType] of [
    ["Owner", "owner"],
    ["Buyer", "buyer"],
    ["Stranger", "buyer"],
  ]) {
    const registered = await request("/api/auth/register", {
      method: "POST",
      body: {
        name: `Test ${name}`,
        email: `${name.toLowerCase()}@market.test`,
        password: "MarketplaceTest123!",
        accountType,
      },
    });
    assert.equal(registered.status, 200);
    assert.equal(registered.cookie, undefined);
    const result = await request("/api/auth/login", {
      method: "POST",
      body: {
        email: `${name.toLowerCase()}@market.test`,
        password: "MarketplaceTest123!",
        accountType,
      },
    });
    assert.equal(result.status, 200);
    if (name === "Owner") owner = result.cookie;
    else if (name === "Buyer") buyer = result.cookie;
    else stranger = result.cookie;
  }
});
after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("public advertiser profiles persist, validate inputs, protect private fields and count visible listings", async () => {
  assert.equal((await request("/api/account/profile")).status, 401);
  assert.equal(
    (await request("/api/account/profile", { method: "PUT", body: {} })).status,
    401,
  );
  const previous = (await request("/api/account/profile", { cookie: owner }))
    .data.user;
  const baseline = (await request("/api/properties")).data.properties.filter(
    (entry) => entry.ownerId === previous.id && !entry.sample,
  ).length;
  const saved = await request("/api/account/profile", {
    method: "PUT",
    cookie: owner,
    body: {
      name: "Test Owner",
      role: "admin",
      publicProfile: {
        companyName: "Owner Agency",
        phone: "9876543210",
        about: "Property assistance across Jaipur.",
        address: "Jaipur",
        photoUrl: "https://example.test/avatar.jpg",
        reraNumber: "TEST-RERA-42",
        reraVerified: true,
      },
    },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.user.role, "user");
  assert.equal(saved.data.user.publicProfile.companyName, "Owner Agency");
  assert.equal(saved.data.user.publicProfile.reraVerified, undefined);
  const invalid = await request("/api/account/profile", {
    method: "PUT",
    cookie: owner,
    body: { publicProfile: { photoUrl: "javascript:alert(1)" } },
  });
  assert.equal(invalid.status, 400);
  assert.equal(
    (await request("/api/account/profile", { cookie: owner })).data.user
      .publicProfile.companyName,
    "Owner Agency",
  );
  const one = await request("/api/properties", {
    method: "POST",
    cookie: owner,
    body: listing,
  });
  const two = await request("/api/properties", {
    method: "POST",
    cookie: owner,
    body: { ...listing, locality: "Hidden Locality" },
  });
  assert.equal(one.status, 201);
  assert.equal(two.status, 201);
  assert.equal(
    (
      await request(`/api/properties/${two.data.property.id}/availability`, {
        method: "PATCH",
        cookie: owner,
        body: { availability: "sold" },
      })
    ).status,
    200,
  );
  const detail = (await request(`/api/properties/${one.data.property.id}`)).data
    .property;
  assert.equal(detail.advertiser.name, "Test Owner");
  assert.equal(detail.advertiser.role, "Owner");
  assert.equal(detail.advertiser.companyName, "Owner Agency");
  assert.equal(detail.advertiser.phone, "9876543210");
  assert.equal(detail.listedBy.phone, "9876543210");
  assert.equal(detail.advertiser.propertyCount, baseline + 1);
  assert.ok(
    !detail.advertiser.localities.some((locality) =>
      locality.includes("Hidden Locality"),
    ),
  );
  assert.equal(detail.advertiser.email, undefined);
  assert.equal(detail.advertiser.passwordHash, undefined);
  assert.equal(detail.advertiser.reraVerified, undefined);
  const stored = JSON.parse(
    fs.readFileSync(path.join(dataDir, "store.json")),
  ).users.find((user) => user.id === previous.id);
  assert.equal(stored.publicProfile.companyName, "Owner Agency");
  for (const property of [one, two])
    await request(`/api/properties/${property.data.property.id}`, {
      method: "DELETE",
      cookie: owner,
    });
  await request("/api/account/profile", {
    method: "PUT",
    cookie: owner,
    body: { name: previous.name, publicProfile: previous.publicProfile },
  });
});

test("buyer and dealer listings publish their account profile and explicit contact only", async () => {
  const registeredDealer = await request("/api/auth/register", {
    method: "POST",
    body: {
      name: "Test Dealer",
      email: "dealer@market.test",
      password: "MarketplaceTest123!",
      accountType: "dealer-builder",
    },
  });
  assert.equal(registeredDealer.status, 200);
  const dealer = await request("/api/auth/login", {
    method: "POST",
    body: {
      email: "dealer@market.test",
      password: "MarketplaceTest123!",
      accountType: "dealer-builder",
    },
  });
  assert.equal(dealer.status, 200);
  for (const [cookie, name, role] of [
    [buyer, "Test Buyer", "Buyer"],
    [dealer.cookie, "Test Dealer", "Dealer / Builder"],
  ]) {
    const created = await request("/api/properties", {
      method: "POST",
      cookie,
      body: { ...listing, listingContact: { phone: "+91 90000 00001" } },
    });
    assert.equal(created.status, 201);
    const id = created.data.property.id;
    const detail = (await request(`/api/properties/${id}`)).data.property;
    const summary = (await request("/api/properties")).data.properties.find(
      (property) => property.id === id,
    );
    for (const property of [detail, summary]) {
      assert.deepEqual(property.listedBy, {
        name,
        role,
        phone: "+91 90000 00001",
        email: "",
      });
      assert.equal(property.listingContact, undefined);
      assert.equal(property.listedBy.passwordHash, undefined);
    }
    assert.equal(
      (await request(`/api/properties/${id}`, { method: "DELETE", cookie }))
        .status,
      200,
    );
  }
});

test("account browsing history is private, deduplicated, bounded and restored after restart", async () => {
  assert.equal(
    (
      await request("/api/account/activity", {
        method: "POST",
        body: { kind: "search", filters: { location: "Jaipur" } },
      })
    ).status,
    401,
  );
  const record = (body) =>
    request("/api/account/activity", { method: "POST", cookie: buyer, body });
  assert.equal((await record({ kind: "other" })).status, 400);
  assert.equal(
    (await record({ kind: "view", propertyId: "missing" })).status,
    404,
  );
  assert.equal(
    (
      await record({
        kind: "search",
        filters: { nearby: "true", latitude: "26.9" },
      })
    ).status,
    200,
  );
  assert.equal(
    (await record({ kind: "search", filters: { budget: "invalid" } })).status,
    400,
  );
  const property = (await request("/api/properties")).data.properties[0];
  for (let index = 0; index < 2; index++) {
    assert.equal(
      (await record({ kind: "view", propertyId: property.id })).status,
      200,
    );
    assert.equal(
      (
        await record({
          kind: "search",
          filters: { location: "Jaipur", purpose: "buy", latitude: "26.9" },
        })
      ).status,
      200,
    );
  }
  let account = (await request("/api/account", { cookie: buyer })).data;
  assert.equal(account.recentViews.length, 1);
  assert.equal(account.recentViews[0].property.id, property.id);
  assert.equal(account.recentSearches.length, 2);
  assert.equal(account.recentSearches[0].filters.latitude, undefined);
  assert.equal(account.recentSearches[1].filters.nearby, "true");
  assert.equal(account.recentSearches[1].filters.latitude, undefined);
  assert.equal(account.recentSearches[1].url.includes("latitude"), false);
  assert.match(account.recentSearches[0].url, /^\/properties\?/);
  assert.deepEqual(
    (await request("/api/account", { cookie: stranger })).data.recentViews,
    [],
  );
  assert.deepEqual(
    (await request("/api/account", { cookie: stranger })).data.recentSearches,
    [],
  );
  for (let index = 0; index < 22; index++)
    assert.equal(
      (await record({ kind: "search", filters: { query: `Home ${index}` } }))
        .status,
      200,
    );
  await new Promise((resolve) => server.close(resolve));
  const restarted = createApp({
    dataDir,
    site: "http://localhost:5173",
    port: 0,
  });
  await restarted.ready;
  server = await new Promise((resolve) => {
    const listener = restarted.app.listen(0, "127.0.0.1", () =>
      resolve(listener),
    );
  });
  base = `http://127.0.0.1:${server.address().port}`;
  account = (await request("/api/account", { cookie: buyer })).data;
  assert.equal(account.recentSearches.length, 20);
  assert.equal(account.recentSearches[0].filters.query, "Home 21");
  assert.equal(account.recentViews[0].property.id, property.id);
});

test("saved searches are private, reject GPS storage, count new real matches and persist", async () => {
  assert.equal((await request("/api/account/searches")).status, 401);
  assert.equal(
    (
      await request("/api/account/searches", {
        method: "POST",
        cookie: buyer,
        body: { name: "Near me", filters: { nearby: "true" } },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request("/api/account/searches", {
        method: "POST",
        cookie: buyer,
        body: {
          name: "Bad budget",
          filters: { minBudget: "700", budget: "100" },
        },
      })
    ).status,
    400,
  );
  const saved = await request("/api/account/searches", {
    method: "POST",
    cookie: buyer,
    body: {
      name: "Jaipur family homes",
      filters: {
        location: "Jaipur",
        minBudget: "6000000",
        budget: "7000000",
        furnishing: "Semi-furnished",
      },
    },
  });
  assert.equal(saved.status, 201);
  const id = saved.data.search.id;
  assert.equal(
    (
      await request(`/api/account/searches/${id}`, {
        method: "DELETE",
        cookie: stranger,
      })
    ).status,
    404,
  );
  const created = await request("/api/properties", {
    method: "POST",
    cookie: owner,
    body: listing,
  });
  assert.equal(created.status, 201);
  const searches = (await request("/api/account/searches", { cookie: buyer }))
    .data.searches;
  assert.equal(searches.length, 1);
  assert.equal(searches[0].matchCount, 1);
  assert.equal(searches[0].newCount, 1);
  assert.equal(searches[0].matches[0].listingContact, undefined);
  assert.equal(
    (
      await request("/api/account/searches", {
        method: "POST",
        cookie: buyer,
        body: { name: "Duplicate", filters: saved.data.search.filters },
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await request(`/api/account/searches/${id}`, {
        method: "PATCH",
        cookie: buyer,
      })
    ).status,
    200,
  );
  assert.equal(
    (await request("/api/account/searches", { cookie: buyer })).data.searches[0]
      .newCount,
    0,
  );
  const stored = JSON.parse(
    fs.readFileSync(path.join(dataDir, "store.json"), "utf8"),
  );
  assert.ok(stored.users.some((u) => u.searches?.some((s) => s.id === id)));
  assert.equal(
    (
      await request(`/api/account/searches/${id}`, {
        method: "DELETE",
        cookie: buyer,
      })
    ).status,
    200,
  );
});

test("site visits require real properties, valid dates and participant permissions", async () => {
  const created = await request("/api/properties", {
    method: "POST",
    cookie: owner,
    body: { ...listing, title: "Site visit apartment" },
  });
  const propertyId = created.data.property.id;
  const visitDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
  }).format(new Date(Date.now() + 86400000));
  const body = {
    propertyId,
    kind: "visit",
    name: "Test Buyer",
    email: "buyer@market.test",
    phone: "9876543210",
    message: "Please confirm a visit to this property.",
    visitDate,
    visitSlot: "Morning (9am–12pm)",
  };
  assert.equal(
    (await request("/api/enquiries", { method: "POST", body })).status,
    401,
  );
  assert.equal(
    (await request("/api/enquiries", { method: "POST", body, cookie: owner }))
      .status,
    400,
  );
  for (const patch of [
    { visitDate: "2000-01-01" },
    { visitDate: "2099-01-01" },
    { visitDate: "2026-02-30" },
    { visitSlot: "midnight" },
  ])
    assert.equal(
      (
        await request("/api/enquiries", {
          method: "POST",
          cookie: buyer,
          body: { ...body, ...patch },
        })
      ).status,
      400,
    );
  assert.equal(
    (await request("/api/enquiries", { method: "POST", cookie: buyer, body }))
      .status,
    201,
  );
  assert.equal(
    (await request("/api/enquiries", { method: "POST", cookie: buyer, body }))
      .status,
    409,
  );
  const entry = (
    await request("/api/account", { cookie: buyer })
  ).data.sent.find((e) => e.propertyId === propertyId);
  assert.equal(entry.status, "requested");
  assert.equal(entry.adminNote, undefined);
  const route = `/api/enquiries/${entry.id}`;
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: stranger,
        body: { status: "confirmed" },
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: buyer,
        body: { status: "confirmed" },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: owner,
        body: { status: "confirmed" },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: buyer,
        body: { status: "cancelled" },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: owner,
        body: { status: "confirmed" },
      })
    ).status,
    400,
  );
  assert.equal(
    (await request("/api/enquiries", { method: "POST", cookie: buyer, body }))
      .status,
    201,
  );
  const second = (
    await request("/api/account", { cookie: owner })
  ).data.received.find(
    (e) => e.propertyId === propertyId && e.status === "requested",
  );
  assert.equal(
    (
      await request(`/api/enquiries/${second.id}`, {
        method: "PATCH",
        cookie: owner,
        body: { status: "confirmed" },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await request(`/api/enquiries/${second.id}`, {
        method: "PATCH",
        cookie: owner,
        body: { status: "completed" },
      })
    ).status,
    200,
  );
});

test("availability updates hide sold, rented and paused listings without bypassing moderation", async () => {
  const created = await request("/api/properties", {
    method: "POST",
    cookie: owner,
    body: { ...listing, title: "Availability home" },
  });
  const id = created.data.property.id;
  const route = `/api/properties/${id}/availability`;
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: stranger,
        body: { availability: "sold" },
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await request(route, {
        method: "PATCH",
        cookie: owner,
        body: { availability: "rented" },
      })
    ).status,
    400,
  );
  for (const availability of ["sold", "paused"]) {
    assert.equal(
      (
        await request(route, {
          method: "PATCH",
          cookie: owner,
          body: { availability },
        })
      ).status,
      200,
    );
    assert.equal((await request(`/api/properties/${id}`)).status, 404);
    assert.ok(
      !(await request("/api/properties")).data.properties.some(
        (p) => p.id === id,
      ),
    );
    assert.ok(
      (await request("/api/account", { cookie: owner })).data.properties.some(
        (p) => p.id === id,
      ),
    );
    await request(route, {
      method: "PATCH",
      cookie: owner,
      body: { availability: "available" },
    });
    assert.equal((await request(`/api/properties/${id}`)).status, 200);
  }
  const stored = JSON.parse(
    fs.readFileSync(path.join(dataDir, "store.json"), "utf8"),
  );
  const target = stored.properties.find((p) => p.id === id);
  target.publicationStatus = "draft";
  fs.writeFileSync(path.join(dataDir, "store.json"), JSON.stringify(stored));
  const restarted = createApp({
    dataDir,
    site: "http://localhost:5173",
    port: 0,
  });
  await restarted.ready;
  const isolated = await new Promise((resolve) => {
    const s = restarted.app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const response = await fetch(
      `http://127.0.0.1:${isolated.address().port}${route}`,
      {
        method: "PATCH",
        headers: { Cookie: owner, "Content-Type": "application/json" },
        body: JSON.stringify({ availability: "available" }),
      },
    );
    assert.equal(response.status, 200);
    assert.equal(
      (
        await fetch(
          `http://127.0.0.1:${isolated.address().port}/api/properties/${id}`,
        )
      ).status,
      404,
    );
  } finally {
    await new Promise((resolve) => isolated.close(resolve));
  }
});

test("advanced search fields validate, filter through the API and preserve omitted values on edits", async () => {
  for (const patch of [
    { furnishing: "unknown" },
    { bathrooms: -1 },
    { bathrooms: 2.5 },
    { parking: true },
    { balconies: 99 },
  ])
    assert.equal(
      (
        await request("/api/properties", {
          method: "POST",
          cookie: owner,
          body: { ...listing, ...patch },
        })
      ).status,
      400,
    );
  const created = await request("/api/properties", {
    method: "POST",
    cookie: owner,
    body: { ...listing, title: "Unique filtering home" },
  });
  const id = created.data.property.id;
  const found = await request(
    "/api/properties?query=Unique&minArea=1100&maxArea=1300&minBudget=6000000&budget=7000000&bathrooms=2&furnishing=Semi-furnished&amenities=Parking,Lift&rera=true&transactionType=Resale&postedWithin=7",
  );
  assert.deepEqual(
    found.data.properties.map((p) => p.id),
    [id],
  );
  assert.equal(
    (await request("/api/properties?query=Unique&bathrooms=3")).data.total,
    0,
  );
  const {
    furnishing,
    bathrooms,
    balconies,
    parking,
    transactionType,
    ...oldForm
  } = listing;
  const edited = await request(`/api/properties/${id}`, {
    method: "PUT",
    cookie: owner,
    body: oldForm,
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.property.furnishing, furnishing);
  assert.equal(edited.data.property.bathrooms, bathrooms);
});

test("locality reviews require authentication, update rather than duplicate and protect identity", async () => {
  const body = {
    city: "Jaipur",
    locality: "Mansarovar",
    rating: "4",
    text: "Good connectivity and convenient access to daily essentials.",
  };
  assert.equal(
    (await request("/api/locality-reviews", { method: "POST", body })).status,
    401,
  );
  assert.equal(
    (
      await request("/api/locality-reviews", {
        method: "POST",
        cookie: buyer,
        body: { ...body, rating: 6 },
      })
    ).status,
    400,
  );
  const created = await request("/api/locality-reviews", {
    method: "POST",
    cookie: buyer,
    body,
  });
  assert.equal(created.status, 201);
  const updated = await request("/api/locality-reviews", {
    method: "POST",
    cookie: buyer,
    body: { ...body, rating: 5 },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.review.id, created.data.review.id);
  const data = (
    await request("/api/locality-reviews?city=Jaipur&locality=Mansarovar")
  ).data;
  assert.equal(data.reviews.length, 1);
  assert.equal(data.reviews[0].rating, 5);
  assert.equal(data.reviews[0].userId, undefined);
  assert.equal(data.reviews[0].email, undefined);
  assert.equal(
    (
      await request(`/api/locality-reviews/${created.data.review.id}`, {
        method: "DELETE",
        cookie: stranger,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await request(`/api/locality-reviews/${created.data.review.id}`, {
        method: "DELETE",
        cookie: buyer,
      })
    ).status,
    200,
  );
});
