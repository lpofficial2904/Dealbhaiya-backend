const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "dealbhaiya-test-"));
process.env.DATA_DIR = temp;
process.env.MONGODB_URI = "";
process.env.JWT_SECRET = "isolated-test-secret-only-not-for-production";
const app = require("../server");
let server, base, ownerCookie, buyerCookie, propertyId;
async function request(
  route,
  { method = "GET", body, cookie, headers = {} } = {},
) {
  const res = await fetch(base + route, {
    method,
    redirect: "manual",
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = res.headers.get("content-type")?.includes("application/json")
    ? await res.json()
    : await res.text();
  return { res, data, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}
before(async () => {
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  for (const file of fs.readdirSync(temp)) {
    const item = path.join(temp, file);
    if (fs.statSync(item).isDirectory()) {
      for (const child of fs.readdirSync(item))
        fs.unlinkSync(path.join(item, child));
      fs.rmdirSync(item);
    } else fs.unlinkSync(item);
  }
  fs.rmdirSync(temp);
});
test("public search filters and sample disclosure", async () => {
  const { res, data } = await request(
    "/api/properties?purpose=rent&type=Apartment&budget=30000",
  );
  assert.equal(res.status, 200);
  assert.equal(data.properties.length, 1);
  assert.equal(data.properties[0].sample, true);
  assert.equal(data.properties[0].purpose, "rent");
  assert.equal((await request("/api/properties/missing")).res.status, 404);
});
test("registration, cookie sessions, duplicate account and password verification", async () => {
  const unknown = await request("/api/auth/login", {
    method: "POST",
    body: {
      email: "not-registered@example.test",
      accountType: "owner",
      password: "TestPassword123!",
    },
  });
  assert.equal(unknown.res.status, 401);
  assert.equal(unknown.cookie, undefined);
  const owner = await request("/api/auth/register", {
    method: "POST",
    body: {
      name: "Test Owner",
      email: "owner@example.test",
      accountType: "owner",
      password: "TestPassword123!",
    },
  });
  assert.equal(owner.res.status, 200);
  assert.equal(owner.cookie, undefined);
  assert.equal((await request("/api/auth/me")).data.user, null);
  assert.equal(
    (await request("/api/properties", { method: "POST", body: listing })).res
      .status,
    401,
  );
  const ownerLogin = await request("/api/auth/login", {
    method: "POST",
    body: {
      email: "owner@example.test",
      accountType: "owner",
      password: "TestPassword123!",
    },
  });
  assert.equal(ownerLogin.res.status, 200);
  assert.ok(ownerLogin.res.headers.get("set-cookie").includes("HttpOnly"));
  assert.equal(owner.data.user.passwordHash, undefined);
  ownerCookie = ownerLogin.cookie;
  assert.equal(
    (await request("/api/auth/me", { cookie: ownerCookie })).data.user.name,
    "Test Owner",
  );
  assert.equal(
    (
      await request("/api/auth/register", {
        method: "POST",
        body: {
          name: "Duplicate",
          email: "owner@example.test",
          accountType: "owner",
          password: "TestPassword123!",
        },
      })
    ).res.status,
    409,
  );
  assert.equal(
    (
      await request("/api/auth/login", {
        method: "POST",
        body: {
          email: "owner@example.test",
          accountType: "owner",
          password: "incorrect",
        },
      })
    ).res.status,
    401,
  );
  assert.equal(
    (
      await request("/api/auth/login", {
        method: "POST",
        body: {
          email: "owner@example.test",
          accountType: "owner",
          password: "TestPassword123!",
        },
      })
    ).res.status,
    200,
  );
  const buyer = await request("/api/auth/register", {
    method: "POST",
    body: {
      name: "Test Buyer",
      email: "buyer@example.test",
      accountType: "buyer",
      password: "TestPassword123!",
    },
  });
  assert.equal(buyer.cookie, undefined);
  buyerCookie = (
    await request("/api/auth/login", {
      method: "POST",
      body: {
        email: "buyer@example.test",
        accountType: "buyer",
        password: "TestPassword123!",
      },
    })
  ).cookie;
});

test("website sign-in validates and persists the selected account type", async () => {
  const account = {
    name: "Test Dealer",
    email: "dealer@example.test",
    password: "TestPassword123!",
  };
  assert.equal(
    (
      await request("/api/auth/register", {
        method: "POST",
        body: { ...account, accountType: "admin" },
      })
    ).res.status,
    400,
  );
  const registered = await request("/api/auth/register", {
    method: "POST",
    body: { ...account, accountType: "dealer-builder" },
  });
  assert.equal(registered.res.status, 200);
  assert.equal(registered.data.user.accountType, "dealer-builder");
  const wrongLogin = await request("/api/auth/login", {
    method: "POST",
    body: { ...account, accountType: "buyer" },
  });
  assert.equal(wrongLogin.res.status, 403);
  assert.equal(wrongLogin.cookie, undefined);
  const login = await request("/api/auth/login", {
    method: "POST",
    body: { ...account, accountType: "dealer-builder" },
  });
  assert.equal(login.res.status, 200);
  assert.equal(
    (await request("/api/auth/me", { cookie: login.cookie })).data.user
      .accountType,
    "dealer-builder",
  );
});
const listing = {
  title: "Test family apartment",
  type: "Apartment",
  purpose: "buy",
  price: 6500000,
  area: 1200,
  bhk: 2,
  locality: "Mansarovar",
  city: "Jaipur",
  state: "Rajasthan",
  image: "https://images.unsplash.com/photo-1600607687920-4e2a09cf159d",
  status: "Ready to move",
  description:
    "A spacious test family apartment with two bedrooms and a sunny balcony.",
  amenities: ["Parking", "Lift"],
};
test("property map coordinates are validated, persisted and optional", async () => {
  for (const fields of [
    { latitude: 91, longitude: 75 },
    { latitude: 26, longitude: 181 },
    { latitude: 26 },
    { latitude: null, longitude: 75 },
  ]) {
    assert.equal(
      (
        await request("/api/properties", {
          method: "POST",
          body: { ...listing, ...fields },
          cookie: ownerCookie,
        })
      ).res.status,
      400,
    );
  }
  const created = await request("/api/properties", {
    method: "POST",
    body: { ...listing, latitude: 26.854, longitude: 75.723 },
    cookie: ownerCookie,
  });
  assert.equal(created.res.status, 201);
  const id = created.data.property.id;
  assert.deepEqual(
    (await request("/api/properties/" + id)).data.property.coordinates,
    { latitude: 26.854, longitude: 75.723 },
  );
  const updated = await request("/api/properties/" + id, {
    method: "PUT",
    body: { ...listing, latitude: "", longitude: "" },
    cookie: ownerCookie,
  });
  assert.equal(updated.res.status, 200);
  assert.equal(updated.data.property.coordinates, null);
  await request("/api/properties/" + id, {
    method: "DELETE",
    cookie: ownerCookie,
  });
});

test("copied source text is rejected in address fields without blocking genuine nationwide listings", async () => {
  for (const fields of [
    { locality: "In Charni Road, Mumbai South | Source: Maharashtra Govt." },
    { city: "Jaipur | Source: Municipal Corporation" },
    { state: "Rajasthan https://example.test/source" },
  ]) {
    const result = await request("/api/properties", {
      method: "POST",
      body: { ...listing, ...fields },
      cookie: ownerCookie,
    });
    assert.equal(result.res.status, 400);
    assert.match(result.data.error, /actual locality, city and state/);
  }
  const created = await request("/api/properties", {
    method: "POST",
    body: {
      ...listing,
      city: "Mumbai",
      state: "Maharashtra",
      locality: "Charni Road",
      coordinates: { latitude: 18.952, longitude: 72.818 },
    },
    cookie: ownerCookie,
  });
  assert.equal(created.res.status, 201);
  await request("/api/properties/" + created.data.property.id, {
    method: "DELETE",
    cookie: ownerCookie,
  });
});
test("facilities and location advantages persist through create, edit and detail HTML", async () => {
  const fields = {
    topFacilities: ["Swimming Pool", "Gymnasium", "EV Charging"],
    locationAdvantages: [
      { category: "Hospital", name: "Test Hospital", distanceKm: 2.9 },
      { category: "Metro Station", name: "Test Metro", distanceKm: 0 },
    ],
  };
  const created = await request("/api/properties", {
    method: "POST",
    body: { ...listing, ...fields },
    cookie: ownerCookie,
  });
  assert.equal(created.res.status, 201);
  const id = created.data.property.id;
  const read = (await request("/api/properties/" + id)).data.property;
  assert.deepEqual(read.topFacilities, fields.topFacilities);
  assert.deepEqual(read.locationAdvantages, fields.locationAdvantages);
  assert.deepEqual(read.locationAdvantages, fields.locationAdvantages);
  const updated = await request("/api/properties/" + id, {
    method: "PUT",
    body: { ...listing, topFacilities: [], locationAdvantages: [] },
    cookie: ownerCookie,
  });
  assert.equal(updated.res.status, 200);
  assert.deepEqual(updated.data.property.topFacilities, []);
  assert.deepEqual(updated.data.property.locationAdvantages, []);
  await request("/api/properties/" + id, {
    method: "DELETE",
    cookie: ownerCookie,
  });
});
test("invalid facility lists and landmark distances are rejected", async () => {
  const bad = [
    { topFacilities: "Gym" },
    { topFacilities: [""] },
    { topFacilities: Array(41).fill("Pool") },
    { locationAdvantages: "Hospital" },
    {
      locationAdvantages: [
        { category: "Hospital", name: "Test Hospital", distanceKm: -1 },
      ],
    },
    {
      locationAdvantages: [
        { category: "Hospital", name: "Test Hospital", distanceKm: "" },
      ],
    },
    {
      locationAdvantages: [
        { category: "Invalid", name: "Test Hospital", distanceKm: 1 },
      ],
    },
  ];
  for (const fields of bad)
    assert.equal(
      (
        await request("/api/properties", {
          method: "POST",
          body: { ...listing, ...fields },
          cookie: ownerCookie,
        })
      ).res.status,
      400,
    );
});
test("API search supports multiple types and property-name queries", async () => {
  const found = await request(
    "/api/properties?types=Apartment,Villa&query=Royal&budget=7500000&bhk=2",
  );
  assert.equal(found.res.status, 200);
  assert.equal(found.data.properties.length, 1);
  assert.equal(found.data.properties[0].id, "royal-greens-mansarovar");
  const plots = await request(
    "/api/properties?types=Plot&status=Ready%20to%20build",
  );
  assert.ok(plots.data.properties.length > 0);
  assert.ok(
    plots.data.properties.every(
      (p) => p.type === "Plot" && p.status === "Ready to build",
    ),
  );
});
test("photo uploads enforce authentication and file type, and persist a usable photo", async () => {
  const photo = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jI0kAAAAASUVORK5CYII=",
    "base64",
  );
  const upload = (body, cookie) =>
    fetch(base + "/api/uploads", {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body,
    });
  assert.equal((await upload(photo)).status, 401);
  assert.equal(
    (await upload(Buffer.from('<svg onload="alert(1)"></svg>'), ownerCookie))
      .status,
    400,
  );
  const uploaded = await upload(photo, ownerCookie);
  assert.equal(uploaded.status, 201);
  const { url } = await uploaded.json();
  assert.match(url, /^\/uploads\/.+\.png$/);
  assert.equal((await fetch(base + url)).status, 200);
  const created = await request("/api/properties", {
    method: "POST",
    body: { ...listing, image: url },
    cookie: ownerCookie,
  });
  assert.equal(created.res.status, 201);
  await request(`/api/properties/${created.data.property.id}`, {
    method: "DELETE",
    cookie: ownerCookie,
  });
});
test("native bigha area and extended galleries do not imply square-foot measurements", () => {
  const validate = require("../services/validateListing");
  const context = {
    db: { site: { catalogs: { propertyTypes: ["Apartment"] } } },
    uploadsDir: temp,
  };
  const body = {
    ...listing,
    area: 9,
    areaUnit: "bigha",
    galleryImages: Array.from(
      { length: 20 },
      (_, index) => `https://example.test/resort-${index}.jpg`,
    ),
  };
  const result = validate(body, context);
  assert.equal(result.area, 9);
  assert.equal(result.areaUnit, "bigha");
  assert.equal(result.galleryImages.length, 20);
  assert.throws(
    () => validate({ ...body, areaUnit: "unknown" }, context),
    /area unit/,
  );
  assert.throws(
    () =>
      validate(
        { ...body, videoUrl: "https://example.test/untrusted.mp4" },
        context,
      ),
    /uploaded MP4/,
  );
  const filter = require("../utils/search").filterProperties;
  assert.equal(filter([result], { minArea: "1" }).length, 0);
  assert.equal(filter([result], {}).length, 1);
});

test("property video uploads require login and reject invalid files", async () => {
  const bytes = Buffer.alloc(24);
  bytes.write("ftyp", 4);
  assert.equal(
    (
      await fetch(base + "/api/videos", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: bytes,
      })
    ).status,
    401,
  );
  const response = await fetch(base + "/api/videos", {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      Cookie: ownerCookie,
    },
    body: bytes,
  });
  assert.equal(response.status, 201);
  const { url } = await response.json();
  assert.match(url, /^\/uploads\/[a-f0-9-]+\.mp4$/);
  assert.deepEqual(
    Buffer.from(await (await fetch(base + url)).arrayBuffer()),
    bytes,
  );
  assert.equal(
    (
      await fetch(base + "/api/videos", {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          Cookie: ownerCookie,
        },
        body: "invalid video",
      })
    ).status,
    400,
  );
});

test("property gallery validates URLs, persists photos, and supports preserving or clearing them", async () => {
  const galleryImage = "https://example.test/property-side.jpg";
  const invalidGalleries = [
    galleryImage,
    [42],
    ["http://example.test/photo.jpg"],
    ["/uploads/00000000-0000-0000-0000-000000000000.png"],
    Array(33).fill(galleryImage),
  ];
  for (const galleryImages of invalidGalleries) {
    const invalid = await request("/api/properties", {
      method: "POST",
      body: { ...listing, galleryImages },
      cookie: ownerCookie,
    });
    assert.equal(invalid.res.status, 400);
  }
  const created = await request("/api/properties", {
    method: "POST",
    body: {
      ...listing,
      galleryImages: [listing.image, ` ${galleryImage} `, galleryImage],
    },
    cookie: ownerCookie,
  });
  assert.equal(created.res.status, 201);
  const route = `/api/properties/${created.data.property.id}`;
  assert.deepEqual((await request(route)).data.property.galleryImages, [
    galleryImage,
  ]);

  const edited = await request(route, {
    method: "PUT",
    body: listing,
    cookie: ownerCookie,
  });
  assert.equal(edited.res.status, 200);
  assert.deepEqual(edited.data.property.galleryImages, [galleryImage]);
  const cleared = await request(route, {
    method: "PUT",
    body: { ...listing, galleryImages: [] },
    cookie: ownerCookie,
  });
  assert.equal(cleared.res.status, 200);
  assert.deepEqual(cleared.data.property.galleryImages, []);
  await request(route, { method: "DELETE", cookie: ownerCookie });
});
test("create, validate and update an owner listing with ownership enforcement", async () => {
  assert.equal(
    (await request("/api/properties", { method: "POST", body: listing })).res
      .status,
    401,
  );
  assert.equal(
    (
      await request("/api/properties", {
        method: "POST",
        body: { ...listing, price: -1 },
        cookie: ownerCookie,
      })
    ).res.status,
    400,
  );
  assert.equal(
    (
      await request("/api/properties", {
        method: "POST",
        body: { ...listing, image: "javascript:alert(1)" },
        cookie: ownerCookie,
      })
    ).res.status,
    400,
  );
  const created = await request("/api/properties", {
    method: "POST",
    body: listing,
    cookie: ownerCookie,
  });
  assert.equal(created.res.status, 201);
  propertyId = created.data.property.id;
  assert.equal(created.data.property.sample, false);
  assert.equal(
    (
      await request(`/api/properties/${propertyId}`, {
        method: "PUT",
        body: listing,
        cookie: buyerCookie,
      })
    ).res.status,
    404,
  );
  const updated = await request(`/api/properties/${propertyId}`, {
    method: "PUT",
    body: { ...listing, price: 6600000 },
    cookie: ownerCookie,
  });
  assert.equal(updated.res.status, 200);
  assert.equal(updated.data.property.price, 6600000);
  const persisted = JSON.parse(
    fs.readFileSync(path.join(temp, "store.json"), "utf8"),
  );
  assert.equal(
    persisted.properties.find((p) => p.id === propertyId).price,
    6600000,
  );
  assert.ok(persisted.users[0].passwordHash.startsWith("$2"));
});
test("owners can save, preserve and clear detailed about text and specification sections", async () => {
  const moreDetails = {
    about:
      "A detailed account of the property and its layout.\n\nAdditional accommodation information.",
    overview: [
      { label: "Tents", value: "25" },
      { label: "Land area", value: "9 bigha" },
    ],
    specifications: [
      { title: "Interiors", details: "Seating and furnished accommodation." },
    ],
  };
  const route = `/api/properties/${propertyId}`;
  const saved = await request(route, {
    method: "PUT",
    cookie: ownerCookie,
    body: { ...listing, moreDetails },
  });
  assert.equal(saved.res.status, 200);
  assert.deepEqual(
    (await request(route)).data.property.moreDetails,
    moreDetails,
  );
  assert.equal(
    (
      await request(route, {
        method: "PUT",
        cookie: ownerCookie,
        body: {
          ...listing,
          title: "Updated title preserving detailed content",
        },
      })
    ).res.status,
    200,
  );
  assert.deepEqual(
    (await request(route)).data.property.moreDetails,
    moreDetails,
  );
  assert.equal(
    (
      await request(route, {
        method: "PUT",
        cookie: ownerCookie,
        body: {
          ...listing,
          moreDetails: { specifications: [{ title: "Empty", details: "" }] },
        },
      })
    ).res.status,
    400,
  );
  assert.deepEqual(
    (await request(route)).data.property.moreDetails,
    moreDetails,
  );
  assert.equal(
    (
      await request(route, {
        method: "PUT",
        cookie: ownerCookie,
        body: { ...listing, moreDetails: {} },
      })
    ).res.status,
    200,
  );
  assert.deepEqual((await request(route)).data.property.moreDetails, {
    about: "",
    overview: [],
    specifications: [],
  });
});

test("listing contacts are explicit, validated, and separate from the account email", async () => {
  const route = `/api/properties/${propertyId}`;
  const body = { ...listing, price: 6600000 };
  const before = await request(route);
  assert.deepEqual(before.data.property.listedBy, {
    name: "Test Owner",
    role: "Owner",
    phone: "",
    email: "",
  });
  const edit = (listingContact) =>
    request(route, {
      method: "PUT",
      cookie: ownerCookie,
      body: { ...body, listingContact },
    });
  assert.equal((await edit({ phone: "123" })).res.status, 400);
  assert.equal((await edit({ whatsapp: "not-a-number" })).res.status, 400);
  assert.equal((await edit({ whatsapp: 919000000001 })).res.status, 400);
  assert.equal((await edit({ email: "not-an-email" })).res.status, 400);
  assert.equal(
    (
      await edit({
        name: "Unverified identity",
        phone: "+91 90000 00001",
        email: "property@example.test",
      })
    ).res.status,
    200,
  );
  assert.equal((await edit(undefined)).res.status, 200);
  assert.deepEqual((await request(route)).data.property.listedBy, {
    name: "Test Owner",
    role: "Owner",
    phone: "+91 90000 00001",
    email: "property@example.test",
  });
  const inventory = (await request("/api/properties")).data.properties;
  assert.equal(
    inventory.find((property) => property.id === propertyId).listingContact,
    undefined,
  );
  assert.deepEqual(
    inventory.find((property) => property.id === propertyId).listedBy,
    {
      name: "Test Owner",
      role: "Owner",
      phone: "+91 90000 00001",
      email: "property@example.test",
    },
  );
  assert.equal((await edit({})).res.status, 200);
  assert.deepEqual(
    (await request(route)).data.property.listedBy,
    before.data.property.listedBy,
  );
});
test("floor plans normalize optional fields, persist, and are preserved by older edits", async () => {
  const image = "https://example.test/floor-plan.png";
  const invalidPlans = [
    { name: "3 BHK" },
    [{ name: " " }],
    [{ name: "3 BHK", image: "http://example.test/floor-plan.png" }],
    [{ name: "3 BHK", area: -1 }],
    [{ name: "3 BHK", price: true }],
    [{ name: "3 BHK", price: 7900000, maxPrice: 7800000 }],
    Array(7).fill({ name: "3 BHK" }),
  ];
  const route = `/api/properties/${propertyId}`;
  const updated = await request(route, {
    method: "PUT",
    body: {
      ...listing,
      projectDetails: {
        developer: " Test developer ",
        possession: "2028-06",
        reraNumber: "TEST/2028/1",
        units: "20",
      },
      floorPlans: [
        {
          name: " 3 BHK ",
          image,
          area: "1430",
          price: 7900000,
          maxPrice: "8300000",
          dimensions: " 30 ft x 50 ft ",
        },
        { name: "4 BHK", image: "", area: "", price: null },
      ],
    },
    cookie: ownerCookie,
  });
  assert.equal(updated.res.status, 200);
  const expected = [
    {
      name: "3 BHK",
      image,
      area: 1430,
      price: 7900000,
      maxPrice: 8300000,
      dimensions: "30 ft x 50 ft",
    },
    { name: "4 BHK" },
  ];
  const expectedDetails = {
    developer: "Test developer",
    possession: "2028-06",
    reraNumber: "TEST/2028/1",
    units: 20,
  };
  for (const floorPlans of invalidPlans) {
    const invalid = await request(route, {
      method: "PUT",
      body: { ...listing, floorPlans },
      cookie: ownerCookie,
    });
    assert.equal(invalid.res.status, 400);
    assert.match(invalid.data.error, /floor plan/i);
  }
  assert.deepEqual((await request(route)).data.property.floorPlans, expected);
  assert.deepEqual(
    (await request(route)).data.property.projectDetails,
    expectedDetails,
  );
  for (const projectDetails of [{ possession: "2028-13" }, { units: 1.5 }]) {
    assert.equal(
      (
        await request(route, {
          method: "PUT",
          body: { ...listing, projectDetails },
          cookie: ownerCookie,
        })
      ).res.status,
      400,
    );
  }
  const saved = JSON.parse(
    fs.readFileSync(path.join(temp, "store.json"), "utf8"),
  );
  assert.deepEqual(
    saved.properties.find((property) => property.id === propertyId).floorPlans,
    expected,
  );

  const edited = await request(route, {
    method: "PUT",
    body: listing,
    cookie: ownerCookie,
  });
  assert.equal(edited.res.status, 200);
  assert.deepEqual(edited.data.property.floorPlans, expected);
  assert.deepEqual(edited.data.property.projectDetails, expectedDetails);
  const cleared = await request(route, {
    method: "PUT",
    body: { ...listing, floorPlans: [] },
    cookie: ownerCookie,
  });
  assert.equal(cleared.res.status, 200);
  assert.deepEqual(cleared.data.property.floorPlans, []);
});
test("named amenity photos are validated, published, preserved, and removable", async () => {
  const route = `/api/properties/${propertyId}`;
  const image = "https://example.test/pool.jpg";
  const expected = [{ name: "Pool deck", image }];
  const updated = await request(route, {
    method: "PUT",
    body: {
      ...listing,
      amenityPhotos: [{ name: " Pool deck ", image: ` ${image} ` }],
    },
    cookie: ownerCookie,
  });
  assert.equal(updated.res.status, 200);
  for (const amenityPhotos of [
    null,
    [{ name: " ", image }],
    [{ name: "a".repeat(81), image }],
    [{ name: "Pool deck" }],
    [{ name: "Pool deck", image: "javascript:alert(1)" }],
    [
      {
        name: "Pool deck",
        image: "/uploads/00000000-0000-0000-0000-000000000000.png",
      },
    ],
    Array(9).fill({ name: "Pool deck", image }),
  ]) {
    const invalid = await request(route, {
      method: "PUT",
      body: { ...listing, amenityPhotos },
      cookie: ownerCookie,
    });
    assert.equal(invalid.res.status, 400);
  }
  const edited = await request(route, {
    method: "PUT",
    body: listing,
    cookie: ownerCookie,
  });
  assert.equal(edited.res.status, 200);
  assert.deepEqual(
    (await request(route)).data.property.amenityPhotos,
    expected,
  );
  const cleared = await request(route, {
    method: "PUT",
    body: { ...listing, amenityPhotos: [] },
    cookie: ownerCookie,
  });
  assert.equal(cleared.res.status, 200);
  assert.deepEqual((await request(route)).data.property.amenityPhotos, []);
});
test("shortlist persists to user and enquiries reach only the owner", async () => {
  assert.equal(
    (
      await request("/api/saved", {
        method: "PUT",
        cookie: buyerCookie,
        body: { saved: [propertyId, "missing", propertyId] },
      })
    ).res.status,
    200,
  );
  assert.deepEqual(
    (await request("/api/auth/me", { cookie: buyerCookie })).data.user.saved,
    [propertyId],
  );
  const enquiry = {
    propertyId,
    name: "Buyer",
    email: "buyer@example.test",
    phone: "9876543210",
    message: "I would like to arrange a visit.",
  };
  assert.equal(
    (await request("/api/enquiries", { method: "POST", body: enquiry })).res
      .status,
    401,
  );
  assert.equal(
    (
      await request("/api/enquiries", {
        method: "POST",
        body: enquiry,
        cookie: ownerCookie,
      })
    ).res.status,
    400,
  );
  assert.equal(
    (
      await request("/api/enquiries", {
        method: "POST",
        body: { ...enquiry, propertyId: "royal-greens-mansarovar" },
        cookie: buyerCookie,
      })
    ).res.status,
    404,
  );
  assert.equal(
    (
      await request("/api/enquiries", {
        method: "POST",
        body: { ...enquiry, phone: "123" },
        cookie: buyerCookie,
      })
    ).res.status,
    400,
  );
  assert.equal(
    (
      await request("/api/enquiries", {
        method: "POST",
        body: enquiry,
        cookie: buyerCookie,
      })
    ).res.status,
    201,
  );
  const owner = (await request("/api/account", { cookie: ownerCookie })).data,
    buyer = (await request("/api/account", { cookie: buyerCookie })).data;
  assert.equal(owner.received.length, 1);
  assert.equal(owner.sent.length, 0);
  assert.equal(buyer.received.length, 0);
  assert.equal(buyer.sent.length, 1);
});
test("website requests redirect to Next.js while the property API returns accurate status codes", async () => {
  for (const route of [
    `/property/${propertyId}`,
    "/sitemap.xml",
    "/robots.txt",
    "/account",
  ]) {
    const page = await request(route);
    assert.equal(page.res.status, 307);
    assert.equal(
      page.res.headers.get("location"),
      "http://localhost:5173" + route,
    );
  }
  assert.equal(
    (await request("/api/properties/does-not-exist")).res.status,
    404,
  );
});
test("cross-site writes are refused and owner deletion removes saved references", async () => {
  assert.equal(
    (
      await request("/api/saved", {
        method: "PUT",
        body: { saved: [] },
        cookie: buyerCookie,
        headers: { Origin: "https://unrelated.example" },
      })
    ).res.status,
    403,
  );
  assert.equal(
    (
      await request(`/api/properties/${propertyId}`, {
        method: "DELETE",
        cookie: buyerCookie,
      })
    ).res.status,
    404,
  );
  assert.equal(
    (
      await request(`/api/properties/${propertyId}`, {
        method: "DELETE",
        cookie: ownerCookie,
      })
    ).res.status,
    200,
  );
  assert.equal(
    (await request(`/api/properties/${propertyId}`)).res.status,
    404,
  );
  assert.deepEqual(
    (await request("/api/auth/me", { cookie: buyerCookie })).data.user.saved,
    [],
  );
  assert.equal(
    (await request("/api/auth/logout", { method: "POST", cookie: buyerCookie }))
      .res.status,
    200,
  );
});

test("nationwide coverage retains Jaipur as the primary market and supports listings in other cities", async () => {
  const coverage = (await request("/api/site")).data.site;
  assert.equal(coverage.brand.city, "Jaipur");
  assert.equal(coverage.brand.serviceArea, "India");
  assert.match(coverage.seo.defaultTitle, /India/);
  const ids = [];
  for (const entry of [
    { city: "Mumbai", state: "Maharashtra", locality: "Andheri West" },
    { city: "New Delhi", state: "Delhi", locality: "Dwarka" },
  ]) {
    const created = await request("/api/properties", {
      method: "POST",
      cookie: ownerCookie,
      body: { ...listing, ...entry, title: "Nationwide home in " + entry.city },
    });
    assert.equal(created.res.status, 201);
    const property = created.data.property;
    ids.push(property.id);
    assert.equal(property.city, entry.city);
    assert.equal(property.state, entry.state);
    assert.ok(
      (
        await request(
          "/api/properties?location=" + encodeURIComponent(entry.city),
        )
      ).data.properties.some((p) => p.id === property.id),
    );
    assert.ok(
      (
        await request(
          "/api/properties?query=" + encodeURIComponent(entry.state),
        )
      ).data.properties.some((p) => p.id === property.id),
    );
    const detail = (await request("/api/properties/" + property.id)).data
      .property;
    assert.equal(detail.city, entry.city);
    assert.equal(detail.state, entry.state);
  }
  const all = (await request("/api/properties")).data.properties;
  assert.ok(ids.every((id) => all.some((p) => p.id === id)));
  const missingCity = { ...listing };
  delete missingCity.city;
  assert.equal(
    (
      await request("/api/properties", {
        method: "POST",
        cookie: ownerCookie,
        body: missingCity,
      })
    ).res.status,
    400,
  );
  for (const id of ids)
    await request("/api/properties/" + id, {
      method: "DELETE",
      cookie: ownerCookie,
    });
});
