const { before, after, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const createApp = require("../app");
const {
  recordMarketSnapshot,
  marketInsights,
} = require("../services/marketData");
const { filterProperties } = require("../utils/search");
const listing = {
  title: "Market research home",
  purpose: "buy",
  type: "Apartment",
  price: 6000000,
  area: 1200,
  bhk: 3,
  city: "Jaipur",
  locality: "Mansarovar",
  state: "Rajasthan",
  status: "Ready to move",
  image: "https://example.test/home.jpg",
  description:
    "An apartment with actual published details for market insight and brochure testing.",
  amenities: [],
  postedBy: "Builder",
  projectDetails: { developer: "Test Builder" },
};

test("price histories and gainer rankings use real comparable daily observations only", () => {
  const now = new Date("2026-11-28T12:00:00Z"),
    then = new Date("2025-11-28T12:00:00Z");
  const db = {
    users: [],
    properties: [0, 1, 2].map((id) => ({
      ...listing,
      id: String(id),
      price: 4800000,
      publicationStatus: "published",
    })),
  };
  recordMarketSnapshot(db, then);
  db.properties.forEach((p) => (p.price = 6000000));
  recordMarketSnapshot(db, now);
  const result = marketInsights(db, listing, now);
  assert.equal(result.gainers.length, 1);
  assert.equal(result.gainers[0].yoy, 25);
  assert.equal(result.rates[0].rate, 5000);
  assert.equal(result.rates[0].history.length, 2);
  assert.equal(result.gainers[0].baselineDay, "2025-11-28");
  recordMarketSnapshot(db, now);
  assert.equal(db.marketHistory.length, 2);
  const insufficient = { users: [], properties: [{ ...listing, id: "one" }] };
  recordMarketSnapshot(insufficient, now);
  assert.equal(marketInsights(insufficient, listing, now).gainers.length, 0);
  assert.equal(marketInsights(insufficient, listing, now).rates[0].yoy, null);
});
test("sample, hidden, unavailable and blocked-owner inventory never inflates rates or advertiser counts", () => {
  const db = {
    users: [{ id: "blocked", status: "blocked" }],
    properties: [
      { ...listing, id: "active", ownerId: "good" },
      { ...listing, id: "sample", sample: true },
      { ...listing, id: "sold", availability: "sold" },
      { ...listing, id: "draft", publicationStatus: "draft" },
      { ...listing, id: "blocked", ownerId: "blocked" },
    ],
  };
  const data = marketInsights(db, listing);
  assert.equal(data.inventoryCount, 1);
  assert.equal(data.builders[0].cityListings, 1);
  assert.equal(data.rates[0].listings, 1);
  assert.deepEqual(
    filterProperties(db.properties, {
      developer: "test builder",
      advertiser: "good",
    }).map((p) => p.id),
    ["active"],
  );
});

const dataDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "dealbhaiya-market-research-"),
);
let server, origin, owner, buyer, property;
async function request(route, { method = "GET", body, cookie } = {}) {
  const res = await fetch(origin + route, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return {
    res,
    data: await res.json(),
    cookie: res.headers.get("set-cookie")?.split(";")[0],
  };
}
before(async () => {
  const created = createApp({
    dataDir,
    port: 0,
    site: "http://localhost:5173",
  });
  await created.ready;
  server = await new Promise((resolve) => {
    const s = created.app.listen(0, "127.0.0.1", () => resolve(s));
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  for (const [name, type] of [
    ["owner", "owner"],
    ["buyer", "buyer"],
  ]) {
    const registered = await request("/api/auth/register", {
      method: "POST",
      body: {
        name: `Market ${name}`,
        email: `${name}@market-research.test`,
        password: "MarketResearch123!",
        accountType: type,
      },
    });
    assert.equal(registered.res.status, 200);
    const result = await request("/api/auth/login", {
      method: "POST",
      body: {
        email: `${name}@market-research.test`,
        password: "MarketResearch123!",
        accountType: type,
      },
    });
    assert.equal(result.res.status, 200);
    if (name === "owner") owner = result.cookie;
    else buyer = result.cookie;
  }
  const result = await request("/api/properties", {
    method: "POST",
    cookie: owner,
    body: listing,
  });
  assert.equal(result.res.status, 201);
  property = result.data.property;
});
after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});
test("market API refreshes rates, builders, dealers and recommendations from current listings", async () => {
  const first = await request(`/api/properties/${property.id}/market`);
  assert.equal(first.res.status, 200);
  assert.equal(first.res.headers.get("cache-control"), "no-store");
  assert.equal(first.data.rates[0].rate, 5000);
  assert.equal(first.data.builders[0].name, "Test Builder");
  assert.equal(first.data.dealers[0].name, "Market owner");
  assert.equal(first.data.gainers.length, 0);
  assert.equal(first.data.brochureAvailable, false);
  assert.equal(first.data.dealers[0].email, undefined);
  await request(`/api/properties/${property.id}`, {
    method: "PUT",
    cookie: owner,
    body: { ...listing, price: 7200000 },
  });
  assert.equal(
    (await request(`/api/properties/${property.id}/market`)).data.rates[0].rate,
    6000,
  );
});
test("demand records actual searches, deduplicates repetitions and excludes personal text from persistence", async () => {
  const body = {
    filters: { location: "Jaipur", type: "Apartment", purpose: "buy" },
  };
  const first = await request("/api/market/searches", { method: "POST", body });
  assert.equal(first.res.status, 201);
  const second = await request("/api/market/searches", {
    method: "POST",
    body,
  });
  assert.equal(second.data.recorded, false);
  const data = (await request(`/api/properties/${property.id}/market`)).data;
  assert.equal(data.demand[0].type, "Apartment");
  assert.equal(data.demand[0].localities[0].share, 100);
  assert.equal(data.demand[0].total, 1);
  const stored = JSON.parse(
    fs.readFileSync(path.join(dataDir, "store.json"), "utf8"),
  );
  assert.equal(stored.marketSearches[0].query, undefined);
  assert.equal(stored.marketSearches[0].ip, undefined);
  assert.equal(
    (
      await request("/api/market/searches", {
        method: "POST",
        body: { filters: { nearby: "true" } },
      })
    ).res.status,
    400,
  );
});
test("uploaded PDF brochures validate, persist, preview and download for active listings", async () => {
  // Minimal PDF fixture for transport/header tests, not an official project brochure.
  const pdf = Buffer.from(
    "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n",
  );
  const upload = (bytes, cookie) =>
    fetch(origin + "/api/brochures", {
      method: "POST",
      headers: {
        "Content-Type": "application/pdf",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: bytes,
    });
  assert.equal((await upload(pdf)).status, 401);
  assert.equal(
    (await upload(Buffer.from("<html>bad</html>"), owner)).status,
    400,
  );
  const res = await upload(pdf, owner);
  assert.equal(res.status, 201);
  const { url } = await res.json();
  assert.match(url, /^\/uploads\/[a-f0-9-]{36}\.pdf$/);
  assert.equal(
    (
      await request(`/api/properties/${property.id}`, {
        method: "PUT",
        cookie: buyer,
        body: { ...listing, brochureUrl: url },
      })
    ).res.status,
    404,
  );
  assert.equal(
    (
      await request(`/api/properties/${property.id}`, {
        method: "PUT",
        cookie: owner,
        body: { ...listing, brochureUrl: "https://example.test/brochure.pdf" },
      })
    ).res.status,
    400,
  );
  assert.equal(
    (
      await request(`/api/properties/${property.id}`, {
        method: "PUT",
        cookie: owner,
        body: { ...listing, brochureUrl: url },
      })
    ).res.status,
    200,
  );
  const brochure = await fetch(
    origin + `/api/properties/${property.id}/brochure`,
  );
  assert.equal(brochure.status, 200);
  assert.match(brochure.headers.get("content-type"), /application\/pdf/);
  assert.match(brochure.headers.get("content-disposition"), /^inline/);
  assert.ok(Buffer.from(await brochure.arrayBuffer()).equals(pdf));
  const download = await fetch(
    origin + `/api/properties/${property.id}/brochure?download=1`,
  );
  assert.equal(download.status, 200);
  assert.match(download.headers.get("content-disposition"), /^attachment/);
  await download.arrayBuffer();
  assert.equal(
    (await request(`/api/properties/${property.id}/market`)).data
      .brochureAvailable,
    true,
  );
  await request(`/api/properties/${property.id}`, {
    method: "PUT",
    cookie: owner,
    body: listing,
  });
  assert.equal(
    (await request(`/api/properties/${property.id}`)).data.property.brochureUrl,
    url,
  );
  await request(`/api/properties/${property.id}`, {
    method: "PUT",
    cookie: owner,
    body: { ...listing, brochureUrl: "" },
  });
  assert.equal(
    (await fetch(origin + `/api/properties/${property.id}/brochure?download=1`))
      .status,
    404,
  );
});
