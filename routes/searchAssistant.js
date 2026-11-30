const { interpretPropertySearch } = require("../services/aiPropertySearch");

module.exports = function registerSearchAssistant(
  app,
  {
    allProperties,
    rateLimit,
    assistantApiKey = process.env.OPENAI_API_KEY,
    assistantModel = process.env.PROPERTY_ASSISTANT_MODEL || "gpt-6-luna",
  },
) {
  app.post("/api/search/interpret", rateLimit(20, 60000), async (req, res) => {
    const text = req.body?.text;
    if (
      typeof text !== "string" ||
      text.trim().length < 3 ||
      text.length > 1000
    )
      return res
        .status(400)
        .json({ error: "Describe your property needs in 3–1,000 characters." });
    const result = await interpretPropertySearch(text.trim(), allProperties(), {
      apiKey: assistantApiKey,
      model: assistantModel,
    });
    res.json(result);
  });
};
