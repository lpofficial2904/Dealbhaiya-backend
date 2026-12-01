const { publicSite } = require("../services/siteContent");

module.exports = function registerSiteRoutes(
  app,
  { db, allProperties, localPreview, storageMode, liveUpdates },
) {
  app.get("/api/site/events", (req, res) => liveUpdates.connect(req, res));
  app.get("/api/health", (_req, res) => {
    if (localPreview) res.set("x-dealbhaiya-preview-pid", String(process.pid));
    res.json({ status: "ok", storage: storageMode });
  });
  app.get("/api/site", (_req, res) =>
    res.json({
      site: publicSite(db.site, allProperties()),
      revision: db.siteRevision,
    }),
  );
};
