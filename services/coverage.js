// Upgrade the original Jaipur-only stock copy once; preserve custom CMS text.
module.exports = function migrateCoverage(db, defaults) {
  db.site.brand.serviceArea ||= defaults.brand.serviceArea;
  if (db.coverageVersion) return;
  const previous = {
    heroHeadline: "Find your next address in Jaipur.",
    featuredSubtitle: "Fresh possibilities for your next chapter in Jaipur",
    localitiesEyebrow: "A CITY FULL OF POSSIBILITIES",
    localitiesTitle: "Your Jaipur. Your neighbourhood.",
    localitiesSubtitle: "Find the location that feels like you.",
  };
  for (const [key, value] of Object.entries(previous)) {
    if (db.site.home.text[key] === value)
      db.site.home.text[key] = defaults.home.text[key];
  }
  if (db.site.footer.locationLabel === "Made for Jaipur. Built around you.")
    db.site.footer.locationLabel = defaults.footer.locationLabel;
  for (const group of db.site.footer.groups)
    for (const link of group.links) {
      if (link.label === "Buy in Jaipur") link.label = "Buy across India";
      if (link.label === "Rent in Jaipur") link.label = "Rent across India";
    }
  for (const slug of ["about", "guides"]) {
    if (
      db.site.pages[slug]?.intro ===
      (slug === "about"
        ? "DealBhaiya brings property seekers and owners together in Jaipur. Discover homes, rental spaces, residential plots and commercial properties in one place."
        : "A practical starting checklist for your property journey in Jaipur.")
    )
      db.site.pages[slug].intro = defaults.pages[slug].intro;
  }
  if (
    db.site.seo.defaultTitle ===
    "Buy, Sell & Rent Property in Jaipur | DealBhaiya"
  )
    db.site.seo.defaultTitle = defaults.seo.defaultTitle;
  if (
    db.site.seo.description ===
    "Find apartments, villas, plots and commercial properties in Jaipur. Buy, sell or rent with DealBhaiya. List your property for free."
  )
    db.site.seo.description = defaults.seo.description;
  db.siteRevision += 1;
  db.coverageVersion = 1;
};
