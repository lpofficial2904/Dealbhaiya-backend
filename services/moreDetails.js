function text(value, max, label) {
  if (typeof value !== "string" || value.length > max)
    throw new Error(`${label} must be text up to ${max} characters.`);
  return value.trim();
}
module.exports = function validateMoreDetails(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Enter valid property details and specifications.");
  const output = {
    about: text(input.about ?? "", 20000, "Detailed about text"),
    overview: [],
    specifications: [],
  };
  for (const [key, max, fields] of [
    [
      "overview",
      30,
      [
        ["label", 100],
        ["value", 500],
      ],
    ],
    [
      "specifications",
      20,
      [
        ["title", 120],
        ["details", 4000],
      ],
    ],
  ]) {
    const entries = input[key] ?? [];
    if (!Array.isArray(entries) || entries.length > max)
      throw new Error(`Add up to ${max} ${key} entries.`);
    output[key] = entries.map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry))
        throw new Error(`Enter a valid ${key} entry.`);
      return Object.fromEntries(
        fields.map(([field, limit]) => {
          const result = text(entry[field], limit, field);
          if (!result)
            throw new Error(
              `Complete the ${field} in each ${key} entry or remove the row.`,
            );
          return [field, result];
        }),
      );
    });
  }
  return output;
};
