const fs = require("node:fs");
const path = require("node:path");
const jwt = require("jsonwebtoken");
const { randomBytes } = require("node:crypto");
const { publicUser } = require("../utils/values");

module.exports = function createSession({ dataDir, site, localPreview }) {
  const secretPath = path.join(dataDir, ".session-secret");
  const configuredSecret = localPreview ? undefined : process.env.JWT_SECRET;
  if (!configuredSecret && !fs.existsSync(secretPath))
    fs.writeFileSync(secretPath, randomBytes(48).toString("hex"));
  const secret = configuredSecret || fs.readFileSync(secretPath, "utf8").trim();
  const websiteCookie = "db_session";
  const adminCookie = "db_admin_session";
  const cookieOptions = {
    httpOnly: true,
    sameSite: "lax",
    secure: new URL(site).protocol === "https:",
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
  const adminCookieOptions = {
    ...cookieOptions,
    secure: new URL(process.env.ADMIN_URL || site).protocol === "https:",
    path: "/api/admin",
  };
  const requireAuth = (req, res, next) =>
    req.user
      ? next()
      : res.status(401).json({ error: "Please login to continue." });
  const requireAdmin = (req, res, next) =>
    req.user?.role === "admin"
      ? next()
      : res.status(401).json({ error: "Sign in to the Admin panel first." });

  function signIn(res, user, admin = false) {
    res.cookie(
      admin ? adminCookie : websiteCookie,
      jwt.sign({ ver: user.sessionVersion || 0 }, secret, {
        audience: admin ? "admin" : "website",
        subject: user.id,
        expiresIn: "7d",
        algorithm: "HS256",
      }),
      admin ? adminCookieOptions : cookieOptions,
    );
    res.json({ user: publicUser(user) });
  }

  function signOut(res, admin = false) {
    const { maxAge, ...options } = admin ? adminCookieOptions : cookieOptions;
    res.clearCookie(admin ? adminCookie : websiteCookie, options);
    res.json({ success: true });
  }

  function readSession(cookieHeader, admin) {
    const prefix = `${admin ? adminCookie : websiteCookie}=`;
    const token = cookieHeader
      ?.split(";")
      .map((cookie) => cookie.trim())
      .find((cookie) => cookie.startsWith(prefix))
      ?.slice(prefix.length);
    if (!token) return;
    try {
      return jwt.verify(token, secret, {
        algorithms: ["HS256"],
        audience: admin ? "admin" : "website",
      });
    } catch {
      return undefined;
    }
  }

  return { requireAuth, requireAdmin, signIn, signOut, readSession };
};
