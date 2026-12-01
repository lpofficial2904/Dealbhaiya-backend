const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const { spawnSync } = require("node:child_process");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "dealbhaiya-admin-"));
process.env.DATA_DIR = temp;
process.env.MONGODB_URI = "";
process.env.ADMIN_URL = "http://localhost:5174";
process.env.ADMIN_ENV_FILE = path.join(temp, "admin.env");
fs.writeFileSync(
  process.env.ADMIN_ENV_FILE,
  "ADMIN_USERNAME=config-admin\nADMIN_PASSWORD=IsolatedTestPassword123!\n",
);
process.env.JWT_SECRET = "isolated-admin-test-secret-only";
const password = "TestPassword123!";
fs.writeFileSync(
  path.join(temp, "store.json"),
  JSON.stringify({
    users: [
      {
        id: "admin-test",
        name: "Test Admin",
        email: "admin@example.test",
        passwordHash: bcrypt.hashSync(password, 4),
        role: "admin",
        status: "active",
        saved: [],
        createdAt: new Date().toISOString(),
      },
    ],
    properties: [],
    enquiries: [],
  }),
);
const app = require("../server");
let server,
  base,
  adminCookie,
  userCookie,
  userId,
  buyerCookie,
  propertyId,
  enquiryId;
async function request(route, { method = "GET", body, cookie } = {}) {
  const response = await fetch(base + route, {
    method,
    redirect: "manual",
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = response.headers
    .get("content-type")
    ?.includes("application/json")
    ? await response.json()
    : await response.text();
  return {
    status: response.status,
    data,
    cookie: response.headers.get("set-cookie")?.split(";")[0],
  };
}
const listing = {
  title: "Admin Test Apartment",
  type: "Apartment",
  purpose: "buy",
  price: 6500000,
  area: 1200,
  bhk: 2,
  locality: "Mansarovar",
  city: "Jaipur",
  image: "https://images.unsplash.com/photo-1600607687920-4e2a09cf159d",
  status: "Ready to move",
  description:
    "A test apartment with enough detail for a valid residential listing.",
  amenities: ["Parking"],
  topFacilities: [],
  locationAdvantages: [],
};
before(async () => {
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  base = "http://127.0.0.1:" + server.address().port;
  adminCookie = (
    await request("/api/admin/auth/login", {
      method: "POST",
      body: { username: "admin@example.test", password },
    })
  ).cookie;
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  for (const name of fs.readdirSync(temp)) {
    const file = path.join(temp, name);
    if (fs.statSync(file).isDirectory()) {
      for (const child of fs.readdirSync(file))
        fs.unlinkSync(path.join(file, child));
      fs.rmdirSync(file);
    } else fs.unlinkSync(file);
  }
  fs.rmdirSync(temp);
});

test("environment administrator signs in from port 5174 with a username and a private cookie session", async () => {
  const login = await fetch(base + "/api/admin/auth/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://localhost:5174",
    },
    body: JSON.stringify({
      username: "config-admin",
      password: "IsolatedTestPassword123!",
    }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie");
  assert.match(cookie, /^db_admin_session=/);
  assert.match(cookie, /Path=\/api\/admin/);
  assert.match(cookie, /HttpOnly/i);
  const data = await login.json();
  assert.equal(data.user.role, "admin");
  assert.equal(data.user.password, undefined);
  assert.equal(data.user.passwordHash, undefined);
  assert.equal(
    (await request("/api/auth/me", { cookie: cookie.split(";")[0] })).data.user,
    null,
  );
  const publicLogin = await request("/api/auth/login", {
    method: "POST",
    body: {
      email: data.user.email,
      password: "IsolatedTestPassword123!",
      accountType: "buyer",
    },
  });
  assert.equal(publicLogin.status, 401);
  assert.equal(
    (await request("/api/admin/overview", { cookie: cookie.split(";")[0] }))
      .status,
    200,
  );
  assert.equal(
    (
      await request("/api/admin/auth/login", {
        method: "POST",
        body: { username: "config-admin", password: "incorrect" },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await request("/api/admin/auth/login", {
        method: "POST",
        body: { username: "wrong", password: "IsolatedTestPassword123!" },
      })
    ).status,
    401,
  );
});

test("an existing website account chooses its category once and keeps its password", async () => {
  const credentials = { email: "admin@example.test", password };
  const existing = await request("/api/auth/login", {
    method: "POST",
    body: { ...credentials, accountType: "owner" },
  });
  assert.equal(existing.status, 200);
  assert.equal(existing.data.user.accountType, "owner");
  assert.equal(
    (
      await request("/api/auth/login", {
        method: "POST",
        body: { ...credentials, accountType: "buyer" },
      })
    ).status,
    403,
  );
  const bothCookies = `${existing.cookie}; ${adminCookie}`;
  assert.equal(
    (await request("/api/auth/me", { cookie: bothCookies })).data.user
      .accountType,
    "owner",
  );
  assert.equal(
    (await request("/api/admin/auth/me", { cookie: bothCookies })).data.user
      .role,
    "admin",
  );
  const logout = await request("/api/auth/logout", {
    method: "POST",
    cookie: bothCookies,
  });
  assert.equal(logout.cookie, "db_session=");
  assert.equal(
    (await request("/api/admin/auth/me", { cookie: adminCookie })).data.user
      .role,
    "admin",
  );
});

test("admin APIs require authentication and public registration cannot grant admin access", async () => {
  assert.equal((await request("/api/admin/overview")).status, 401);
  const registered = await request("/api/auth/register", {
    method: "POST",
    body: {
      name: "Test Owner",
      email: "user@example.test",
      accountType: "owner",
      password,
      role: "admin",
    },
  });
  assert.equal(registered.status, 200);
  assert.equal(registered.data.user.role, "user");
  assert.equal(registered.cookie, undefined);
  userCookie = (
    await request("/api/auth/login", {
      method: "POST",
      body: { email: "user@example.test", accountType: "owner", password },
    })
  ).cookie;
  userId = registered.data.user.id;
  for (const route of [
    "/overview",
    "/site",
    "/properties",
    "/users",
    "/enquiries",
    "/media",
  ])
    assert.equal(
      (await request("/api/admin" + route, { cookie: userCookie })).status,
      401,
    );
  assert.equal(
    (
      await request("/api/admin/site", {
        method: "PUT",
        cookie: userCookie,
        body: { site: {}, revision: 1 },
      })
    ).status,
    401,
  );
  const overview = await request("/api/admin/overview", {
    cookie: adminCookie,
  });
  assert.equal(overview.status, 200);
  assert.equal(overview.data.stats.properties, 8);
  const users = await request("/api/admin/users", { cookie: adminCookie });
  assert.equal(users.status, 200);
  assert.ok(users.data.users.every((u) => !u.passwordHash));
});

test("admin CMS changes persist and update public settings, metadata and page visibility", async () => {
  const content = await request("/api/admin/site", { cookie: adminCookie });
  assert.equal(content.status, 200);
  const site = content.data.site;
  site.brand.name = "Test Realty";
  site.home.text.heroHeadline = "Find a new chapter";
  site.home.banners[0].active = false;
  site.pages.privacy.published = false;
  site.pages["contact-us"] = {
    slug: "contact-us",
    title: "Contact our team",
    intro: "Contact page introduction",
    published: true,
    sections: [
      { id: "contact", title: "Our office", body: "Our test office details" },
    ],
  };
  site.seo.defaultTitle = "Test Realty | Homes";
  site.seo.pages["/contact-us"] = {
    title: "Contact Test Realty",
    description: "A test contact description.",
    indexable: true,
  };
  const saved = await request("/api/admin/site", {
    method: "PUT",
    cookie: adminCookie,
    body: { site, revision: content.data.revision },
  });
  assert.equal(saved.status, 200);
  assert.equal(
    (
      await request("/api/admin/site", {
        method: "PUT",
        cookie: adminCookie,
        body: { site, revision: content.data.revision },
      })
    ).status,
    409,
  );
  const publicContent = (await request("/api/site")).data.site;
  assert.equal(publicContent.brand.name, "Test Realty");
  assert.equal(publicContent.home.banners.length, 2);
  assert.equal(publicContent.pages.privacy, undefined);
  assert.equal(
    publicContent.pages["contact-us"].sections[0].body,
    "Our test office details",
  );
  assert.equal(publicContent.seo.defaultTitle, "Test Realty | Homes");
  assert.equal(
    publicContent.seo.pages["/contact-us"].title,
    "Contact Test Realty",
  );
  assert.equal((await request("/admin")).status, 307);
  const persisted = JSON.parse(
    fs.readFileSync(path.join(temp, "store.json"), "utf8"),
  );
  assert.equal(persisted.site.brand.name, "Test Realty");
});

test("CMS validation rejects script URLs and invalid shapes without changing content", async () => {
  const saved = (await request("/api/admin/site", { cookie: adminCookie }))
    .data;
  const bad = JSON.parse(JSON.stringify(saved.site));
  bad.navigation[0].href = "javascript:alert(1)";
  assert.equal(
    (
      await request("/api/admin/site", {
        method: "PUT",
        cookie: adminCookie,
        body: { site: bad, revision: saved.revision },
      })
    ).status,
    400,
  );
  bad.navigation[0].href = "//evil.example/path";
  assert.equal(
    (
      await request("/api/admin/site", {
        method: "PUT",
        cookie: adminCookie,
        body: { site: bad, revision: saved.revision },
      })
    ).status,
    400,
  );
  bad.navigation[0].href = saved.site.navigation[0].href;
  for (const url of ["/about", "http://example.test", "https:example.test"]) {
    bad.footer.socialLinks = { instagram: url };
    assert.equal(
      (
        await request("/api/admin/site", {
          method: "PUT",
          cookie: adminCookie,
          body: { site: bad, revision: saved.revision },
        })
      ).status,
      400,
    );
  }
  assert.equal(
    (
      await request("/api/admin/site", {
        method: "PUT",
        cookie: adminCookie,
        body: { site: { brand: {} }, revision: saved.revision },
      })
    ).status,
    400,
  );
  assert.equal(
    (await request("/api/admin/site", { cookie: adminCookie })).data.revision,
    saved.revision,
  );
});

test("admin can create, edit, feature, hide and publish properties", async () => {
  const created = await request("/api/admin/properties", {
    method: "POST",
    cookie: adminCookie,
    body: {
      ...listing,
      listingContact: {
        name: "Listing Office",
        phone: "+91 90000 00001",
        whatsapp: "+91 90000 00002",
        email: "office@example.test",
      },
    },
  });
  assert.equal(created.status, 201);
  propertyId = created.data.property.id;
  const edited = await request("/api/admin/properties/" + propertyId, {
    method: "PUT",
    cookie: adminCookie,
    body: { ...listing, title: "Edited Admin Home" },
  });
  assert.equal(edited.status, 200);
  assert.equal(
    (
      await request("/api/admin/properties/" + propertyId, {
        method: "PATCH",
        cookie: userCookie,
        body: { publicationStatus: "archived" },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await request("/api/admin/properties/" + propertyId, {
        method: "PATCH",
        cookie: adminCookie,
        body: { publicationStatus: "draft", isFeatured: true },
      })
    ).status,
    200,
  );
  assert.equal((await request("/api/properties/" + propertyId)).status, 404);
  assert.ok(
    !(await request("/api/properties")).data.properties.some(
      (p) => p.id === propertyId,
    ),
  );
  assert.equal(
    (
      await request("/api/admin/properties/" + propertyId, {
        method: "PATCH",
        cookie: adminCookie,
        body: { publicationStatus: "published" },
      })
    ).status,
    200,
  );
  const published = await request("/api/properties/" + propertyId);
  assert.equal(published.status, 200);
  assert.equal(published.data.property.isFeatured, true);
  assert.deepEqual(published.data.property.listedBy, {
    name: "Listing Office",
    role: "Owner",
    phone: "+91 90000 00001",
    whatsapp: "+91 90000 00002",
    email: "office@example.test",
  });
});

test("listing approval and dynamic property options control owner submissions", async () => {
  const content = (await request("/api/admin/site", { cookie: adminCookie }))
    .data;
  content.site.moderation.requireApproval = true;
  content.site.catalogs.propertyTypes.push("Penthouse");
  content.site.catalogs.locationCategories.push({
    name: "Bus Stop",
    icon: "train",
  });
  assert.equal(
    (
      await request("/api/admin/site", {
        method: "PUT",
        cookie: adminCookie,
        body: { site: content.site, revision: content.revision },
      })
    ).status,
    200,
  );
  const created = await request("/api/properties", {
    method: "POST",
    cookie: userCookie,
    body: {
      ...listing,
      title: "Owner Penthouse",
      type: "Penthouse",
      locationAdvantages: [
        { category: "Bus Stop", name: "Nearby test bus stop", distanceKm: 1 },
      ],
    },
  });
  assert.equal(created.status, 201);
  const id = created.data.property.id;
  assert.equal(created.data.property.publicationStatus, "draft");
  assert.equal((await request("/api/properties/" + id)).status, 404);
  assert.ok(
    (
      await request("/api/account", { cookie: userCookie })
    ).data.properties.some((p) => p.id === id),
  );
  await request("/api/admin/properties/" + id, {
    method: "PATCH",
    cookie: adminCookie,
    body: { publicationStatus: "published" },
  });
  assert.equal(
    (await request("/api/properties?types=Penthouse")).data.properties.length,
    1,
  );
  const updated = (await request("/api/admin/site", { cookie: adminCookie }))
    .data;
  updated.site.moderation.requireApproval = false;
  await request("/api/admin/site", {
    method: "PUT",
    cookie: adminCookie,
    body: { site: updated.site, revision: updated.revision },
  });
});

test("internal enquiry notes are admin-only and enquiry status can be managed", async () => {
  const ownerListing = await request("/api/properties", {
    method: "POST",
    cookie: userCookie,
    body: { ...listing, title: "Owner Lead Home" },
  });
  assert.equal(ownerListing.status, 201);
  const buyer = await request("/api/auth/register", {
    method: "POST",
    body: {
      name: "Test Buyer",
      email: "buyer@example.test",
      accountType: "buyer",
      password,
    },
  });
  assert.equal(buyer.cookie, undefined);
  buyerCookie = (
    await request("/api/auth/login", {
      method: "POST",
      body: { email: "buyer@example.test", accountType: "buyer", password },
    })
  ).cookie;
  const sent = await request("/api/enquiries", {
    method: "POST",
    cookie: buyerCookie,
    body: {
      propertyId: ownerListing.data.property.id,
      name: "Test Buyer",
      email: "buyer@example.test",
      phone: "9876543210",
      message: "Please arrange a visit to this property.",
    },
  });
  assert.equal(sent.status, 201);
  enquiryId = (await request("/api/admin/enquiries", { cookie: adminCookie }))
    .data.enquiries[0].id;
  assert.equal(
    (
      await request("/api/admin/enquiries/" + enquiryId, {
        method: "PATCH",
        cookie: adminCookie,
        body: { status: "contacted", note: "Private administrator follow-up" },
      })
    ).status,
    200,
  );
  const owner = (await request("/api/account", { cookie: userCookie })).data
      .received[0],
    buyerEntry = (await request("/api/account", { cookie: buyerCookie })).data
      .sent[0];
  assert.equal(owner.status, "contacted");
  assert.equal(owner.adminNote, undefined);
  assert.equal(buyerEntry.adminNote, undefined);
  assert.equal(
    (
      await request("/api/admin/enquiries/" + enquiryId, {
        method: "PATCH",
        cookie: buyerCookie,
        body: { status: "closed" },
      })
    ).status,
    401,
  );
});

test("admin user summaries and private live updates track enquiry ownership and spam status", async () => {
  assert.equal((await request("/api/admin/events")).status, 401);
  assert.equal(
    (await request("/api/admin/events", { cookie: buyerCookie })).status,
    401,
  );
  const controller = new AbortController();
  const stream = await fetch(base + "/api/admin/events", {
    headers: { Cookie: adminCookie },
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
  });
  assert.equal(stream.status, 200);
  const reader = stream.body.getReader();
  const nextEvent = async () => {
    const chunk = await reader.read();
    const frame = new TextDecoder().decode(chunk.value);
    assert.match(frame, /event: update/);
    assert.doesNotMatch(frame, /password|email|senderId|adminNote/);
    return frame;
  };
  try {
    const first = await nextEvent();
    const before = (await request("/api/admin/users", { cookie: adminCookie }))
      .data.users;
    const owner = before.find((user) => user.id === userId);
    const buyer = before.find((user) => user.email === "buyer@example.test");
    assert.equal(owner.accountType, "owner");
    assert.equal(owner.enquiriesReceived, 1);
    assert.equal(owner.leadCount, 1);
    assert.equal(owner.uniqueLeadCount, 1);
    assert.equal(buyer.accountType, "buyer");
    assert.equal(buyer.enquiriesSent, 1);
    assert.equal(buyer.enquiriesReceived, 0);
    assert.ok(buyer.lastLoginAt);
    assert.equal(owner.passwordHash, undefined);
    assert.equal(
      (
        await request("/api/admin/enquiries/" + enquiryId, {
          method: "PATCH",
          cookie: adminCookie,
          body: { status: "spam" },
        })
      ).status,
      200,
    );
    assert.notEqual(await nextEvent(), first);
    const after = (
      await request("/api/admin/users", { cookie: adminCookie })
    ).data.users.find((user) => user.id === userId);
    assert.equal(after.enquiriesReceived, 1);
    assert.equal(after.leadCount, 0);
    await request("/api/admin/enquiries/" + enquiryId, {
      method: "PATCH",
      cookie: adminCookie,
      body: { status: "contacted" },
    });
  } finally {
    controller.abort();
    await reader.cancel().catch(() => {});
  }
});

test("blocking a user hides their properties and revokes old sessions after reactivation", async () => {
  assert.equal(
    (
      await request("/api/admin/users/" + userId, {
        method: "PATCH",
        cookie: adminCookie,
        body: { status: "blocked" },
      })
    ).status,
    200,
  );
  assert.equal(
    (await request("/api/account", { cookie: userCookie })).status,
    401,
  );
  assert.equal(
    (await request("/api/properties?query=Owner")).data.properties.length,
    0,
  );
  assert.equal(
    (
      await request("/api/auth/login", {
        method: "POST",
        body: { email: "user@example.test", accountType: "owner", password },
      })
    ).status,
    403,
  );
  await request("/api/admin/users/" + userId, {
    method: "PATCH",
    cookie: adminCookie,
    body: { status: "active" },
  });
  assert.equal(
    (await request("/api/account", { cookie: userCookie })).status,
    401,
  );
  userCookie = (
    await request("/api/auth/login", {
      method: "POST",
      body: { email: "user@example.test", accountType: "owner", password },
    })
  ).cookie;
  assert.equal(
    (await request("/api/account", { cookie: userCookie })).status,
    200,
  );
  assert.equal(
    (
      await request("/api/admin/users/admin-test", {
        method: "PATCH",
        cookie: adminCookie,
        body: { role: "user" },
      })
    ).status,
    400,
  );
});

test("granting and removing administrator access invalidates previous sessions", async () => {
  assert.equal(
    (
      await request("/api/admin/users/" + userId, {
        method: "PATCH",
        cookie: adminCookie,
        body: { role: "admin" },
      })
    ).status,
    200,
  );
  assert.equal(
    (await request("/api/admin/overview", { cookie: userCookie })).status,
    401,
  );
  const websiteLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: "user@example.test", accountType: "owner", password },
  });
  assert.equal(websiteLogin.status, 200);
  assert.equal(
    (await request("/api/admin/overview", { cookie: websiteLogin.cookie }))
      .status,
    401,
  );
  const promoted = (
    await request("/api/admin/auth/login", {
      method: "POST",
      body: { username: "user@example.test", password },
    })
  ).cookie;
  assert.equal(
    (await request("/api/admin/overview", { cookie: promoted })).status,
    200,
  );
  assert.equal(
    (await request("/api/account", { cookie: promoted })).status,
    401,
  );
  assert.equal(
    (
      await request("/api/admin/users/" + userId, {
        method: "PATCH",
        cookie: adminCookie,
        body: { role: "user" },
      })
    ).status,
    200,
  );
  assert.equal(
    (await request("/api/admin/overview", { cookie: promoted })).status,
    401,
  );
  userCookie = (
    await request("/api/auth/login", {
      method: "POST",
      body: { email: "user@example.test", accountType: "owner", password },
    })
  ).cookie;
  assert.equal(
    (await request("/api/admin/overview", { cookie: userCookie })).status,
    401,
  );
});

test("media deletion protects referenced images and removes only unused assets", async () => {
  const photo = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jI0kAAAAASUVORK5CYII=",
    "base64",
  );
  const response = await fetch(base + "/api/admin/uploads", {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      Cookie: adminCookie,
    },
    body: photo,
  });
  assert.equal(response.status, 201);
  const { url } = await response.json();
  const media = (await request("/api/admin/media", { cookie: adminCookie }))
    .data.media;
  const image = media.find((item) => item.url === url);
  assert.ok(image);
  const content = (await request("/api/admin/site", { cookie: adminCookie }))
    .data;
  content.site.brand.logoUrl = url;
  assert.equal(
    (
      await request("/api/admin/site", {
        method: "PUT",
        cookie: adminCookie,
        body: { site: content.site, revision: content.revision },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await request("/api/admin/media/" + image.name, {
        method: "DELETE",
        cookie: adminCookie,
      })
    ).status,
    409,
  );
  assert.equal((await request("/api/site")).data.site.brand.logoUrl, url);
  const updated = (await request("/api/admin/site", { cookie: adminCookie }))
    .data;
  updated.site.brand.logoUrl = "";
  await request("/api/admin/site", {
    method: "PUT",
    cookie: adminCookie,
    body: { site: updated.site, revision: updated.revision },
  });
  const galleryListing = await request("/api/admin/properties", {
    method: "POST",
    cookie: adminCookie,
    body: {
      ...listing,
      galleryImages: [url],
      floorPlans: [{ name: "3 BHK", image: url }],
      amenityPhotos: [{ name: "Gym", image: url }],
    },
  });
  assert.equal(galleryListing.status, 201);
  assert.deepEqual(galleryListing.data.property.galleryImages, [url]);
  assert.equal(
    (
      await request("/api/admin/media/" + image.name, {
        method: "DELETE",
        cookie: adminCookie,
      })
    ).status,
    409,
  );
  const listingRoute =
    "/api/admin/properties/" + galleryListing.data.property.id;
  const edited = await request(listingRoute, {
    method: "PUT",
    cookie: adminCookie,
    body: { ...listing, galleryImages: [] },
  });
  assert.equal(edited.status, 200);
  assert.deepEqual(edited.data.property.galleryImages, []);
  assert.deepEqual(edited.data.property.floorPlans, [
    { name: "3 BHK", image: url },
  ]);
  assert.equal(
    (
      await request("/api/admin/media/" + image.name, {
        method: "DELETE",
        cookie: adminCookie,
      })
    ).status,
    409,
  );
  const amenitiesOnly = await request(listingRoute, {
    method: "PUT",
    cookie: adminCookie,
    body: { ...listing, floorPlans: [] },
  });
  assert.equal(amenitiesOnly.status, 200);
  assert.deepEqual(amenitiesOnly.data.property.amenityPhotos, [
    { name: "Gym", image: url },
  ]);
  assert.equal(
    (
      await request("/api/admin/media/" + image.name, {
        method: "DELETE",
        cookie: adminCookie,
      })
    ).status,
    409,
  );
  await request(listingRoute, { method: "DELETE", cookie: adminCookie });
  assert.equal(
    (
      await request("/api/admin/media/" + image.name, {
        method: "DELETE",
        cookie: adminCookie,
      })
    ).status,
    200,
  );
  assert.equal(fs.existsSync(path.join(temp, "uploads", image.name)), false);
});

test("deleted sample properties are not reintroduced by source data and linked banners are removed", async () => {
  const sample = (
    await request("/api/admin/properties", { cookie: adminCookie })
  ).data.properties.find((p) => p.sample);
  assert.equal(
    (
      await request(`/api/admin/properties/${sample.id}`, {
        method: "PUT",
        cookie: adminCookie,
        body: {
          ...sample,
          listingContact: {
            name: "Public Sales Office",
            phone: "+91 90000 00001",
            whatsapp: "+91 90000 00002",
          },
        },
      })
    ).status,
    200,
  );
  const contact = (await request(`/api/properties/${sample.id}`)).data.property
    .listedBy;
  assert.equal(contact.name, "Public Sales Office");
  assert.equal(contact.phone, "+91 90000 00001");
  assert.equal(contact.whatsapp, "+91 90000 00002");
  assert.equal(
    (
      await request("/api/admin/properties/" + sample.id, {
        method: "DELETE",
        cookie: adminCookie,
      })
    ).status,
    200,
  );
  assert.equal((await request("/api/properties/" + sample.id)).status, 404);
  const persisted = JSON.parse(
    fs.readFileSync(path.join(temp, "store.json"), "utf8"),
  );
  assert.equal(persisted.contentVersion, 1);
  assert.ok(!persisted.properties.some((p) => p.id === sample.id));
  assert.ok(
    !persisted.site.home.banners.some((b) => b.propertyId === sample.id),
  );
  const restarted = spawnSync(
    process.execPath,
    [
      "-e",
      'require("./server");const fs=require("node:fs");const path=require("node:path");const db=JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR,"store.json"),"utf8"));console.log(JSON.stringify({ids:db.properties.map(p=>p.id),name:db.site.brand.name}))',
    ],
    {
      cwd: path.resolve(__dirname, ".."),
      env: { ...process.env, DATA_DIR: temp },
      encoding: "utf8",
    },
  );
  assert.equal(restarted.status, 0);
  const restored = JSON.parse(restarted.stdout);
  assert.ok(!restored.ids.includes(sample.id));
  assert.equal(restored.name, "Test Realty");
});

test("first-admin helper refuses to modify a live server data file", () => {
  fs.writeFileSync(path.join(temp, ".server.lock"), String(process.pid));
  const result = spawnSync(
    process.execPath,
    [
      path.resolve(__dirname, "../scripts/make-admin.js"),
      "--email",
      "user@example.test",
    ],
    {
      cwd: path.resolve(__dirname, ".."),
      env: { ...process.env, DATA_DIR: temp },
      encoding: "utf8",
    },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Stop the backend/);
  fs.unlinkSync(path.join(temp, ".server.lock"));
});

test("first-admin helper promotes an existing account in stopped-server storage", () => {
  const isolated = fs.mkdtempSync(
    path.join(os.tmpdir(), "dealbhaiya-bootstrap-"),
  );
  try {
    const file = path.join(isolated, "store.json");
    fs.writeFileSync(
      file,
      JSON.stringify({
        users: [
          {
            id: "setup-user",
            email: "setup@example.test",
            name: "Setup Owner",
            role: "user",
            status: "active",
            saved: [],
          },
        ],
        properties: [],
        enquiries: [],
      }),
    );
    const result = spawnSync(
      process.execPath,
      [
        path.resolve(__dirname, "../scripts/make-admin.js"),
        "--email",
        "setup@example.test",
      ],
      {
        cwd: path.resolve(__dirname, ".."),
        env: { ...process.env, DATA_DIR: isolated },
        encoding: "utf8",
      },
    );
    assert.equal(result.status, 0);
    assert.equal(
      JSON.parse(fs.readFileSync(file, "utf8")).users[0].role,
      "admin",
    );
  } finally {
    for (const name of fs.readdirSync(isolated))
      fs.unlinkSync(path.join(isolated, name));
    fs.rmdirSync(isolated);
  }
});

test("homepage copy and recommendation settings are editable through the API without a rebuild", async () => {
  const current = (await request("/api/admin/site", { cookie: adminCookie }))
    .data;
  current.site.home.text.activityTitle = "Your property dashboard";
  current.site.home.featuredLimit = 3;
  current.site.home.featuredCategories = [
    current.site.catalogs.propertyTypes[0],
  ];
  assert.equal(
    (
      await request("/api/admin/site", {
        method: "PUT",
        cookie: adminCookie,
        body: current,
      })
    ).status,
    200,
  );
  const published = (await request("/api/site")).data.site;
  assert.equal(published.home.text.activityTitle, "Your property dashboard");
  assert.equal(published.home.featuredLimit, 3);
  assert.deepEqual(
    published.home.featuredCategories,
    current.site.home.featuredCategories,
  );
  const invalid = (await request("/api/admin/site", { cookie: adminCookie }))
    .data;
  invalid.site.home.featuredCategories = ["Nonexistent type"];
  assert.equal(
    (
      await request("/api/admin/site", {
        method: "PUT",
        cookie: adminCookie,
        body: invalid,
      })
    ).status,
    400,
  );
  invalid.site.home.featuredCategories = [];
  invalid.site.home.featuredLimit = 2.5;
  assert.equal(
    (
      await request("/api/admin/site", {
        method: "PUT",
        cookie: adminCookie,
        body: invalid,
      })
    ).status,
    400,
  );
});

test("saved CMS and inventory changes reach multiple live subscribers immediately", async () => {
  const controllers = [new AbortController(), new AbortController()];
  const readers = [];
  async function event(reader) {
    let text = "";
    while (!text.includes("\n\n")) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      text += new TextDecoder().decode(chunk.value);
    }
    assert.match(text, /^event: update\ndata: /);
    const data = JSON.parse(text.split("data: ")[1].split("\n")[0]);
    assert.deepEqual(Object.keys(data), ["version"]);
    return data.version;
  }
  try {
    for (const controller of controllers) {
      const response = await fetch(base + "/api/site/events", {
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(10000),
        ]),
      });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type"), /text\/event-stream/);
      assert.equal(response.headers.get("x-accel-buffering"), "no");
      readers.push(response.body.getReader());
    }
    const original = await Promise.all(readers.map(event));
    assert.equal(original[0], original[1]);
    const current = (await request("/api/admin/site", { cookie: adminCookie }))
      .data;
    current.site.brand.tagline = "Live CMS update test";
    const saved = await request("/api/admin/site", {
      method: "PUT",
      cookie: adminCookie,
      body: current,
    });
    assert.equal(saved.status, 200);
    const updated = await Promise.all(readers.map(event));
    assert.equal(updated[0], updated[1]);
    assert.notEqual(updated[0], original[0]);
    assert.equal(
      (await request("/api/site")).data.site.brand.tagline,
      "Live CMS update test",
    );
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(temp, "store.json"))).site.brand
        .tagline,
      "Live CMS update test",
    );
    const created = await request("/api/admin/properties", {
      method: "POST",
      cookie: adminCookie,
      body: listing,
    });
    assert.equal(created.status, 201);
    const published = await Promise.all(readers.map(event));
    assert.notEqual(published[0], updated[0]);
    const hidden = await request(
      "/api/admin/properties/" + created.data.property.id,
      {
        method: "PATCH",
        cookie: adminCookie,
        body: { publicationStatus: "draft" },
      },
    );
    assert.equal(hidden.status, 200);
    const unpublished = await Promise.all(readers.map(event));
    assert.notEqual(unpublished[0], published[0]);
    assert.equal(
      (await request("/api/properties/" + created.data.property.id)).status,
      404,
    );
    await readers[0].cancel();
    const reconnect = await fetch(base + "/api/site/events", {
      signal: controllers[0].signal,
    });
    readers[0] = reconnect.body.getReader();
    assert.equal(await event(readers[0]), unpublished[0]);
  } finally {
    controllers.forEach((controller) => controller.abort());
    await Promise.allSettled(readers.map((reader) => reader.cancel()));
  }
});

test("an empty administrator inventory stays empty in the public API after restarting", async () => {
  const inventory = (
    await request("/api/admin/properties", { cookie: adminCookie })
  ).data.properties;
  for (const property of inventory)
    assert.equal(
      (
        await request("/api/admin/properties/" + property.id, {
          method: "DELETE",
          cookie: adminCookie,
        })
      ).status,
      200,
    );
  const publicInventory = await request("/api/properties");
  assert.equal(publicInventory.data.total, 0);
  assert.deepEqual(publicInventory.data.properties, []);
  const restarted = spawnSync(
    process.execPath,
    [
      "-e",
      'const app=require("./server");const server=app.listen(0,"127.0.0.1",async()=>{try{const response=await fetch("http://127.0.0.1:"+server.address().port+"/api/properties");console.log(JSON.stringify(await response.json()))}finally{server.close()}})',
    ],
    {
      cwd: path.resolve(__dirname, ".."),
      env: { ...process.env, DATA_DIR: temp },
      encoding: "utf8",
    },
  );
  assert.equal(restarted.status, 0, restarted.stderr);
  assert.equal(JSON.parse(restarted.stdout.trim()).total, 0);
});
