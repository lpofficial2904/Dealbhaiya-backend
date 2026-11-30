const defaults = require("../config/siteDefaults.json");
const { sections, sectionTitles } = require("./propertyContent");

const clone = (value) => JSON.parse(JSON.stringify(value));
const fail = (message) => {
  throw new Error(message);
};
function text(value, label, max = 8000) {
  if (typeof value !== "string" || value.length > max)
    fail(`${label} must be text, at most ${max} characters.`);
  return value.trim();
}
function object(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail(`${label} must be an object.`);
  return value;
}
function list(value, label, max = 50) {
  if (!Array.isArray(value) || value.length > max)
    fail(`${label} must contain at most ${max} entries.`);
  return value;
}
function flag(value, label) {
  if (typeof value !== "boolean") fail(`${label} must be true or false.`);
  return value;
}
function number(value, label, min, max) {
  if (!Number.isFinite(value) || value < min || value > max)
    fail(`${label} must be between ${min} and ${max}.`);
  return value;
}
function href(value, label, image = false) {
  const result = text(value, label, 2000);
  if (!result) return "";
  if (/[\u0000-\u0020\\]/.test(result) || result.startsWith("//"))
    fail(`${label} contains an invalid URL.`);
  if (image && /^\/uploads\/[a-f0-9-]{36}\.(png|jpg|webp)$/.test(result))
    return result;
  if (!image && result.startsWith("/")) return result;
  try {
    const url = new URL(result);
    if (url.protocol === "https:" && !url.username && !url.password)
      return result;
  } catch {
    /* Invalid URL. */
  }
  fail(
    `${label} must use HTTPS${image ? " or an uploaded image" : " or an internal page path"}.`,
  );
}
function fields(value, model, label) {
  object(value, label);
  return Object.fromEntries(
    Object.keys(model).map((key) => [
      key,
      text(value[key] ?? model[key], `${label}: ${key}`),
    ]),
  );
}
function itemId(item, index) {
  return text(item.id || `entry-${index}`, "Entry ID", 100);
}
function links(value) {
  return list(value, "Navigation links", 20).map((item, index) => {
    object(item, "Link");
    if (!["link", "post"].includes(item.action))
      fail("Choose link or post for the navigation action.");
    return {
      id: itemId(item, index),
      label: text(item.label, "Link label", 100),
      action: item.action,
      href: href(item.href || "", "Link destination"),
    };
  });
}

function validateSite(
  input,
  existingSocialLinks = defaults.footer.socialLinks,
) {
  object(input, "Website content");
  const brand = fields(input.brand, defaults.brand, "Brand");
  if (!brand.name || !brand.city || !brand.serviceArea)
    fail("Brand name, primary market city and coverage area are required.");
  brand.logoUrl = href(brand.logoUrl, "Logo", true);
  const homeInput = object(input.home, "Homepage");
  const home = {
    autoplayMs: number(homeInput.autoplayMs, "Slideshow interval", 1000, 30000),
    bannerHeightDesktop: number(
      homeInput.bannerHeightDesktop,
      "Desktop banner height",
      300,
      800,
    ),
    bannerHeightMobile: number(
      homeInput.bannerHeightMobile,
      "Mobile banner height",
      200,
      500,
    ),
    featuredMode: ["all", "selected"].includes(homeInput.featuredMode)
      ? homeInput.featuredMode
      : "all",
    featuredLimit: number(
      homeInput.featuredLimit ?? 6,
      "Recommended property count",
      1,
      24,
    ),
    featuredCategories: [
      ...new Set(
        list(
          homeInput.featuredCategories ?? input.catalogs?.propertyTypes,
          "Recommended categories",
          40,
        ).map((value) => text(value, "Recommended category", 60)),
      ),
    ],
    visibility: Object.fromEntries(
      Object.keys(defaults.home.visibility).map((key) => [
        key,
        flag(homeInput.visibility?.[key], `Show ${key}`),
      ]),
    ),
    text: fields(homeInput.text, defaults.home.text, "Homepage text"),
    banners: list(homeInput.banners, "Banners", 20).map((item, index) => ({
      id: itemId(item, index),
      propertyId: text(item.propertyId || "", "Banner property", 150),
      title: text(item.title || "", "Banner title", 150),
      subtitle: text(item.subtitle || "", "Banner subtitle", 300),
      image: href(item.image || "", "Banner image", true),
      priceText: text(item.priceText || "", "Banner price", 100),
      ctaLabel: text(item.ctaLabel || "Explore property", "Banner button", 80),
      href: href(item.href || "", "Banner destination"),
      active: flag(item.active, "Banner visibility"),
    })),
    localities: list(homeInput.localities, "Localities", 40).map(
      (item, index) => ({
        id: itemId(item, index),
        name: text(item.name, "Locality name", 100),
        description: text(item.description, "Locality description", 300),
        image: href(item.image, "Locality image", true),
        active: flag(item.active, "Locality visibility"),
      }),
    ),
    services: list(homeInput.services, "Services", 20).map((item, index) => {
      if (!["link", "post", "emi"].includes(item.action))
        fail("Invalid service action.");
      return {
        id: itemId(item, index),
        icon: text(item.icon || "home", "Service icon", 40),
        title: text(item.title, "Service title", 150),
        description: text(item.description, "Service description", 500),
        label: text(item.label, "Service button", 100),
        action: item.action,
        href: href(item.href || "", "Service destination"),
      };
    }),
    faqs: list(homeInput.faqs, "FAQs", 50).map((item, index) => ({
      id: itemId(item, index),
      question: text(item.question, "FAQ question", 300),
      answer: text(item.answer, "FAQ answer", 4000),
    })),
  };
  const footer = fields(
    input.footer,
    {
      description: "",
      locationLabel: "",
      safetyText: "",
      bottomTagline: "",
      copyrightOwner: "",
    },
    "Footer",
  );
  const socialLinks =
    input.footer.socialLinks === undefined
      ? {}
      : object(input.footer.socialLinks, "Footer social links");
  footer.socialLinks = Object.fromEntries(
    Object.keys(defaults.footer.socialLinks).map((platform) => {
      const label = `Footer ${platform} link`;
      const value =
        socialLinks[platform] === undefined
          ? existingSocialLinks?.[platform] || ""
          : socialLinks[platform];
      const url = href(value, label);
      if (url && !/^https:\/\//i.test(url))
        fail(`${label} must use a full HTTPS URL.`);
      return [platform, url];
    }),
  );
  footer.groups = list(input.footer.groups, "Footer groups", 5).map(
    (group, index) => ({
      id: itemId(group, index),
      title: text(group.title, "Footer group title", 100),
      links: links(group.links),
    }),
  );
  const pages = {};
  for (const [slug, page] of Object.entries(object(input.pages, "Pages"))) {
    if (
      Object.keys(pages).length >= 30 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
      ["admin", "api", "account", "saved", "properties", "property"].includes(
        slug,
      )
    )
      fail(
        "Use a unique page slug with lowercase letters, numbers and hyphens.",
      );
    object(page, "Page");
    pages[slug] = {
      slug,
      title: text(page.title, "Page title", 200),
      intro: text(page.intro, "Page introduction"),
      published: flag(page.published, "Page visibility"),
      sections: list(page.sections, "Page sections", 50).map(
        (section, index) => ({
          id: itemId(section, index),
          title: text(section.title, "Section title", 200),
          body: text(section.body, "Section body", 12000),
        }),
      ),
    };
  }
  const seoInput = object(input.seo, "SEO"),
    seo = {
      defaultTitle: text(seoInput.defaultTitle, "SEO default title", 200),
      description: text(seoInput.description, "SEO description", 1000),
      socialImage: href(seoInput.socialImage || "", "Social image", true),
      indexable: flag(seoInput.indexable, "Search engine visibility"),
      pages: {},
    };
  for (const [route, entry] of Object.entries(
    object(seoInput.pages, "Page SEO"),
  )) {
    if (
      !/^\/[a-z0-9/-]*$/.test(route) ||
      route.startsWith("/admin") ||
      route.startsWith("/api") ||
      Object.keys(seo.pages).length >= 50
    )
      fail("Invalid SEO page path.");
    seo.pages[route] = {
      title: text(entry.title || "", "SEO page title", 200),
      description: text(entry.description || "", "SEO page description", 1000),
      indexable: flag(entry.indexable, "Page indexing"),
    };
  }
  const catalogs = object(input.catalogs, "Property options");
  const result = {
    brand,
    navigation: links(input.navigation),
    home,
    footer,
    pages,
    seo,
    propertyPage: {
      visibility: Object.fromEntries(
        sections.map((key) => [
          key,
          flag(input.propertyPage?.visibility?.[key] ?? true, key),
        ]),
      ),
      titles: Object.fromEntries(
        Object.entries(sectionTitles).map(([key, fallback]) => [
          key,
          text(input.propertyPage?.titles?.[key] ?? fallback, key, 100),
        ]),
      ),
    },
    moderation: {
      requireApproval: flag(
        input.moderation?.requireApproval,
        "Listing approval",
      ),
    },
    catalogs: {
      propertyTypes: [
        ...new Set(
          list(catalogs.propertyTypes, "Property types", 40)
            .map((value) => text(value, "Property type", 60))
            .filter(Boolean),
        ),
      ],
      facilities: list(catalogs.facilities, "Facility options", 80).map(
        (item) => ({
          name: text(item.name, "Facility name", 60),
          icon: text(item.icon || "check", "Facility icon", 40),
        }),
      ),
      locationCategories: list(
        catalogs.locationCategories,
        "Landmark categories",
        40,
      ).map((item) => ({
        name: text(item.name, "Category name", 60),
        icon: text(item.icon || "pin", "Category icon", 40),
      })),
    },
  };
  for (const [name, items] of [
    ["facilities", result.catalogs.facilities],
    ["landmark categories", result.catalogs.locationCategories],
  ]) {
    const names = items.map((item) => item.name.toLowerCase());
    if (names.some((value) => !value) || new Set(names).size !== names.length)
      fail("Use non-empty, unique names for " + name + ".");
  }
  if (!result.seo.defaultTitle) fail("The default SEO title is required.");
  if (
    !result.catalogs.propertyTypes.length ||
    !result.catalogs.locationCategories.length
  )
    fail("Keep at least one property type and landmark category.");
  if (!Number.isInteger(home.featuredLimit))
    fail("Recommended property count must be a whole number.");
  if (
    home.featuredCategories.some(
      (value) => !result.catalogs.propertyTypes.includes(value),
    )
  )
    fail("Recommended categories must use available property types.");
  return result;
}

function publicSite(site, properties) {
  const result = clone(site);
  result.pages = Object.fromEntries(
    Object.entries(result.pages).filter(([, page]) => page.published),
  );
  result.seo.pages = Object.fromEntries(
    Object.entries(result.seo.pages).filter(
      ([route]) =>
        !site.pages[route.slice(1)] || site.pages[route.slice(1)].published,
    ),
  );
  result.home.banners = result.home.banners.filter(
    (banner) =>
      banner.active &&
      (!banner.propertyId ||
        properties.some((p) => p.id === banner.propertyId)),
  );
  result.home.localities = result.home.localities.filter((item) => item.active);
  return result;
}

module.exports = { defaults, clone, validateSite, publicSite };
