const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  currentTrendGroups,
  recordTrendSnapshots,
  buildPriceTrends,
  quarterlyObservations,
} = require("../services/priceTrends");
const home = {
  city: "Jaipur",
  locality: "Ajmer Road",
  purpose: "buy",
  type: "Apartment",
  price: 6000000,
  area: 1200,
  projectDetails: { society: "Test Society" },
};
const homes = [1, 2, 3].map((id) => ({ ...home, id: String(id) }));
const now = new Date("2026-11-28T12:00:00Z");

test("price trends keep locality and actual society groups separate across type and purpose", () => {
  const groups = currentTrendGroups([
    ...homes,
    { ...home, purpose: "rent", price: 20000 },
    { ...home, type: "Plot" },
    {
      ...home,
      projectDetails: { developer: "Developer is not a society" },
      locality: "Other locality",
    },
  ]);
  assert.equal(
    groups.find(
      (g) =>
        g.kind === "society" &&
        g.name === "Test Society" &&
        g.purpose === "buy" &&
        g.type === "Apartment",
    ).listings,
    3,
  );
  assert.ok(
    !groups.some(
      (g) => g.kind === "society" && g.name === "Developer is not a society",
    ),
  );
  const db = {};
  recordTrendSnapshots(db, homes, now);
  const result = buildPriceTrends(
    db,
    [...homes, { ...home, purpose: "rent", price: 20000 }],
    home,
    now,
  );
  assert.equal(result.series.length, 2);
  assert.ok(result.series.every((s) => s.currentRate === 5000));
  assert.ok(result.societyId);
  assert.ok(result.localityId);
});

test("quarterly observations average recorded days without filling missing quarters", () => {
  const rows = quarterlyObservations([
    { day: "2026-01-03", rate: 4000 },
    { day: "2026-03-12", rate: 5000 },
    { day: "2026-07-04", rate: 6000 },
  ]);
  assert.deepEqual(
    rows.map((r) => r.quarter),
    ["2026-Q1", "2026-Q3"],
  );
  assert.equal(rows[0].rate, 4500);
  assert.equal(rows[0].observations, 2);
});

test("1/3/5 year changes require comparable observed prices and minimum inventory at both dates", () => {
  const db = {};
  for (const [year, price] of [
    [2021, 3000000],
    [2023, 4000000],
    [2025, 5000000],
  ])
    recordTrendSnapshots(
      db,
      homes.map((p) => ({ ...p, price })),
      new Date(`${year}-11-28T12:00:00Z`),
    );
  recordTrendSnapshots(db, homes, now);
  const result = buildPriceTrends(db, homes, home, now),
    society = result.series.find((s) => s.kind === "society");
  assert.ok(Math.abs(society.changes[1].percent - 20) < 0.001);
  assert.equal(society.changes[3].percent, 50);
  assert.equal(society.changes[5].percent, 100);
  assert.equal(society.observations.length, 4);
  const few = buildPriceTrends(db, homes.slice(0, 1), home, now).series.find(
    (s) => s.kind === "society",
  );
  assert.equal(few.changes[1], null);
  const todayOnly = {};
  recordTrendSnapshots(todayOnly, homes, now);
  const single = buildPriceTrends(todayOnly, homes, home, now).series[0];
  assert.equal(single.observations.length, 1);
  assert.equal(single.changes[5], null);
  recordTrendSnapshots(
    todayOnly,
    homes.map((p) => ({ ...p, price: 7200000 })),
    now,
  );
  assert.equal(todayOnly.priceTrendHistory.length, 2);
});

test("old locality observations remain usable and unknown society history stays empty", () => {
  const db = {
    marketHistory: [
      {
        key: JSON.stringify(["jaipur", "ajmer road", "Apartment"]),
        day: "2025-11-28",
        rate: 4000,
        listings: 3,
      },
    ],
  };
  const data = buildPriceTrends(db, homes, home, now);
  assert.equal(
    data.series.find((s) => s.kind === "locality").changes[1].percent,
    25,
  );
  assert.equal(data.series.find((s) => s.kind === "society").changes[1], null);
  const rental = buildPriceTrends(
    db,
    [{ ...home, purpose: "rent", price: 24000 }],
    { ...home, purpose: "rent" },
    now,
  );
  assert.equal(rental.series[0].currentRate, 20);
  assert.equal(rental.series[0].changes[1], null);
});
