const express = require("express");

const isAdminApi = (path) => /^\/admin(?:\/|$)/i.test(path);

module.exports = function installSecurity(
  app,
  { db, readSession, site },
  waitForWrites,
) {
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "SAMEORIGIN",
    });
    next();
  });
  app.use(express.json({ limit: "1mb" }));
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const origin = req.headers.origin;
    const adminOrigin = process.env.ADMIN_URL || "http://localhost:5174";
    const allowed = new Set(
      isAdminApi(req.path)
        ? [
            adminOrigin,
            ...(adminOrigin === "http://localhost:5174"
              ? ["http://127.0.0.1:5174"]
              : []),
          ]
        : [
            site,
            process.env.FRONTEND_URL || "http://localhost:5173",
            adminOrigin,
            "http://127.0.0.1:5173",
            "http://127.0.0.1:5174",
          ],
    );
    if (origin && !allowed.has(origin))
      return res.status(403).json({ error: "This origin is not allowed." });
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.headers["sec-fetch-site"] === "cross-site"
    )
      return res.status(403).json({ error: "Cross-site request blocked." });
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
