const sectionTitles = {
  about: "About Property",
  highlights: "Key Highlights",
  additionalDetails: "Additional Details",
  gallery: "Property Gallery",
  milestones: "Property Milestones",
  developer: "Developer Details",
};

const sections = [
  "about",
  "highlights",
  "additionalDetails",
  "gallery",
  "milestones",
  "developer",
  "brochure",
  "calculator",
  "marketResearch",
  "floorPlans",
  "facilities",
  "notebook",
];

function text(value, max = 200) {
  if (typeof value !== "string" || value.length > max)
    throw new Error(`Enter text up to ${max} characters.`);
  return value.trim();
}
function validateRows(rows, fieldName) {
  if (!Array.isArray(rows) || rows.length > 20) {
    throw new Error(`Add up to 20 ${fieldName}.`);
  }
  return rows.map((row) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw new Error(`Enter valid ${fieldName}.`);
    }
    const label = text(row.label, 100);
    const value = text(row.value, 300);
    if (!label || !value) {
      throw new Error("Each detail or milestone needs a label and value.");
    }
    return { label, value };
  });
}

function validatePropertyContent(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Enter valid property page content.");
  const result = {};
  if (input.highlights !== undefined) {
    if (!Array.isArray(input.highlights) || input.highlights.length > 20)
      throw new Error("Add up to 20 key highlights.");
    result.highlights = input.highlights
      .map((item) => text(item, 300))
      .filter(Boolean);
  }
  for (const key of ["additionalDetails", "milestones"])
    if (input[key] !== undefined) result[key] = validateRows(input[key], key);
  if (input.visibility !== undefined) {
    if (
      !input.visibility ||
      typeof input.visibility !== "object" ||
      Array.isArray(input.visibility)
    )
      throw new Error("Enter valid property section visibility.");
    result.visibility = {};
    for (const key of sections)
      if (input.visibility[key] !== undefined) {
        if (typeof input.visibility[key] !== "boolean")
          throw new Error("Section visibility must be true or false.");
        result.visibility[key] = input.visibility[key];
      }
  }
  if (input.developer !== undefined) {
    const developer = input.developer;
    if (!developer || typeof developer !== "object" || Array.isArray(developer))
      throw new Error("Enter valid developer details.");
    result.developer = {};
    for (const key of [
      "name",
      "companyType",
      "builderId",
      "serviceArea",
      "reraNumber",
    ])
      result.developer[key] = text(developer[key] ?? "");
    if (
      developer.verified !== undefined &&
      typeof developer.verified !== "boolean"
    )
      throw new Error("Developer verified must be true or false.");
    result.developer.verified = developer.verified === true;
  }
  for (const key of ["approvalStatus", "approvedBy"])
    if (input[key] !== undefined) result[key] = text(input[key]);
  return result;
}
module.exports = { validatePropertyContent, sections, sectionTitles };
