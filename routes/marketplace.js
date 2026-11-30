const { randomUUID } = require("node:crypto");
const { clean } = require("../utils/values");
const { filterProperties } = require("../utils/search");
const searchPreferences = require("../services/searchPreferences");

module.exports = function registerMarketplaceRoutes(
  app,
  { db, allProperties, requireAuth, persist, rateLimit },
) {
  app.get("/api/account/searches", requireAuth, (req, res) => {
    const inventory = allProperties().filter((p) => !p.sample);
    const searches = (req.user.searches || []).map((search) => {
      const matches = filterProperties(inventory, search.filters);
      return {
        ...search,
        matchCount: matches.length,
        newCount: matches.filter(
          (p) =>
            (p.createdAt || "") > (search.lastViewedAt || search.createdAt),
        ).length,
        matches: matches.slice(0, 6).map((p) => ({
          id: p.id,
          title: p.title,
          price: p.price,
          purpose: p.purpose,
          locality: p.locality,
          city: p.city,
        })),
      };
    });
    res.json({ searches });
  });
  app.post(
    "/api/account/searches",
    requireAuth,
    rateLimit(40, 3600000),
    async (req, res) => {
      let filters;
      try {
        filters = searchPreferences(req.body.filters);
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
      const name = clean(req.body.name, 80);
      if (name.length < 2)
        return res
          .status(400)
          .json({ error: "Give this search a name of at least 2 characters." });
      req.user.searches ||= [];
      const canonical = (f) =>
        JSON.stringify(
          Object.entries(f).sort(([a], [b]) => a.localeCompare(b)),
        );
      if (
        req.user.searches.some(
          (s) => canonical(s.filters) === canonical(filters),
        )
      )
        return res
          .status(409)
          .json({ error: "This search is already saved in your account." });
      if (req.user.searches.length >= 20)
        return res.status(400).json({
          error: "You can save up to 20 searches. Remove an old search first.",
        });
      const search = {
        id: randomUUID(),
        name,
        filters,
        createdAt: new Date().toISOString(),
      };
      req.user.searches.push(search);
      await persist();
      res.status(201).json({ search });
    },
  );
  app.patch("/api/account/searches/:id", requireAuth, async (req, res) => {
    const search = req.user.searches?.find((s) => s.id === req.params.id);
    if (!search)
      return res.status(404).json({ error: "Saved search not found." });
    search.lastViewedAt = new Date().toISOString();
    await persist();
    res.json({ search });
  });
  app.delete("/api/account/searches/:id", requireAuth, async (req, res) => {
    if (!req.user.searches?.some((s) => s.id === req.params.id))
      return res.status(404).json({ error: "Saved search not found." });
    req.user.searches = req.user.searches.filter((s) => s.id !== req.params.id);
    await persist();
    res.json({ success: true });
  });
  app.patch("/api/enquiries/:id", requireAuth, async (req, res) => {
    const enquiry = db.enquiries.find(
      (e) =>
        e.id === req.params.id &&
        (e.ownerId === req.user.id || e.senderId === req.user.id),
    );
    if (!enquiry)
      return res
        .status(404)
        .json({ error: "Enquiry not found in your account." });
    const owner = enquiry.ownerId === req.user.id;
    const next = req.body.status;
    if (enquiry.kind === "visit") {
      const transitions = {
        requested: owner ? ["confirmed", "declined"] : ["cancelled"],
        confirmed: owner ? ["completed", "cancelled"] : ["cancelled"],
      };
      if (!(transitions[enquiry.status] || []).includes(next))
        return res
          .status(400)
          .json({ error: "This visit status cannot be changed that way." });
    } else if (!owner || !["new", "contacted", "closed"].includes(next)) {
      return res
        .status(403)
        .json({ error: "Only the listing owner can update this enquiry." });
    }
    enquiry.status = next;
    enquiry.updatedAt = new Date().toISOString();
    await persist();
    const { adminNote, ...entry } = enquiry;
    res.json({ enquiry: entry });
  });
};
