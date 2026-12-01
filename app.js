const express = require("express");
const createRuntimeConfig = require("./config/runtime");
const createStore = require("./services/store");
const createSession = require("./services/session");
const validateListing = require("./services/validateListing");
const installSecurity = require("./middleware/security");
const createRateLimiter = require("./middleware/rateLimit");
const errorHandler = require("./middleware/errorHandler");
const registerSiteRoutes = require("./routes/site");
const registerAuthRoutes = require("./routes/auth");
const registerPropertyRoutes = require("./routes/properties");
const registerUploadRoutes = require("./routes/uploads");
const registerAccountRoutes = require("./routes/account");
const registerMarketplaceRoutes = require("./routes/marketplace");
const registerLocalityRoutes = require("./routes/localities");
const registerPropertyTools = require("./routes/propertyTools");
const registerSearchAssistant = require("./routes/searchAssistant");
const registerPropertyMarket = require("./routes/propertyMarket");
const registerBrochures = require("./routes/brochures");
const registerWebsiteRoutes = require("./routes/website");
const adminRoutes = require("./routes/admin");
const configureAdminAuth = require("./services/adminAuth");
const { publicUser } = require("./utils/values");

module.exports = function createApp(config = createRuntimeConfig(), mongo) {
  const app = express();
  const store = createStore(config, mongo);
  const session = createSession(config);
  const rateLimit = createRateLimiter();
  const listingValues = (body) => validateListing(body, store);
  const context = {
    ...config,
    storageMode: mongo
      ? "mongodb"
      : config.localPreview
        ? "local-preview"
        : "local-json",
    ...store,
    ...session,
    rateLimit,
    listingValues,
    publicUser,
    readDatabaseStatus: mongo?.readStatus,
  };
  app.locals.storageMode = context.storageMode;

  app.disable("x-powered-by");
  installSecurity(app, context, mongo?.waitForWrites);
  registerSiteRoutes(app, context);
  configureAdminAuth({ app, ...context });
  registerAuthRoutes(app, context);
  registerPropertyRoutes(app, context);
  registerUploadRoutes(app, context);
  registerAccountRoutes(app, context);
  registerMarketplaceRoutes(app, context);
  registerLocalityRoutes(app, context);
  registerPropertyTools(app, context);
  registerSearchAssistant(app, context);
  registerPropertyMarket(app, context);
  registerBrochures(app, context);
  app.use("/api/admin", adminRoutes(context));
  app.use("/api", (_req, res) =>
    res.status(404).json({ error: "API endpoint not found." }),
  );
  registerWebsiteRoutes(app, context);
  app.use(errorHandler);

  // Admin credentials can change data during setup. Persist before listening.
  const ready = store.persist();
  return { app, config, ready };
};
