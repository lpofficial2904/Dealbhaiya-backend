const { recordTrendSnapshots, buildPriceTrends } = require("./priceTrends");
const dayInIndia = (date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
const same = (a, b) =>
  String(a || "")
    .trim()
    .toLowerCase() ===
  String(b || "")
    .trim()
    .toLowerCase();
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

function realInventory(db) {
  return db.properties.filter(
    (p) =>
      !p.sample &&
      !["draft", "archived"].includes(p.publicationStatus) &&
      !["paused", "sold", "rented"].includes(p.availability) &&
      !db.users.some((u) => u.id === p.ownerId && u.status === "blocked"),
  );
}

function priceGroups(inventory) {
  const groups = new Map();
  for (const p of inventory) {
    if (
      p.purpose !== "buy" ||
      (p.areaUnit && p.areaUnit !== "sqft") ||
      !p.city ||
      !p.locality ||
      !p.type ||
      !Number.isFinite(p.price) ||
      p.price <= 0 ||
      !Number.isFinite(p.area) ||
      p.area <= 0
    )
      continue;
    const key = JSON.stringify([
      p.city.toLowerCase(),
      p.locality.toLowerCase(),
      p.type,
    ]);
    if (!groups.has(key))
      groups.set(key, {
        key,
        city: p.city,
        locality: p.locality,
        type: p.type,
        rates: [],
      });
    groups.get(key).rates.push(p.price / p.area);
  }
  return [...groups.values()].map(({ rates, ...g }) => ({
    ...g,
    rate: median(rates),
    listings: rates.length,
  }));
}

function recordMarketSnapshot(db, now = new Date()) {
  const day = dayInIndia(now);
  const cutoff = dayInIndia(new Date(now.getTime() - 400 * 86400000));
  const current = priceGroups(realInventory(db));
  db.marketHistory = (db.marketHistory || []).filter(
    (s) => s.day >= cutoff && s.day !== day,
  );
  if (current.length)
    db.marketHistory.push(
      ...current.map((g) => ({ ...g, day, recordedAt: now.toISOString() })),
    );
  db.marketHistory = db.marketHistory.slice(-100000);
  db.marketSnapshotDay = day;
  recordTrendSnapshots(db, realInventory(db), now);
}

function marketInsights(db, property, now = new Date()) {
  const inventory = realInventory(db);
  const cityInventory = inventory.filter((p) => same(p.city, property.city));
  const current = priceGroups(cityInventory);
  const yearAgo = new Date(now.getTime() - 365 * 86400000).getTime();
  const rates = current.map((g) => {
    const history = (db.marketHistory || [])
      .filter((s) => s.key === g.key)
      .sort((a, b) => a.day.localeCompare(b.day));
    const baseline = history
      .filter(
        (s) =>
          Math.abs(Date.parse(s.day + "T12:00:00+05:30") - yearAgo) <=
            14 * 86400000 &&
          s.rate > 0 &&
          s.listings >= 3,
      )
      .sort(
        (a, b) =>
          Math.abs(Date.parse(a.day + "T12:00:00+05:30") - yearAgo) -
          Math.abs(Date.parse(b.day + "T12:00:00+05:30") - yearAgo),
      )[0];
    const comparable = baseline && g.listings >= 3;
    return {
      ...g,
      yoy: comparable ? (g.rate / baseline.rate - 1) * 100 : null,
      baselineDay: comparable ? baseline.day : null,
      history: history
        .slice(-30)
        .map((s) => ({ day: s.day, rate: s.rate, listings: s.listings })),
    };
  });
  const builders = new Map(),
    dealers = new Map();
  for (const p of inventory) {
    const developer = p.projectDetails?.developer?.trim();
    if (developer) {
      const key = developer.toLowerCase();
      if (!builders.has(key))
        builders.set(key, {
          name: developer,
          totalListings: 0,
          cityListings: 0,
        });
      const b = builders.get(key);
      b.totalListings++;
      if (same(p.city, property.city)) b.cityListings++;
    }
    if (
      same(p.city, property.city) &&
      ["Dealer", "Builder"].includes(p.postedBy)
    ) {
      const owner = db.users.find((u) => u.id === p.ownerId);
      const name =
        p.listingContact?.name ||
        (owner?.role === "user" ? owner.name : "") ||
        developer;
      if (!name) continue;
      const key = `${p.ownerId}:${name.toLowerCase()}`;
      if (!dealers.has(key))
        dealers.set(key, {
          name,
          role: p.postedBy,
          company: developer || "",
          listings: 0,
          propertyId: p.id,
          advertiserId: p.ownerId,
        });
      dealers.get(key).listings++;
    }
  }
  const cutoff = dayInIndia(new Date(now.getTime() - 29 * 86400000));
  const searches = (db.marketSearches || []).filter(
    (s) => s.day >= cutoff && same(s.city, property.city),
  );
  const demandTypes = [...new Set(searches.map((s) => s.type))];
  const demand = demandTypes
    .map((type) => {
      const rows = searches.filter((s) => s.type === type),
        totals = new Map();
      for (const row of rows)
        totals.set(row.locality, (totals.get(row.locality) || 0) + row.count);
      const total = rows.reduce((sum, row) => sum + row.count, 0);
      return {
        type,
        total,
        localities: [...totals]
          .map(([locality, count]) => ({
            locality,
            count,
            share: total ? (count / total) * 100 : 0,
          }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 5),
      };
    })
    .sort((a, b) => b.total - a.total);
  const recommendations = [
    ...new Set(cityInventory.map((p) => p.locality).filter(Boolean)),
  ]
    .map((locality) => {
      const listings = cityInventory.filter((p) => same(p.locality, locality));
      return {
        locality,
        city: property.city,
        listings: listings.length,
        types: [...new Set(listings.map((p) => p.type))],
      };
    })
    .sort(
      (a, b) =>
        (same(b.locality, property.locality) ? 1 : 0) -
          (same(a.locality, property.locality) ? 1 : 0) ||
        b.listings - a.listings,
    )
    .slice(0, 6);
  return {
    city: property.city,
    generatedAt: now.toISOString(),
    source: "DealBhaiya published listings and recorded search activity",
    refreshSeconds: 30,
    inventoryCount: cityInventory.length,
    rates: rates.sort((a, b) => b.listings - a.listings).slice(0, 10),
    gainers: rates
      .filter((r) => r.yoy != null && r.yoy > 0)
      .sort((a, b) => b.yoy - a.yoy)
      .slice(0, 5),
    builders: [...builders.values()]
      .filter((b) => b.cityListings)
      .sort((a, b) => b.cityListings - a.cityListings)
      .slice(0, 8),
    dealers: [...dealers.values()]
      .sort((a, b) => b.listings - a.listings)
      .slice(0, 8),
    demand,
    recommendations,
    priceTrends: buildPriceTrends(db, inventory, property, now),
  };
}
module.exports = {
  realInventory,
  recordMarketSnapshot,
  marketInsights,
  dayInIndia,
};
