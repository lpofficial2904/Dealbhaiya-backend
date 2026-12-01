const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  accountType: u.accountType || null,
  saved: u.saved || [],
  role: u.role || "user",
  status: u.status || "active",
  publicProfile: u.publicProfile || {},
});
const clean = (value, max = 100) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";
const emailValid = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

module.exports = { publicUser, clean, emailValid };
