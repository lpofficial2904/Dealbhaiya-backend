const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validatePropertyContent } = require("../services/propertyContent");
const { validateSite, defaults, clone } = require("../services/siteContent");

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
