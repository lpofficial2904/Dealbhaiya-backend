const { randomUUID } = require("node:crypto");
const { clean } = require("../utils/values");

module.exports = function registerLocalityRoutes(
  app,
  { db, allProperties, requireAuth, persist, rateLimit },
) {
  app.get("/api/locality-reviews", (req, res) => {
    const city = clean(req.query.city, 80),
      locality = clean(req.query.locality, 80);
    const reviews = (db.localityReviews || [])
      .filter(
        (r) =>
          r.city === city &&
          r.locality === locality &&
          !db.users.some((u) => u.id === r.userId && u.status === "blocked"),
      )
      .slice()
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 100)
      .map(({ userId, ...r }) => ({
        ...r,
        name:
          db.users.find((u) => u.id === userId)?.name?.split(" ")[0] ||
          "Member",
        isOwn: userId === req.user?.id,
      }));
    res.json({ reviews });
  });
  function location(value) {
    return { city: clean(value.city, 80), locality: clean(value.locality, 80) };
  }
  const same = (a, b) =>
    a.city.toLowerCase() === b.city.toLowerCase() &&
    a.locality.toLowerCase() === b.locality.toLowerCase();
  const publicReview = ({ userId, ...review }) => ({
    ...review,
    name:
      db.users.find((u) => u.id === userId)?.name.split(" ")[0] || "Resident",
  });
  app.post(
    "/api/locality-reviews",
    requireAuth,
    rateLimit(10, 3600000),
    async (req, res) => {
      const selected = location(req.body);
      const text = clean(req.body.text, 1200);
      const rating = Number(req.body.rating);
      if (
        selected.city.length < 2 ||
        selected.locality.length < 2 ||
        text.length < 20 ||
        !Number.isInteger(rating) ||
        rating < 1 ||
        rating > 5
      )
        return res
          .status(400)
          .json({
            error:
              "Choose a locality, a rating from 1 to 5 and describe your experience in at least 20 characters.",
          });
      if (!allProperties().some((p) => same(p, selected)))
        return res
          .status(400)
          .json({ error: "Choose a locality with a published listing." });
      db.localityReviews ||= [];
      let review = db.localityReviews.find(
        (r) => r.userId === req.user.id && same(r, selected),
      );
      const created = !review;
      if (!review) {
        review = { id: randomUUID(), userId: req.user.id, ...selected };
        db.localityReviews.push(review);
      }
      Object.assign(review, {
        text,
        rating,
        updatedAt: new Date().toISOString(),
      });
      await persist();
      res.status(created ? 201 : 200).json({ review: publicReview(review) });
    },
  );
  app.delete("/api/locality-reviews/:id", requireAuth, async (req, res) => {
    const review = db.localityReviews?.find(
      (r) => r.id === req.params.id && r.userId === req.user.id,
    );
    if (!review)
      return res
        .status(404)
        .json({ error: "Review not found in your account." });
    db.localityReviews = db.localityReviews.filter((r) => r !== review);
    await persist();
    res.json({ success: true });
  });
};
