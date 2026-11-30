const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const createApp = require("../app");
const { parsePropertyRequest } = require("../services/propertyLanguageSearch");
const {
  interpretPropertySearch,
  validateParsed,
} = require("../services/aiPropertySearch");
const { filterProperties } = require("../utils/search");
const homes = [
  {
    id: "one",
    purpose: "buy",
    city: "Jaipur",
    locality: "Mansarovar",
    price: 4900000,
    bhk: 3,
    type: "Apartment",
    locationAdvantages: [
      { category: "School", distanceKm: 1.5, name: "School" },
      { category: "Hospital", distanceKm: 2, name: "Hospital" },
    ],
  },
  {
    id: "two",
    purpose: "buy",
    city: "Jaipur",
    price: 4500000,
    bhk: 3,
    type: "Apartment",
    locationAdvantages: [{ category: "School", distanceKm: 1, name: "School" }],
  },
];

test("Hindi, English and Hinglish requests convert budget, bedrooms and nearby places into real filters", () => {
  for (const text of [
    "Mujhe Jaipur mein 50 lakh ke andar 3 BHK chahiye, school aur hospital ke paas.",
    "जयपुर में पचास लाख तक तीन बीएचके फ्लैट, स्कूल और अस्पताल के पास",
    "Find a 3 BHK apartment in Jaipur under fifty lakh near schools and hospitals",
    "जयपुर में ५० लाख तक ३ बीएचके चाहिए स्कूल और अस्पताल के पास",
  ]) {
    const { filters } = parsePropertyRequest(text, homes);
    assert.equal(filters.budget, "5000000", text);
    assert.equal(filters.bhk, "3", text);
    assert.equal(filters.location, "Jaipur", text);
    assert.equal(filters.nearPlaces, "School,Hospital", text);
    assert.deepEqual(
      filterProperties(homes, filters).map((p) => p.id),
      ["one"],
      text,
    );
  }
});
test("rent, crore, ranges and furnishing are interpreted without mixing categories", () => {
  const rent = parsePropertyRequest(
    "Rent a furnished 2 BHK in Pune under 30 thousand near a metro station",
  ).filters;
  assert.equal(rent.purpose, "rent");
  assert.equal(rent.budget, "30000");
  assert.equal(rent.location, "Pune");
  assert.equal(rent.nearPlaces, "Metro Station");
  assert.equal(
    parsePropertyRequest("Jaipur villa 1.5 crore").filters.budget,
    "15000000",
  );
  const range = parsePropertyRequest(
    "Jaipur 2 bhk between 40 lakh and 60 lakh",
  ).filters;
  assert.equal(range.minBudget, "4000000");
  assert.equal(range.budget, "6000000");
  assert.equal(
    parsePropertyRequest(
      "Mansarovar Jaipur mein 3 BHK school 2 km ke andar",
      homes,
    ).filters.placeRadius,
    "2",
  );
  assert.equal(
    parsePropertyRequest("Jaipur semi-furnished apartment").filters.furnishing,
    "Semi-furnished",
  );
});
test("nearby-place filters require every category and reject missing, nonnumeric or out-of-range distances", () => {
  const variations = [
    homes[0],
    homes[1],
    {
      ...homes[0],
      id: "far",
      locationAdvantages: [
        { category: "School", distanceKm: 1 },
        { category: "Hospital", distanceKm: 4 },
      ],
    },
    {
      ...homes[0],
      id: "bad",
      locationAdvantages: [
        { category: "School", distanceKm: null },
        { category: "Hospital", distanceKm: 1 },
      ],
    },
  ];
  assert.deepEqual(
    filterProperties(variations, {
      nearPlaces: "School,Hospital",
      placeRadius: "3",
    }).map((p) => p.id),
    ["one"],
  );
});
test("AI provider output is validated and unavailable providers fall back without leaking errors", async () => {
  const parsed = {
    purpose: "buy",
    location: "Jaipur",
    budget: 5000000,
    minBudget: null,
    bhk: 3,
    type: null,
    furnishing: null,
    nearPlaces: ["School", "Hospital"],
    placeRadius: 2,
    warnings: [],
  };
  let sent;
  const ai = await interpretPropertySearch("Jaipur 3 bhk 50 lakh", homes, {
    apiKey: "isolated-test-key",
    fetchImpl: async (url, options) => {
      assert.equal(url, "https://api.openai.com/v1/responses");
      sent = JSON.parse(options.body);
      return {
        ok: true,
        json: async () => ({
          status: "completed",
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: JSON.stringify(parsed) }],
            },
          ],
        }),
      };
    },
  });
  assert.equal(ai.mode, "ai");
  assert.equal(ai.filters.placeRadius, "2");
  assert.equal(sent.store, false);
  assert.equal(sent.text.format.strict, true);
  for (const patch of [
    { budget: -1 },
    { bhk: 99 },
    { placeRadius: -1 },
    { nearPlaces: ["Invented school"] },
    { purpose: "sell" },
  ])
    assert.throws(() => validateParsed({ ...parsed, ...patch }, homes));
  const fallback = await interpretPropertySearch(
    "Jaipur 50 lakh 3 BHK",
    homes,
    {
      apiKey: "isolated-test-key",
      fetchImpl: async () => {
        throw new Error("secret-upstream-error");
      },
    },
  );
  assert.equal(fallback.mode, "demo");
  assert.equal(fallback.filters.budget, "5000000");
  assert.ok(!JSON.stringify(fallback).includes("secret-upstream-error"));
});

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dealbhaiya-assistant-"));
let server, origin;
before(async () => {
  const created = createApp({
    dataDir,
    site: "http://localhost:5173",
    port: 0,
    assistantApiKey: "",
  });
  await created.ready;
  server = await new Promise((resolve) => {
    const s = created.app.listen(0, "127.0.0.1", () => resolve(s));
  });
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});
test("search interpreter endpoint returns a working demo and rejects malformed requests", async () => {
  const request = (body) =>
    fetch(origin + "/api/search/interpret", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  for (const body of [
    {},
    { text: "x" },
    { text: "a".repeat(1001) },
    { text: [] },
  ])
    assert.equal((await request(body)).status, 400);
  const response = await request({
    text: "जयपुर में 50 लाख तक 3 बीएचके स्कूल के पास",
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.mode, "demo");
  assert.equal(result.filters.budget, "5000000");
  assert.equal(result.filters.nearPlaces, "School");
});
