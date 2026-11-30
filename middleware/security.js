const express = require("express");
const createCors = require("./cors");

const isAdminApi = (path) => /^\/admin(?:\/|$)/i.test(path);

module.exports = function installSecurity(
  app,
  { db, readSession, site },
  waitForWrites,
) {
  const cors = createCors({ site });
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "SAMEORIGIN",
    });
    next();
  });
  app.use((req, res, next) => {
    if (/^\/(api|uploads)(?:\/|$)/i.test(req.path)) return cors(req, res, next);
    next();
  });
  app.use(express.json({ limit: "1mb" }));
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  if (waitForWrites) app.use("/api", waitForWrites);
  app.use("/api", (req, _res, next) => {
    const admin = isAdminApi(req.path);
    const session = readSession(req.headers.cookie, admin);
    if (session) {
      req.user = db.users.find(
        (user) =>
          user.id === session.sub &&
          user.status !== "blocked" &&
          (admin ? user.role === "admin" : user.id !== "environment-admin") &&
          (user.sessionVersion || 0) === (session.ver || 0),
      );
    }
    next();
  });
};
