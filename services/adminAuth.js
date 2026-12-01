const fs = require("node:fs");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const dotenv = require("dotenv");
const { randomUUID } = require("node:crypto");
const { clean, publicUser } = require("../utils/values");

module.exports = function configureAdminAuth({
  db,
  app,
  rateLimit,
  signIn,
  signOut,
  persist,
}) {
  const file = process.env.ADMIN_ENV_FILE || path.resolve(__dirname, "../.env");
  const settings = fs.existsSync(file)
    ? dotenv.parse(fs.readFileSync(file))
    : {};
  const username = process.env.ADMIN_ENV_FILE
    ? settings.ADMIN_USERNAME
    : process.env.ADMIN_USERNAME || settings.ADMIN_USERNAME;
  const password = process.env.ADMIN_ENV_FILE
    ? settings.ADMIN_PASSWORD
    : process.env.ADMIN_PASSWORD || settings.ADMIN_PASSWORD;
  let user = db.users.find((entry) => entry.id === "environment-admin");
  const configured =
    typeof username === "string" &&
    username.trim() &&
    typeof password === "string" &&
    password.length >= 8 &&
    Buffer.byteLength(password) <= 72;

  if (configured) {
    if (!user) {
      user = {
        id: "environment-admin",
        name: "Administrator",
        email: "admin@dealbhaiya.local",
        saved: [],
        createdAt: new Date().toISOString(),
      };
      db.users.push(user);
    }
    if (
      user.username !== username ||
      !bcrypt.compareSync(password, user.passwordHash || "") ||
      user.role !== "admin" ||
      user.status !== "active"
    ) {
      user.username = username;
      user.passwordHash = bcrypt.hashSync(password, 12);
      user.role = "admin";
      user.status = "active";
      user.sessionVersion = (user.sessionVersion || 0) + 1;
    }
  } else if (user && user.status !== "blocked") {
    user.status = "blocked";
    user.sessionVersion = (user.sessionVersion || 0) + 1;
  }

  app.post(
    "/api/admin/auth/login",
    rateLimit(20, 15 * 60 * 1000),
    async (req, res, next) => {
      try {
        const login = clean(req.body?.username, 254);
        const supplied = req.body?.password;
        const account =
          configured && login === username
            ? user
            : db.users.find(
                (entry) =>
                  entry.id !== "environment-admin" &&
                  entry.email === login.toLowerCase() &&
                  entry.role === "admin",
              );
        const passwordHash = account?.passwordHash;
        if (
          !passwordHash ||
          typeof supplied !== "string" ||
          Buffer.byteLength(supplied) > 72 ||
          !(await bcrypt.compare(supplied, passwordHash)) ||
          account.passwordHash !== passwordHash ||
          account.status !== "active" ||
          account.role !== "admin"
        ) {
          return res
            .status(401)
            .json({ error: "Username or password is incorrect." });
        }
        account.lastLoginAt = new Date().toISOString();
        db.loginRecords ||= [];
        db.loginRecords.push({
          id: randomUUID(),
          userId: account.id,
          accountType: account.accountType || null,
          audience: "admin",
          createdAt: account.lastLoginAt,
          success: true,
          source: "login",
        });
        await persist();
        signIn(res, account, true);
      } catch (error) {
        next(error);
      }
    },
  );
  app.get("/api/admin/auth/me", (req, res) =>
    res.json({ user: req.user ? publicUser(req.user) : null }),
  );
  app.post("/api/admin/auth/logout", (_req, res) => signOut(res, true));
};
