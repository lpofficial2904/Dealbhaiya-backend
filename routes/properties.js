const { randomUUID } = require("node:crypto");
const { filterProperties } = require("../utils/search");
const accountTypes = require("../services/accountTypes");
const { publicAdvertiser } = require("../services/advertiserProfile");

function listingSummary({ listingContact, ...property }) {
  return property;
}

module.exports = function registerPropertyRoutes(
  app,
  { db, persist, allProperties, requireAuth, rateLimit, listingValues },
) {
  function publicListing(property, visible = allProperties()) {
    const summary = listingSummary(property);
    if (
      property.sample &&
      !Object.values(property.listingContact || {}).some(Boolean)
    )
      return summary;
    const owner = db.users.find((user) => user.id === property.ownerId);
    const { name = "", phone = "", email = "" } = property.listingContact || {};
    return {
      ...summary,
      ...(!property.sample && {
        advertiser: publicAdvertiser(property, owner, visible, accountTypes),
      }),
      listedBy: {
        name: owner?.role === "user" ? owner.name : name,
        role:
          accountTypes.get(owner?.accountType) || property.postedBy || "Owner",
        phone: phone || owner?.publicProfile?.phone || "",
        email,
        ...(property.listingContact?.whatsapp
          ? { whatsapp: property.listingContact.whatsapp }
          : {}),
      },
    };
  }
  app.get("/api/properties", (req, res) => {
    const q = req.query;
    const visible = allProperties();
    let properties = filterProperties(visible, q);
    if (q.sort === "low" || q.sort === "high")
      properties.sort((a, b) =>
        q.sort === "low" ? a.price - b.price : b.price - a.price,
      );
    res.json({
      properties: properties.map((property) =>
        publicListing(property, visible),
      ),
      total: properties.length,
    });
  });
  app.get("/api/properties/:id", (req, res) => {
    const visible = allProperties();
    const property = visible.find((p) => p.id === req.params.id);
    if (!property)
      return res.status(404).json({ error: "Property not found." });

    res.json({ property: publicListing(property, visible) });
  });
  app.post(
    "/api/properties",
    requireAuth,
    rateLimit(30, 60 * 60 * 1000),
    async (req, res) => {
      let values;
      try {
        values = listingValues(req.body);
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
      const property = {
        ...values,
        id: `${values.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")}-${randomUUID().slice(0, 8)}`,
        ownerId: req.user.id,
        sample: false,
        publicationStatus: db.site.moderation.requireApproval
          ? "draft"
          : "published",
        isFeatured: false,
        badge: values.purpose === "rent" ? "For rent" : "Owner listing",
        createdAt: new Date().toISOString(),
      };
      db.properties.push(property);
      await persist();
      res.status(201).json({ property });
    },
  );
  app.patch(
    "/api/properties/:id/availability",
    requireAuth,
    async (req, res) => {
      const property = db.properties.find(
        (p) => p.id === req.params.id && p.ownerId === req.user.id,
      );
      if (!property)
        return res
          .status(404)
          .json({ error: "Listing not found in your account." });
      const choices = [
        "available",
        "paused",
        property.purpose === "rent" ? "rented" : "sold",
      ];
      if (!choices.includes(req.body.availability))
        return res
          .status(400)
          .json({ error: "Choose a valid availability status." });
      property.availability = req.body.availability;
      property.updatedAt = new Date().toISOString();
      await persist();
      res.json({ property });
    },
  );
  app.put("/api/properties/:id", requireAuth, async (req, res) => {
    const property = db.properties.find(
      (p) => p.id === req.params.id && p.ownerId === req.user.id,
    );
    if (!property)
      return res
        .status(404)
        .json({ error: "Listing not found in your account." });
    let values;
    try {
      values = listingValues(req.body);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    Object.assign(property, values, {
      publicationStatus: db.site.moderation.requireApproval
        ? "draft"
        : property.publicationStatus || "published",
      badge: values.purpose === "rent" ? "For rent" : "Owner listing",
      updatedAt: new Date().toISOString(),
    });
    await persist();
    res.json({ property });
  });
  app.delete("/api/properties/:id", requireAuth, async (req, res) => {
    const property = db.properties.find(
      (p) => p.id === req.params.id && p.ownerId === req.user.id,
    );
    if (!property)
      return res
        .status(404)
        .json({ error: "Listing not found in your account." });
    db.properties = db.properties.filter((p) => p.id !== property.id);
    for (const u of db.users)
      u.saved = u.saved.filter((id) => id !== property.id);
    db.site.home.banners = db.site.home.banners.filter(
      (b) => b.propertyId !== property.id,
    );
    db.siteRevision++;
    await persist();
    res.json({ success: true });
  });
};
