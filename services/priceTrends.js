const DAY = 86400000;
const norm = (v) =>
  String(v || "")
    .trim()
    .toLowerCase();
const dayOf = (date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
const keyOf = (kind, city, name, type, purpose) =>
  JSON.stringify([kind, norm(city), norm(name), type, purpose]);

function currentTrendGroups(inventory) {
  const groups = new Map();
  for (const p of inventory) {
    if (
      !p.city ||
      (p.areaUnit && p.areaUnit !== "sqft") ||
      !p.type ||
      !["buy", "rent"].includes(p.purpose) ||
      !Number.isFinite(p.price) ||
      p.price <= 0 ||
      !Number.isFinite(p.area) ||
      p.area <= 0
    )
      continue;
    for (const [kind, raw] of [
      ["locality", p.locality],
      ["society", p.projectDetails?.society],
    ]) {
      const name = typeof raw === "string" ? raw.trim() : "";
      if (!name) continue;
      const id = keyOf(kind, p.city, name, p.type, p.purpose);
      if (!groups.has(id))
        groups.set(id, {
          id,
          kind,
          city: p.city,
          name,
          type: p.type,
          purpose: p.purpose,
          rates: [],
        });
      groups.get(id).rates.push(p.price / p.area);
    }
  }
  return [...groups.values()].map(({ rates, ...group }) => {
    rates.sort((a, b) => a - b);
    const mid = Math.floor(rates.length / 2);
    return {
      ...group,
      rate: rates.length % 2 ? rates[mid] : (rates[mid - 1] + rates[mid]) / 2,
      listings: rates.length,
    };
  });
}

function recordTrendSnapshots(db, inventory, now = new Date()) {
  const day = dayOf(now),
    cutoff = dayOf(new Date(now.getTime() - 6 * 366 * DAY));
  db.priceTrendHistory = (db.priceTrendHistory || []).filter(
    (s) => s.day >= cutoff && s.day !== day,
  );
  db.priceTrendHistory.push(
    ...currentTrendGroups(inventory).map((g) => ({ ...g, day })),
  );
  db.priceTrendHistory = db.priceTrendHistory.slice(-200000);
}

function quarterlyObservations(history) {
  const quarters = new Map();
  for (const row of history) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(row.day) ||
      !Number.isFinite(row.rate) ||
      row.rate <= 0
    )
      continue;
    const [year, month] = row.day.split("-").map(Number),
      quarter = Math.floor((month - 1) / 3) + 1;
    const key = `${year}-Q${quarter}`;
    if (!quarters.has(key))
      quarters.set(key, {
        quarter: key,
        date: `${year}-${String((quarter - 1) * 3 + 1).padStart(2, "0")}-01`,
        rates: [],
      });
    quarters.get(key).rates.push(row.rate);
  }
  return [...quarters.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ rates, ...q }) => ({
      ...q,
      rate: rates.reduce((sum, v) => sum + v, 0) / rates.length,
      observations: rates.length,
    }));
}

function comparisonChange(current, history, years, now) {
  if (!current || current.listings < 3) return null;
  const target = new Date(now);
  target.setUTCFullYear(target.getUTCFullYear() - years);
  const baseline = history
    .filter(
      (p) =>
        p.listings >= 3 &&
        p.rate > 0 &&
        Math.abs(Date.parse(`${p.day}T12:00:00+05:30`) - target.getTime()) <=
          14 * DAY,
    )
    .sort(
      (a, b) =>
        Math.abs(Date.parse(`${a.day}T12:00:00+05:30`) - target.getTime()) -
        Math.abs(Date.parse(`${b.day}T12:00:00+05:30`) - target.getTime()),
    )[0];
  return baseline
    ? {
        percent: (current.rate / baseline.rate - 1) * 100,
        baselineDay: baseline.day,
        baselineRate: baseline.rate,
      }
    : null;
}

function buildPriceTrends(db, inventory, property, now = new Date()) {
  const groups = currentTrendGroups(inventory).filter(
    (g) =>
      norm(g.city) === norm(property.city) &&
      g.type === property.type &&
      g.purpose === property.purpose,
  );
  const selected = [];
  for (const kind of ["locality", "society"]) {
    const name =
      kind === "locality"
        ? property.locality
        : property.projectDetails?.society;
    const options = groups
      .filter((g) => g.kind === kind)
      .sort(
        (a, b) =>
          Number(norm(b.name) === norm(name)) -
            Number(norm(a.name) === norm(name)) || b.listings - a.listings,
      )
      .slice(0, 20);
    if (name && !options.some((g) => norm(g.name) === norm(name)))
      options.unshift({
        id: keyOf(kind, property.city, name, property.type, property.purpose),
        kind,
        name,
        city: property.city,
        type: property.type,
        purpose: property.purpose,
        rate: null,
        listings: 0,
      });
    selected.push(...options);
  }
  const series = selected.map((g) => {
    const days = new Map();
    if (g.kind === "locality" && g.purpose === "buy") {
      const legacyKey = JSON.stringify([norm(g.city), norm(g.name), g.type]);
      for (const s of db.marketHistory || [])
        if (s.key === legacyKey)
          days.set(s.day, { day: s.day, rate: s.rate, listings: s.listings });
    }
    for (const s of db.priceTrendHistory || [])
      if (s.id === g.id)
        days.set(s.day, { day: s.day, rate: s.rate, listings: s.listings });
    if (g.rate != null)
      days.set(dayOf(now), {
        day: dayOf(now),
        rate: g.rate,
        listings: g.listings,
      });
    const history = [...days.values()]
      .filter((s) => s.day <= dayOf(now))
      .sort((a, b) => a.day.localeCompare(b.day));
    return {
      id: g.id,
      kind: g.kind,
      name: g.name,
      listings: g.listings,
      currentRate: g.rate,
      observations: quarterlyObservations(history),
      changes: Object.fromEntries(
        [1, 3, 5].map((years) => [
          years,
          comparisonChange(g, history, years, now),
        ]),
      ),
      firstObservedDay: history[0]?.day || null,
    };
  });
  return {
    city: property.city,
    type: property.type,
    purpose: property.purpose,
    localityId: property.locality
      ? keyOf(
          "locality",
          property.city,
          property.locality,
          property.type,
          property.purpose,
        )
      : null,
    societyId: property.projectDetails?.society
      ? keyOf(
          "society",
          property.city,
          property.projectDetails.society,
          property.type,
          property.purpose,
        )
      : null,
    series,
    methodology:
      "Quarterly means of recorded daily median asking rates per sq.ft. Sale and monthly-rental rates are kept separate. No missing quarters are estimated.",
  };
}
module.exports = {
  currentTrendGroups,
  recordTrendSnapshots,
  buildPriceTrends,
  quarterlyObservations,
};
