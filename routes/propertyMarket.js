const { createHash, randomBytes } = require("node:crypto");
const {
  realInventory,
  marketInsights,
  dayInIndia,
} = require("../services/marketData");
const { filterProperties } = require("../utils/search");
const searchPreferences = require("../services/searchPreferences");

module.exports = function registerPropertyMarket(
  app,
  { db, persist, allProperties, rateLimit },
) {
  const dedupe = new Map(),
    salt = randomBytes(24).toString("hex");
  app.get("/api/properties/:id/market", async (req, res) => {
    const property = allProperties().find((p) => p.id === req.params.id);
    if (!property)
      return res.status(404).json({ error: "Property not found." });
    if (
      db.marketSnapshotDay !== dayInIndia() ||
      !Array.isArray(db.priceTrendHistory)
    )
      await persist();
    res.json({
      ...marketInsights(db, property),
      propertyTitle: property.title,
      brochureAvailable: Boolean(property.brochureUrl),
    });
  });
  app.post("/api/market/searches", rateLimit(40, 60000), async (req, res) => {
    let filters;
    try {
      filters = searchPreferences(req.body?.filters);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
    // Never retain the submitted text, device coordinates or network identifiers.
    const inventory = filterProperties(realInventory(db), filters);
    const keys = [
      ...new Set(
        inventory
          .filter((p) => p.city && p.locality && p.type)
          .map((p) => JSON.stringify([p.city, p.locality, p.type])),
      ),
    ];
    if (!keys.length) return res.json({ recorded: false });
    const hash = createHash("sha256")
      .update(
        `${salt}:${req.ip}:${JSON.stringify(Object.entries(filters).sort())}`,
      )
      .digest("hex");
    const now = Date.now();
    for (const [key, until] of dedupe) if (until <= now) dedupe.delete(key);
    if (dedupe.has(hash)) return res.json({ recorded: false });
    if (dedupe.size >= 20000)
      return res.status(429).json({
        error: "Search activity is busy. Search results remain available.",
      });
    dedupe.set(hash, now + 15 * 60000);
    const day = dayInIndia(),
      cutoff = dayInIndia(new Date(now - 30 * 86400000));
    db.marketSearches = (db.marketSearches || []).filter(
      (s) => s.day >= cutoff,
    );
    for (const key of keys.slice(0, 500)) {
      const [city, locality, type] = JSON.parse(key);
      const row = db.marketSearches.find(
        (s) =>
          s.day === day &&
          s.city === city &&
          s.locality === locality &&
          s.type === type,
      );
      if (row) row.count++;
      else if (db.marketSearches.length < 50000)
        db.marketSearches.push({ day, city, locality, type, count: 1 });
    }
    await persist();
    res.status(201).json({ recorded: true });
  });
};
