const textKeys = [
  "purpose",
  "type",
  "types",
  "bhk",
  "budget",
  "minBudget",
  "minArea",
  "maxArea",
  "status",
  "postedBy",
  "project",
  "query",
  "location",
  "furnishing",
  "bathrooms",
  "amenities",
  "rera",
  "postedWithin",
  "transactionType",
  "developer",
  "advertiser",
  "nearPlaces",
  "placeRadius",
];

function searchPreferences(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Choose valid search filters.");
  if (value.nearby === "true")
    throw new Error(
      "Save a city or locality search. Your current GPS location is kept only on this device.",
    );
  const filters = {};
  for (const key of textKeys) {
    if (value[key] == null || value[key] === "") continue;
    if (typeof value[key] !== "string" || value[key].length > 200)
      throw new Error("Search filters are too long or invalid.");
    filters[key] = value[key].trim();
  }
  for (const key of [
    "bhk",
    "budget",
    "minBudget",
    "minArea",
    "maxArea",
    "bathrooms",
    "postedWithin",
  ]) {
    if (
      filters[key] &&
      (!Number.isFinite(Number(filters[key])) || Number(filters[key]) < 0)
    )
      throw new Error("Use valid positive search values.");
  }
  if (
    Number(filters.minBudget) > Number(filters.budget) ||
    Number(filters.minArea) > Number(filters.maxArea)
  )
    throw new Error("The maximum must be at least the minimum.");
  if (filters.purpose && !["buy", "rent"].includes(filters.purpose))
    throw new Error("Choose buy or rent.");
  if (
    filters.placeRadius &&
    (!Number.isFinite(Number(filters.placeRadius)) ||
      Number(filters.placeRadius) <= 0 ||
      Number(filters.placeRadius) > 25)
  )
    throw new Error("Choose nearby-place distances between 0 and 25 km.");
  if (
    filters.nearPlaces &&
    filters.nearPlaces
      .split(",")
      .some(
        (p) =>
          ![
            "School",
            "Hospital",
            "Metro Station",
            "Shopping Mall",
            "Airport",
            "Railway Station",
          ].includes(p),
      )
  )
    throw new Error("Choose supported nearby places.");
  return filters;
}

module.exports = searchPreferences;
