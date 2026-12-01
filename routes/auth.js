const bcrypt = require("bcryptjs");
const { randomUUID } = require("node:crypto");
const { clean, emailValid, publicUser } = require("../utils/values");
const accountTypeLabels = require("../services/accountTypes");
const { validateProfile } = require("../services/advertiserProfile");

module.exports = function registerAuthRoutes(
  app,
  { db, persist, rateLimit, signIn, signOut, uploadsDir },
) {
  app.get("/api/auth/me", (req, res) =>
    res.json({ user: req.user ? publicUser(req.user) : null }),
  );
  app.post(
    "/api/auth/register",
    rateLimit(10, 15 * 60 * 1000),
    async (req, res, next) => {
      try {
        const accountType = req.body?.accountType;
        if (!accountTypeLabels.has(accountType))
          return res
            .status(400)
            .json({ error: "Choose Owner, Dealer / Builder or Buyer." });
        const name = clean(req.body.name, 80),
          email = clean(req.body.email, 254).toLowerCase(),
          password = req.body.password;
        if (
          name.length < 2 ||
          !emailValid(email) ||
          typeof password !== "string" ||
          password.length < 8 ||
          Buffer.byteLength(password, "utf8") > 72
        )
          return res.status(400).json({
            error: "Enter a name, valid email and password of 8–72 bytes.",
          });
        if (db.users.some((u) => u.email === email))
          return res.status(409).json({
            error: "An account with this email already exists. Please login.",
          });
        let publicProfile;
        try {
          publicProfile = validateProfile(
            { phone: req.body.publicPhone || "" },
            uploadsDir,
          );
        } catch (error) {
          return res.status(400).json({ error: error.message });
        }
        const passwordHash = await bcrypt.hash(password, 12);
        if (db.users.some((u) => u.email === email))
          return res
            .status(409)
            .json({ error: "An account with this email already exists." });
        const user = {
          id: randomUUID(),
          name,
          email,
          passwordHash,
          publicProfile,
          saved: [],
          accountType,
          role: "user",
          status: "active",
          createdAt: new Date().toISOString(),
        };
        db.users.push(user);
        db.signupRecords ||= [];
        db.signupRecords.push({
          id: randomUUID(),
          userId: user.id,
          accountType,
          name,
          email,
          createdAt: user.createdAt,
          source: "signup",
        });
        await persist();
        res.json({
          user: publicUser(user),
          message: "Account created successfully. Please log in to continue.",
        });
      } catch (err) {
        next(err);
      }
    },
  );
  app.post(
    "/api/auth/login",
    rateLimit(20, 15 * 60 * 1000),
    async (req, res, next) => {
      try {
        const accountType = req.body?.accountType;
        if (!accountTypeLabels.has(accountType))
          return res
            .status(400)
            .json({ error: "Choose Owner, Dealer / Builder or Buyer." });
        const email = clean(req.body.email, 254).toLowerCase(),
          password = req.body.password;
        const user = db.users.find(
          (u) => u.email === email && u.id !== "environment-admin",
        );
        const passwordHash = user?.passwordHash;
        if (
          !passwordHash ||
          typeof password !== "string" ||
          Buffer.byteLength(password) > 72 ||
          !(await bcrypt.compare(password, passwordHash)) ||
          user.passwordHash !== passwordHash
        )
          return res.status(401).json({
            error: "Email or password is incorrect. New user? Sign up first.",
          });
        if (user.status === "blocked")
          return res.status(403).json({
            error: "This account is disabled. Contact the site administrator.",
          });
        if (user.accountType && user.accountType !== accountType) {
          const label = accountTypeLabels.get(user.accountType);
          return res
            .status(403)
            .json({ error: `Please use the ${label} login for this account.` });
        }
        if (!user.accountType) {
          user.accountType = accountType;
        }
        user.lastLoginAt = new Date().toISOString();
        db.loginRecords ||= [];
        db.loginRecords.push({
          id: randomUUID(),
          userId: user.id,
          accountType: user.accountType,
          audience: "website",
          createdAt: user.lastLoginAt,
          success: true,
          source: "login",
        });
        await persist();
        signIn(res, user);
      } catch (err) {
        next(err);
      }
    },
  );
  app.post("/api/auth/logout", (_req, res) => signOut(res));
};
