const fs = require("node:fs");
const path = require("node:path");

function validateProfile(input, uploadsDir) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Enter valid public profile details.");
  const profile = {};
  for (const [key, limit] of Object.entries({
    companyName: 120,
    phone: 30,
    address: 250,
    about: 2000,
    photoUrl: 2000,
    reraNumber: 100,
  })) {
    const entry = input[key] ?? "";
    if (typeof entry !== "string" || entry.trim().length > limit)
      throw new Error(`Enter valid ${key} up to ${limit} characters.`);
    profile[key] = entry.trim();
  }
  if (
    profile.phone &&
    (!/^\+?[\d(). -]+$/.test(profile.phone) ||
      !/^\d{7,15}$/.test(profile.phone.replace(/\D/g, "")))
  )
    throw new Error("Enter a valid public phone number.");
  if (profile.photoUrl) {
    let valid =
      /^\/uploads\/[a-f0-9-]{36}\.(jpg|png|webp)$/.test(profile.photoUrl) &&
      fs.existsSync(path.join(uploadsDir, path.basename(profile.photoUrl)));
    try {
      const url = new URL(profile.photoUrl);
      valid ||= url.protocol === "https:" && !url.username && !url.password;
    } catch {}
    if (!valid)
      throw new Error("Upload a profile photo or use an HTTPS image URL.");
  }
  return profile;
}

function publicAdvertiser(property, owner, visibleProperties, labels) {
  const profile = owner?.publicProfile || {};
  const owned = visibleProperties.filter(
    (entry) => !entry.sample && entry.ownerId === property.ownerId,
  );
  return {
    id: property.ownerId,
    name:
      owner?.id === "environment-admin"
        ? property.listingContact?.name || "DealBhaiya"
        : owner?.name || property.listingContact?.name || "Property advertiser",
    accountType: owner?.accountType || null,
    role: labels.get(owner?.accountType) || property.postedBy || "Owner",
    companyName: profile.companyName || "",
    photoUrl: profile.photoUrl || "",
    address: profile.address || "",
    about: profile.about || "",
    reraNumber: profile.reraNumber || "",
    phone: property.listingContact?.phone || profile.phone || "",
    propertyCount: owned.length,
    localities: [
      ...new Set(
        owned.map((entry) =>
          [entry.locality, entry.city].filter(Boolean).join(", "),
        ),
      ),
    ].filter(Boolean),
  };
}
module.exports = { validateProfile, publicAdvertiser };
