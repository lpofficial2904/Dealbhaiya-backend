const resolveDataDir = require("./storage");

module.exports = function createRuntimeConfig() {
  const port = Number(process.env.PORT || 5000);
  const site = (process.env.SITE_URL || `http://localhost:${port}`).replace(
    /\/$/,
    "",
  );
  const dataDir = resolveDataDir();
  return {
    port,
    site,
    dataDir,
    mongoUri: process.env.MONGODB_URI?.trim(),
    mongoDb: process.env.MONGODB_DB?.trim() || "dealbhaiya",
  };
};
