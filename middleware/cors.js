const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const allowedHeaders = ["Content-Type", "Authorization"];
const localWebsiteOrigins = ["http://localhost:5173", "http://127.0.0.1:5173"];
const localAdminOrigins = ["http://localhost:5174", "http://127.0.0.1:5174"];

function originList(value = "") {
  return value
    .split(",")
    .map((item) => item.trim().replace(/\/$/, ""))
    .filter(Boolean);
}

module.exports = function createCors({ site }) {
  const adminOrigins = new Set([
    ...localAdminOrigins,
    ...originList(process.env.ADMIN_URL),
    ...originList(process.env.ADMIN_CORS_ORIGINS),
  ]);
  const websiteOrigins = new Set([
    ...localWebsiteOrigins,
    ...adminOrigins,
    site,
    ...originList(process.env.FRONTEND_URL),
    ...originList(process.env.CORS_ORIGINS),
  ]);

  return function cors(req, res, next) {
    const origin = req.headers.origin;
    const adminRequest = /^\/api\/admin(?:\/|$)/i.test(req.path);
    const allowed = adminRequest ? adminOrigins : websiteOrigins;
    res.vary("Origin");
    if (origin && !allowed.has(origin)) {
      return res.status(403).json({ error: "This origin is not allowed." });
    }
    if (origin) {
      res.set({
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Expose-Headers": "Content-Disposition",
      });
    }
    if (req.method === "OPTIONS") {
      const method = req.headers["access-control-request-method"];
      const headers = originList(req.headers["access-control-request-headers"]);
      if (
        (method && !methods.includes(method)) ||
        headers.some(
          (header) =>
            !allowedHeaders.some(
              (allowed) => allowed.toLowerCase() === header.toLowerCase(),
            ),
        )
      ) {
        return res
          .status(403)
          .json({ error: "This CORS request is not allowed." });
      }
      res.set({
        "Access-Control-Allow-Methods": methods.join(", "),
        "Access-Control-Allow-Headers": allowedHeaders.join(", "),
        "Access-Control-Max-Age": "600",
      });
      return res.sendStatus(204);
    }
    // Browser writes with no trusted Origin must never bypass CSRF protection.
    if (
      !origin &&
      !["GET", "HEAD"].includes(req.method) &&
      req.headers["sec-fetch-site"] === "cross-site"
    ) {
      return res.status(403).json({ error: "Cross-site request blocked." });
    }
    next();
  };
};
