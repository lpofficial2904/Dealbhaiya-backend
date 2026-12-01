const express = require("express");
const { randomUUID } = require("node:crypto");
const { validateSite } = require("../services/siteContent");
const fs = require("node:fs");
const path = require("node:path");
const { validatePropertyContent } = require("../services/propertyContent");
const adminUsers = require("../services/adminUsers");

module.exports = function adminRoutes({
  db,
  persist,
  listingValues,
  publicUser,
  requireAdmin,
  uploadsDir,
  storageMode,
  allProperties,
  adminUpdates,
  readDatabaseStatus,
}) {
  const router = express.Router();
  router.use(requireAdmin);
  router.get("/events", (req, res) => adminUpdates.connect(req, res));
  function record(req, action, target) {
    db.audit = [
      {
        id: randomUUID(),
        actorId: req.user.id,
        actorName: req.user.name,
        action,
        target,
        createdAt: new Date().toISOString(),
      },
      ...(db.audit || []),
    ].slice(0, 500);
    return persist();
  }
  router.get("/overview", async (_req, res) =>
    res.json({
      storage: storageMode,
      database: readDatabaseStatus ? await readDatabaseStatus() : null,
      stats: {
        users: db.users.length,
        properties: db.properties.length,
        published: db.properties.filter(
          (p) =>
            p.publicationStatus !== "draft" &&
            p.publicationStatus !== "archived",
        ).length,
        pending: db.properties.filter((p) => p.publicationStatus === "draft")
          .length,
        enquiries: db.enquiries.length,
        newEnquiries: db.enquiries.filter(
          (e) => !e.status || e.status === "new",
        ).length,
      },
      activity: (db.audit || []).slice(0, 30),
    }),
  );
  router.get("/site", (_req, res) =>
    res.json({ site: db.site, revision: db.siteRevision || 1 }),
  );
  router.put("/site", async (req, res) => {
    if (req.body.revision !== (db.siteRevision || 1))
      return res.status(409).json({
        error:
          "Website content changed in another session. Reload before saving.",
      });
    let site;
    try {
      site = validateSite(req.body.site, db.site.footer.socialLinks);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    if (
      site.home.banners.some(
        (b) =>
          b.propertyId && !db.properties.some((p) => p.id === b.propertyId),
      )
    )
      return res.status(400).json({
        error:
          "A banner refers to a removed property. Choose another property or use a custom banner.",
      });
    db.site = site;
    db.siteRevision = (db.siteRevision || 1) + 1;
    await record(req, "Updated website content", "site");
    res.json({ site, revision: db.siteRevision });
  });
  router.get("/properties", (_req, res) =>
    res.json({ properties: db.properties }),
  );
  router.post("/properties", async (req, res) => {
    let values;
    try {
      values = listingValues(req.body);
      if (req.body.pageContent !== undefined)
        values.pageContent = validatePropertyContent(req.body.pageContent);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const property = {
      ...values,
      id: "property-" + randomUUID(),
      ownerId: req.user.id,
      sample: false,
      publicationStatus: "published",
      isFeatured: false,
      badge: "Admin listing",
      createdAt: new Date().toISOString(),
    };
    db.properties.push(property);
    await record(req, "Created property", property.id);
    res.status(201).json({ property });
  });
  router.put("/properties/:id", async (req, res) => {
    const property = db.properties.find((p) => p.id === req.params.id);
    if (!property)
      return res.status(404).json({ error: "Property not found." });
    let values;
    try {
      values = listingValues(req.body);
      if (req.body.pageContent !== undefined)
        values.pageContent = validatePropertyContent(req.body.pageContent);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    Object.assign(property, values, { updatedAt: new Date().toISOString() });
    await record(req, "Edited property", property.id);
    res.json({ property });
  });
  router.patch("/properties/:id", async (req, res) => {
    const property = db.properties.find((p) => p.id === req.params.id);
    if (!property)
      return res.status(404).json({ error: "Property not found." });
    if (
      req.body.publicationStatus !== undefined &&
      !["published", "draft", "archived"].includes(req.body.publicationStatus)
    )
      return res
        .status(400)
        .json({ error: "Choose published, draft or archived." });
    if (
      req.body.isFeatured !== undefined &&
      typeof req.body.isFeatured !== "boolean"
    )
      return res.status(400).json({ error: "Featured must be true or false." });
    if (req.body.publicationStatus !== undefined)
      property.publicationStatus = req.body.publicationStatus;
    if (req.body.isFeatured !== undefined)
      property.isFeatured = req.body.isFeatured;
    property.updatedAt = new Date().toISOString();
    await record(req, "Updated property visibility", property.id);
    res.json({ property });
  });
  router.delete("/properties/:id", async (req, res) => {
    if (!db.properties.some((p) => p.id === req.params.id))
      return res.status(404).json({ error: "Property not found." });
    db.properties = db.properties.filter((p) => p.id !== req.params.id);
    for (const user of db.users)
      user.saved = (user.saved || []).filter((id) => id !== req.params.id);
    db.site.home.banners = db.site.home.banners.filter(
      (b) => b.propertyId !== req.params.id,
    );
    db.siteRevision = (db.siteRevision || 1) + 1;
    await record(req, "Deleted property", req.params.id);
    res.json({ success: true });
  });
  router.get("/users", (_req, res) =>
    res.json({
      users: adminUsers({ db, allProperties, publicUser }),
    }),
  );
  router.patch("/users/:id", async (req, res) => {
    const user = db.users.find((u) => u.id === req.params.id);
    if (!user) return res.status(404).json({ error: "User not found." });
    const role = req.body.role ?? user.role ?? "user",
      status = req.body.status ?? user.status ?? "active";
    if (
      !["user", "admin"].includes(role) ||
      !["active", "blocked"].includes(status)
    )
      return res.status(400).json({ error: "Invalid user role or status." });
    if (user.id === req.user.id && (role !== "admin" || status !== "active"))
      return res
        .status(400)
        .json({ error: "You cannot remove your own administrator access." });
    if (
      user.role === "admin" &&
      (role !== "admin" || status === "blocked") &&
      db.users.filter((u) => u.role === "admin" && u.status !== "blocked")
        .length <= 1
    )
      return res
        .status(400)
        .json({ error: "Keep at least one active administrator." });
    if (role !== (user.role || "user") || status !== (user.status || "active"))
      user.sessionVersion = (user.sessionVersion || 0) + 1;
    user.role = role;
    user.status = status;
    await record(req, "Updated user access", user.id);
    res.json({ user: publicUser(user) });
  });
  router.get("/enquiries", (_req, res) =>
    res.json({ enquiries: db.enquiries }),
  );
  router.patch("/enquiries/:id", async (req, res) => {
    const enquiry = db.enquiries.find((e) => e.id === req.params.id);
    if (!enquiry) return res.status(404).json({ error: "Enquiry not found." });
    const enquiryStatuses =
      enquiry.kind === "visit"
        ? [
            "requested",
            "confirmed",
            "declined",
            "cancelled",
            "completed",
            "spam",
          ]
        : ["new", "contacted", "closed", "spam"];
    if (!enquiryStatuses.includes(req.body.status))
      return res.status(400).json({ error: "Invalid enquiry status." });
    if (
      req.body.note !== undefined &&
      (typeof req.body.note !== "string" || req.body.note.length > 2000)
    )
      return res
        .status(400)
        .json({ error: "Keep the internal note under 2,000 characters." });
    enquiry.status = req.body.status;
    enquiry.adminNote = req.body.note ?? enquiry.adminNote ?? "";
    await record(req, "Updated enquiry", enquiry.id);
    res.json({ enquiry });
  });
  router.get("/media", (_req, res) =>
    res.json({
      media: fs
        .readdirSync(uploadsDir)
        .filter((name) => /^[a-f0-9-]{36}\.(png|jpg|webp|mp4)$/.test(name))
        .map((name) => {
          const stat = fs.statSync(path.join(uploadsDir, name));
          return {
            name,
            url: "/uploads/" + name,
            size: stat.size,
            createdAt: stat.birthtime.toISOString(),
          };
        }),
    }),
  );
  router.delete("/media/:name", async (req, res) => {
    const name = req.params.name;
    if (!/^[a-f0-9-]{36}\.(png|jpg|webp|mp4)$/.test(name))
      return res.status(400).json({ error: "Invalid media file." });
    const url = "/uploads/" + name;
    if (
      JSON.stringify({
        site: db.site,
        properties: db.properties,
        profiles: db.users.map((user) => user.publicProfile),
      }).includes(url)
    )
      return res.status(409).json({
        error:
          "This image is in use. Replace it in the website or listing before deleting it.",
      });
    const file = path.join(uploadsDir, name);
    if (!fs.existsSync(file))
      return res.status(404).json({ error: "Image not found." });
    fs.unlinkSync(file);
    await record(req, "Deleted unused image", name);
    res.json({ success: true });
  });
  return router;
};
