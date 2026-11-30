const { randomUUID } = require("node:crypto");
const { clean } = require("../utils/values");

const checklistKeys = [
  "ownership",
  "documents",
  "visit",
  "condition",
  "charges",
  "utilities",
  "agreement",
];
function validAmount(value) {
  return (
    (typeof value === "number" || typeof value === "string") &&
    String(value).trim() !== "" &&
    Number.isFinite(Number(value)) &&
    Number(value) > 0 &&
    Number(value) <= 100000000000
  );
}
function offerState(offer) {
  return offer.status === "open" && Date.parse(offer.expiresAt) <= Date.now()
    ? "expired"
    : offer.status;
}

module.exports = function registerPropertyTools(
  app,
  { db, allProperties, requireAuth, persist, rateLimit },
) {
  app.get("/api/account/preferences", requireAuth, (req, res) =>
    res.json({ preferences: req.user.preferences || null }),
  );
  app.put("/api/account/preferences", requireAuth, async (req, res) => {
    const b = req.body;
    if (
      !b ||
      !["buy", "rent"].includes(b.purpose) ||
      !validAmount(b.budget) ||
      typeof b.city !== "string" ||
      b.city.length > 80 ||
      (b.bhk !== "" &&
        (!["number", "string"].includes(typeof b.bhk) ||
          !Number.isInteger(Number(b.bhk)) ||
          Number(b.bhk) < 0 ||
          Number(b.bhk) > 6)) ||
      (b.minArea !== "" &&
        (!["number", "string"].includes(typeof b.minArea) ||
          !Number.isFinite(Number(b.minArea)) ||
          Number(b.minArea) < 0 ||
          Number(b.minArea) > 10000000)) ||
      !Array.isArray(b.amenities) ||
      b.amenities.length > 15 ||
      b.amenities.some(
        (a) => typeof a !== "string" || !a.trim() || a.length > 60,
      )
    )
      return res.status(400).json({
        error:
          "Choose buy or rent, a positive budget and valid property preferences.",
      });
    req.user.preferences = {
      purpose: b.purpose,
      budget: Number(b.budget),
      city: clean(b.city, 80),
      bhk: b.bhk === "" ? "" : Number(b.bhk),
      minArea: b.minArea === "" ? "" : Number(b.minArea),
      amenities: [...new Set(b.amenities.map((a) => a.trim()))],
      updatedAt: new Date().toISOString(),
    };
    await persist();
    res.json({ preferences: req.user.preferences });
  });
  app.get("/api/account/property-notes/:id", requireAuth, (req, res) => {
    const note = req.user.propertyNotes?.find(
      (n) => n.propertyId === req.params.id,
    );
    if (!note && !allProperties().some((p) => p.id === req.params.id))
      return res.status(404).json({ error: "Property not found." });
    res.json({
      note: note || {
        propertyId: req.params.id,
        checked: [],
        notes: "",
        revision: 0,
      },
    });
  });
  app.put("/api/account/property-notes/:id", requireAuth, async (req, res) => {
    req.user.propertyNotes ||= [];
    let note = req.user.propertyNotes.find(
      (n) => n.propertyId === req.params.id,
    );
    if (!note && !allProperties().some((p) => p.id === req.params.id))
      return res.status(404).json({ error: "Property not found." });
    const { checked, notes, revision } = req.body;
    if (
      !Array.isArray(checked) ||
      checked.length > checklistKeys.length ||
      checked.some((v) => !checklistKeys.includes(v)) ||
      typeof notes !== "string" ||
      notes.length > 3000 ||
      !Number.isInteger(revision) ||
      revision < 0
    )
      return res.status(400).json({
        error:
          "Use valid checklist items and keep private notes under 3,000 characters.",
      });
    if (revision !== (note?.revision || 0))
      return res.status(409).json({
        error:
          "Your notes changed in another session. Reload notes before saving.",
      });
    if (!note) {
      if (req.user.propertyNotes.length >= 200)
        return res
          .status(400)
          .json({ error: "You can keep notes for up to 200 properties." });
      note = { propertyId: req.params.id };
      req.user.propertyNotes.push(note);
    }
    Object.assign(note, {
      checked: [...new Set(checked)],
      notes: notes.trim(),
      revision: revision + 1,
      updatedAt: new Date().toISOString(),
    });
    await persist();
    res.json({ note });
  });
  app.get("/api/account/offers", requireAuth, (req, res) => {
    const offers = (db.offers || [])
      .filter((o) => o.buyerId === req.user.id || o.ownerId === req.user.id)
      .slice()
      .reverse()
      .map((o) => ({
        ...o,
        status: offerState(o),
        propertyAvailable: allProperties().some(
          (p) =>
            p.id === o.propertyId &&
            p.purpose === o.purpose &&
            p.price === o.askingPrice,
        ),
      }));
    res.json({ offers });
  });
  app.post(
    "/api/offers",
    requireAuth,
    rateLimit(30, 3600000),
    async (req, res) => {
      const property = allProperties().find(
        (p) => p.id === req.body.propertyId && !p.sample,
      );
      if (!property)
        return res.status(404).json({
          error: "Offers are available only on active, non-sample listings.",
        });
      if (property.ownerId === req.user.id)
        return res
          .status(400)
          .json({ error: "You cannot offer on your own listing." });
      if (
        !validAmount(req.body.amount) ||
        typeof req.body.message !== "string" ||
        req.body.message.trim().length < 5 ||
        req.body.message.length > 1000
      )
        return res.status(400).json({
          error:
            "Enter a valid offer amount and a message of 5–1,000 characters.",
        });
      db.offers ||= [];
      if (
        db.offers.some(
          (o) =>
            o.propertyId === property.id &&
            o.buyerId === req.user.id &&
            offerState(o) === "open",
        )
      )
        return res.status(409).json({
          error:
            "You already have an open offer for this property. Manage it in your account.",
        });
      const now = new Date().toISOString();
      const offer = {
        id: randomUUID(),
        propertyId: property.id,
        propertyTitle: property.title,
        purpose: property.purpose,
        ownerId: property.ownerId,
        buyerId: req.user.id,
        askingPrice: property.price,
        amount: Number(req.body.amount),
        status: "open",
        proposedBy: req.user.id,
        revision: 1,
        createdAt: now,
        expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
        history: [
          {
            action: "proposed",
            actor: "buyer",
            amount: Number(req.body.amount),
            message: req.body.message.trim(),
            at: now,
          },
        ],
      };
      db.offers.push(offer);
      await persist();
      res.status(201).json({ offer });
    },
  );
  app.patch(
    "/api/offers/:id",
    requireAuth,
    rateLimit(100, 3600000),
    async (req, res) => {
      const offer = db.offers?.find(
        (o) =>
          o.id === req.params.id &&
          (o.buyerId === req.user.id || o.ownerId === req.user.id),
      );
      if (!offer)
        return res
          .status(404)
          .json({ error: "Offer not found in your account." });
      if (req.body.revision !== offer.revision)
        return res.status(409).json({
          error:
            "This offer changed. Refresh offers and review the latest amount before responding.",
        });
      if (offerState(offer) !== "open")
        return res
          .status(409)
          .json({ error: "This offer is closed or expired." });
      const owner = offer.ownerId === req.user.id,
        action = req.body.action;
      if (
        !["counter", "accept", "decline", "withdraw"].includes(action) ||
        (action === "withdraw" && owner) ||
        (action === "decline" && !owner) ||
        (["counter", "accept"].includes(action) &&
          offer.proposedBy === req.user.id)
      )
        return res.status(400).json({
          error: "Choose a valid response to the other participant’s offer.",
        });
      if (
        ["accept", "counter"].includes(action) &&
        !allProperties().some(
          (p) =>
            p.id === offer.propertyId &&
            p.purpose === offer.purpose &&
            p.price === offer.askingPrice,
        )
      )
        return res.status(409).json({
          error:
            "The listing is unavailable or its price or purpose changed. Withdraw this offer and review the current listing before sending a new proposal.",
        });
      if (
        action === "counter" &&
        (!validAmount(req.body.amount) ||
          typeof req.body.message !== "string" ||
          req.body.message.trim().length < 5 ||
          req.body.message.length > 1000)
      )
        return res.status(400).json({
          error:
            "Enter a valid counter-offer amount and a message of 5–1,000 characters.",
        });
      if (offer.history.length >= 30 && action === "counter")
        return res.status(400).json({
          error:
            "This negotiation has reached 30 updates. Contact each other to continue.",
        });
      const now = new Date().toISOString();
      if (action === "counter") {
        offer.amount = Number(req.body.amount);
        offer.proposedBy = req.user.id;
        offer.expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
      } else
        offer.status = {
          accept: "accepted",
          decline: "declined",
          withdraw: "withdrawn",
        }[action];
      offer.history.push({
        action,
        actor: owner ? "owner" : "buyer",
        amount: offer.amount,
        ...(action === "counter" ? { message: req.body.message.trim() } : {}),
        at: now,
      });
      offer.revision++;
      offer.updatedAt = now;
      await persist();
      res.json({ offer });
    },
  );
};
