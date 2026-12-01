const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validatePropertyContent } = require("../services/propertyContent");
const { validateSite, defaults, clone } = require("../services/siteContent");
const validateMoreDetails = require("../services/moreDetails");

test("more-about details accept bounded editable text and specifications without privileged fields", () => {
  const result = validateMoreDetails({
    about: " Detailed project description. ",
    overview: [{ label: "Towers", value: "14" }],
    specifications: [
      {
        title: "Flooring",
        details: "Vitrified tiles\nStone finish in shared areas.",
      },
    ],
    verified: true,
  });
  assert.equal(result.about, "Detailed project description.");
  assert.equal(result.overview[0].value, "14");
  assert.equal(result.specifications[0].title, "Flooring");
  assert.equal(result.verified, undefined);
  assert.deepEqual(validateMoreDetails({}), {
    about: "",
    overview: [],
    specifications: [],
  });
  for (const input of [
    null,
    [],
    { about: 10 },
    { about: "x".repeat(20001) },
    { overview: "invalid" },
    { overview: [{ label: "Floors", value: "" }] },
    { overview: Array(31).fill({ label: "Floors", value: "2" }) },
    { specifications: [{ title: "", details: "Test" }] },
    { specifications: [{ title: "Roof", details: "x".repeat(4001) }] },
  ])
    assert.throws(() => validateMoreDetails(input));
});

test("property content validates editable lists, developer verification and visibility", () => {
  const input = {
    highlights: [" Spacious rooms ", ""],
    additionalDetails: [{ label: "Approval", value: "JDA" }],
    milestones: [{ label: "Possession", value: "June 2028" }],
    visibility: { calculator: false, brochure: true },
    developer: { name: "Builder", verified: true },
    approvalStatus: "Checked by admin",
    approvedBy: "JDA",
  };
  const output = validatePropertyContent(input);
  assert.deepEqual(output.highlights, ["Spacious rooms"]);
  assert.equal(output.visibility.calculator, false);
  assert.equal(output.developer.verified, true);
  for (const bad of [
    { highlights: "bad" },
    { milestones: [{ label: "Empty", value: "" }] },
    { visibility: { calculator: "false" } },
    { developer: { verified: "yes" } },
    { highlights: Array(21).fill("x") },
  ])
    assert.throws(() => validatePropertyContent(bad));
});

test("global property page settings survive CMS validation with backwards-compatible defaults", () => {
  const site = clone(defaults);
  site.propertyPage = {
    visibility: { calculator: false },
    titles: { about: "Project overview" },
  };
  const saved = validateSite(site);
  assert.equal(saved.propertyPage.visibility.calculator, false);
  assert.equal(saved.propertyPage.visibility.gallery, true);
  assert.equal(saved.propertyPage.titles.about, "Project overview");
  assert.equal(
    validateSite(clone(defaults)).propertyPage.visibility.about,
    true,
  );
});
