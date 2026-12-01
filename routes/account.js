const { randomUUID } = require("node:crypto");
const { clean, emailValid } = require("../utils/values");
const searchPreferences = require("../services/searchPreferences");
const { validateProfile } = require("../services/advertiserProfile");
const { publicUser } = require("../utils/values");

module.exports = function registerAccountRoutes(
  app,
  { db, persist, allProperties, requireAuth, rateLimit, uploadsDir },
) {
  app.get("/api/account/profile", requireAuth, (req, res) =>
    res.json({ user: publicUser(req.user) }),
  );
  app.put("/api/account/profile", requireAuth, async (req, res) => {
    let profile;
    const name = clean(req.body?.name ?? req.user.name, 80);
    try {
      if (name.length < 2) throw new Error("Enter your full name.");
      profile = validateProfile(req.body?.publicProfile, uploadsDir);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    req.user.name = name;
    req.user.publicProfile = profile;
    await persist();
    res.json({ user: publicUser(req.user) });
  });
  app.post(
    "/api/account/activity",
    requireAuth,
    rateLimit(120, 60 * 1000),
    async (req, res) => {
      const createdAt = new Date().toISOString();
      if (req.body?.kind === "view") {
        const property = allProperties().find(
          (item) => item.id === req.body.propertyId,
        );
        if (!property)
          return res.status(404).json({ error: "Property not found." });
        const previous = req.user.recentViews || [];
        if (
          previous[0]?.propertyId === property.id &&
          Date.now() - Date.parse(previous[0].createdAt) < 60000
        )
          return res.json({ success: true });
        req.user.recentViews = [
          { propertyId: property.id, createdAt },
          ...previous.filter((item) => item.propertyId !== property.id),
        ].slice(0, 12);
      } else if (req.body?.kind === "search") {
        let filters;
        try {
          const input = req.body.filters;
          const nearby = input?.nearby === "true";
          filters = searchPreferences(
            nearby ? { ...input, nearby: undefined } : input,
          );
          if (nearby) {
            filters.nearby = "true";
            const radius = Number(input.radius || 10);
            if (![5, 10, 25, 50, 100].includes(radius))
              throw new Error("Choose a valid nearby search radius.");
            filters.radius = String(radius);
          }
        } catch (error) {
          return res.status(400).json({ error: error.message });
        }
        if (!Object.keys(filters).length) return res.json({ success: true });
        const url = `/properties?${new URLSearchParams(Object.entries(filters).sort(([a], [b]) => a.localeCompare(b)))}`;
        const previous = req.user.recentSearches || [];
        if (
          previous[0]?.url === url &&
          Date.now() - Date.parse(previous[0].createdAt) < 60000
        )
          return res.json({ success: true });
        req.user.recentSearches = [
          { url, filters, createdAt },
          ...previous.filter((item) => item.url !== url),
        ].slice(0, 20);
      } else
        return res
          .status(400)
          .json({ error: "Choose search or view activity." });
      await persist();
      res.json({ success: true });
    },
  );
  app.put("/api/saved", requireAuth, async (req, res) => {
    if (!Array.isArray(req.body.saved) || req.body.saved.length > 500)
      return res.status(400).json({ error: "Invalid shortlist." });
    const ids = new Set(allProperties().map((p) => p.id));
    req.user.saved = [
      ...new Set(
        req.body.saved.filter((x) => typeof x === "string" && ids.has(x)),
      ),
    ];
    await persist();
    res.json({ saved: req.user.saved });
  });
  app.post(
    "/api/enquiries",
    requireAuth,
    rateLimit(20, 60 * 60 * 1000),
    async (req, res) => {
      const property = allProperties().find(
        (p) => p.id === req.body.propertyId && !p.sample,
      );
      if (!property)
        return res.status(404).json({
          error: "This property is unavailable or is a sample listing.",
        });
      if (property.ownerId === req.user.id)
        return res
          .status(400)
          .json({ error: "You cannot enquire on your own listing." });
      const name = clean(req.body.name, 80),
        email = clean(req.body.email, 254),
        phone = clean(req.body.phone, 10),
        message = clean(req.body.message, 1000);
      if (
        name.length < 2 ||
        !emailValid(email) ||
        !/^[6-9][0-9]{9}$/.test(phone) ||
        message.length < 5
      )
        return res.status(400).json({
          error:
            "Enter your name, valid email, 10-digit Indian mobile number and a message.",
        });
      const enquiry = {
        id: randomUUID(),
        propertyId: property.id,
        propertyTitle: property.title,
        ownerId: property.ownerId,
        senderId: req.user.id,
        name,
        email,
        phone,
        message,
        createdAt: new Date().toISOString(),
      };
      if (
        req.body.kind != null &&
        !["enquiry", "visit"].includes(req.body.kind)
      )
        return res.status(400).json({ error: "Choose a valid enquiry type." });
      if (req.body.kind === "visit") {
        const date = clean(req.body.visitDate, 10);
        const slot = clean(req.body.visitSlot, 30);
        const visitTime = Date.parse(`${date}T23:59:59+05:30`);
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !Number.isFinite(visitTime) ||
          new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date ||
          visitTime < Date.now() ||
          visitTime > Date.now() + 31 * 86400000 ||
          ![
            "Morning (9am–12pm)",
            "Afternoon (12pm–4pm)",
            "Evening (4pm–7pm)",
          ].includes(slot)
        )
          return res.status(400).json({
            error:
              "Choose a visit date in the next 30 days and a valid time slot (India time).",
          });
        if (
          db.enquiries.some(
            (e) =>
              e.propertyId === property.id &&
              e.senderId === req.user.id &&
              e.kind === "visit" &&
              ["requested", "confirmed"].includes(e.status),
          )
        )
          return res.status(409).json({
            error:
              "You already have an active visit request for this property. Manage it in your account.",
          });
        Object.assign(enquiry, {
          kind: "visit",
          visitDate: date,
          visitSlot: slot,
          status: "requested",
        });
      } else {
        Object.assign(enquiry, { kind: "enquiry", status: "new" });
      }
      db.enquiries.push(enquiry);
      await persist();
      res.status(201).json({ success: true });
    },
  );
  app.get("/api/account", requireAuth, (req, res) =>
    res.json({
      properties: db.properties.filter((p) => p.ownerId === req.user.id),
      recentSearches: req.user.recentSearches || [],
      recentViews: (req.user.recentViews || []).flatMap((entry) => {
        const property = allProperties().find(
          (item) => item.id === entry.propertyId,
        );
        return property
          ? [
              {
                property: {
                  id: property.id,
                  title: property.title,
                  image: property.image,
                  locality: property.locality,
                  city: property.city,
                  price: property.price,
                  purpose: property.purpose,
                },
                createdAt: entry.createdAt,
              },
            ]
          : [];
      }),
      received: db.enquiries
        .filter((e) => e.ownerId === req.user.id)
        .map(({ adminNote, ...entry }) => entry),
      sent: db.enquiries
        .filter((e) => e.senderId === req.user.id)
        .map(({ adminNote, ...entry }) => entry),
    }),
  );
};
