const cityAliases = {
  Jaipur: ["जयपुर"],
  Delhi: ["दिल्ली"],
  Mumbai: ["मुंबई", "बम्बई", "bombay"],
  Pune: ["पुणे"],
  Bengaluru: ["बेंगलुरु", "बेंगलूरु", "bangalore"],
  Hyderabad: ["हैदराबाद"],
  Chennai: ["चेन्नई"],
  Kolkata: ["कोलकाता", "calcutta"],
  Ahmedabad: ["अहमदाबाद"],
  Lucknow: ["लखनऊ"],
  Noida: ["नोएडा"],
  Gurugram: ["गुरुग्राम", "गुड़गांव", "gurgaon"],
  Udaipur: ["उदयपुर"],
  Jodhpur: ["जोधपुर"],
  Kota: ["कोटा"],
  Indore: ["इंदौर"],
  Bhopal: ["भोपाल"],
  Chandigarh: ["चंडीगढ़"],
  Goa: ["गोवा"],
  Surat: ["सूरत"],
  Nagpur: ["नागपुर"],
  Mansarovar: ["मानसरोवर"],
  "Vaishali Nagar": ["वैशाली नगर"],
  Jagatpura: ["जगतपुरा"],
  "Malviya Nagar": ["मालवीय नगर"],
  "Ajmer Road": ["अजमेर रोड"],
  "Tonk Road": ["टोंक रोड"],
  Sanganer: ["सांगानेर"],
};
const places = {
  School: ["school", "schools", "स्कूल", "विद्यालय"],
  Hospital: ["hospital", "hospitals", "हॉस्पिटल", "अस्पताल"],
  "Metro Station": ["metro", "मेट्रो"],
  "Shopping Mall": ["mall", "मॉल"],
  Airport: ["airport", "एयरपोर्ट", "हवाई अड्डा"],
  "Railway Station": ["railway station", "रेलवे स्टेशन"],
};
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function contains(text, token) {
  return new RegExp(
    `(?<![\\p{L}\\p{N}])${escape(token.toLowerCase())}(?![\\p{L}\\p{N}])`,
    "u",
  ).test(text);
}

function normaliseRequest(value) {
  let text = value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[०-९]/g, (digit) => String("०१२३४५६७८९".indexOf(digit)))
    .replace(/(?<=\d),(?=\d)/g, "");
  const numbers = {
    "twenty five": 25,
    "thirty five": 35,
    "seventy five": 75,
    "one hundred": 100,
    डेढ़: 1.5,
    dedh: 1.5,
    सवा: 1.25,
    ढाई: 2.5,
    dhai: 2.5,
    hundred: 100,
    सौ: 100,
    fifty: 50,
    पचास: 50,
    pachaas: 50,
    pachas: 50,
    twenty: 20,
    बीस: 20,
    bees: 20,
    thirty: 30,
    तीस: 30,
    tees: 30,
    forty: 40,
    चालीस: 40,
    chalis: 40,
    sixty: 60,
    साठ: 60,
    seventy: 70,
    सत्तर: 70,
    eighty: 80,
    अस्सी: 80,
    ninety: 90,
    नब्बे: 90,
    fifteen: 15,
    पंद्रह: 15,
    ten: 10,
    दस: 10,
    dus: 10,
    five: 5,
    पांच: 5,
    पाँच: 5,
    paanch: 5,
    four: 4,
    चार: 4,
    char: 4,
    three: 3,
    तीन: 3,
    teen: 3,
    two: 2,
    दो: 2,
    do: 2,
    one: 1,
    एक: 1,
    ek: 1,
    six: 6,
    छह: 6,
  };
  for (const [word, number] of Object.entries(numbers))
    text = text.replace(
      new RegExp(`(?<![\\p{L}\\p{N}])${escape(word)}(?![\\p{L}\\p{N}])`, "gu"),
      String(number),
    );
  return text;
}

function parsePropertyRequest(request, inventory = []) {
  const text = normaliseRequest(request);
  const filters = {},
    warnings = [];
  if (/(?:rent|rental|kiray|kiraye|किरा|भाड़े|लीज|lease)/u.test(text))
    filters.purpose = "rent";
  else if (/(?:buy|purchase|kharid|खरीद|sale|खरीदना)/u.test(text))
    filters.purpose = "buy";
  const bhk = text.match(
    /([0-6])\s*(?:bhk|b\s*h\s*k|bedrooms?|beds?|बीएचके|बी\s*एच\s*के|बेडरूम)/u,
  );
  if (bhk) filters.bhk = bhk[1];
  const amounts = [
    ...text.matchAll(
      /(\d+(?:\.\d+)?)\s*(crores?|cr\b|करोड़|करोड|crore|lakhs?|lacs?|lac\b|लाख|हजार|हज़ार|thousands?|k\b)/gu,
    ),
  ].map((m) => ({
    amount:
      Number(m[1]) *
      (/^(?:cro|cr|कर)/u.test(m[2])
        ? 10000000
        : /^(?:la|ला)/u.test(m[2])
          ? 100000
          : 1000),
    index: m.index,
  }));
  if (!amounts.length) {
    const raw =
      text.match(
        /(?:₹|rs\.?\s*|inr\s*|budget\s*(?:of|is|:)?\s*|बजट\s*)\s*(\d{4,11})(?!\d)/u,
      ) ||
      text.match(/(\d{4,11})\s*(?:rupees|रुपये|रुपए|per month|monthly|महीन)/u);
    if (raw) amounts.push({ amount: Number(raw[1]), index: raw.index });
  }
  const range = /(?:between|से|\bto\b|\band\b|\baur\b|\bse\b|\btak\b|बीच)/u.test(
    text,
  );
  if (amounts.length === 2 && range && !/(?:deposit|डिपॉजिट|जमा)/u.test(text)) {
    filters.minBudget = String(Math.min(...amounts.map((v) => v.amount)));
    filters.budget = String(Math.max(...amounts.map((v) => v.amount)));
  } else if (amounts.length) {
    filters.budget = String(amounts[0].amount);
    if (amounts.length > 1)
      warnings.push(
        "Several amounts were mentioned. Review the selected budget.",
      );
  }
  if (!filters.purpose) {
    filters.purpose = "buy";
    warnings.push("Buying is selected by default. Change to rent if needed.");
  }
  const catalog = [
    ...new Set(inventory.flatMap((p) => [p.locality, p.city]).filter(Boolean)),
  ];
  const matches = [...new Set([...catalog, ...Object.keys(cityAliases)])]
    .filter((name) =>
      [name, ...(cityAliases[name] || [])].some((alias) =>
        contains(text, alias),
      ),
    )
    .sort((a, b) => b.length - a.length);
  if (matches.length) {
    const locality = matches.find((name) =>
      inventory.some((p) => p.locality === name),
    );
    const city = matches.find(
      (name) =>
        inventory.some((p) => p.city === name) ||
        (Object.hasOwn(cityAliases, name) &&
          ![
            "Mansarovar",
            "Vaishali Nagar",
            "Jagatpura",
            "Malviya Nagar",
            "Ajmer Road",
            "Tonk Road",
            "Sanganer",
          ].includes(name)),
    );
    filters.location =
      [locality, city]
        .filter((v, i, a) => v && a.indexOf(v) === i)
        .join(", ") || matches[0];
  } else
    warnings.push(
      "Please choose a city or locality; no location was confidently recognised.",
    );
  const nearPlaces = Object.entries(places)
    .filter(([, words]) => words.some((word) => contains(text, word)))
    .map(([category]) => category);
  if (nearPlaces.length) {
    filters.nearPlaces = nearPlaces.join(",");
    const radius = text.match(
      /(\d+(?:\.\d+)?)\s*(?:km|kilomet(?:er|re)s?|किमी|किलोमीटर)/u,
    );
    filters.placeRadius = radius ? radius[1] : "3";
  }
  if (/(?:villa|independent house|विला|विला|independent home)/u.test(text))
    filters.type = "Villa";
  else if (/(?:plot|land|प्लॉट|जमीन|ज़मीन)/u.test(text)) filters.type = "Plot";
  else if (/(?:office|commercial|shop|ऑफिस|दुकान|कमर्शियल)/u.test(text))
    filters.type = "Commercial";
  else if (/(?:flat|apartment|फ्लैट|अपार्टमेंट)/u.test(text))
    filters.type = "Apartment";
  if (/(?:semi[ -]?furnished|सेमी फर्निश्ड)/u.test(text))
    filters.furnishing = "Semi-furnished";
  else if (/(?:unfurnished|अनफर्निश्ड)/u.test(text))
    filters.furnishing = "Unfurnished";
  else if (/(?:furnished|फर्निश्ड)/u.test(text)) filters.furnishing = "Furnished";
  if (/(?:ready to move|ready-to-move|तैयार|रेडी टू मूव)/u.test(text))
    filters.status = "Ready to move";
  const amenities = [
    ["Parking", /(?:parking|पार्किंग)/u],
    ["Lift", /(?:\blift\b|लिफ्ट)/u],
    ["Swimming Pool", /(?:pool|स्विमिंग)/u],
  ]
    .filter(([, re]) => re.test(text))
    .map(([name]) => name);
  if (amenities.length) filters.amenities = amenities.join(",");
  if (
    /(?:without broker|no brokerage|direct owner|owner only|मालिक|बिना ब्रोकर)/u.test(
      text,
    )
  )
    filters.postedBy = "Owner";
  if (/(?:near me|nearby me|mere paas|मेरे पास|मेरे आसपास)/u.test(text))
    warnings.push(
      "For GPS-based results, use the Near me button in property search. This assistant uses your selected city/locality.",
    );
  return { filters, warnings };
}

module.exports = { parsePropertyRequest, normaliseRequest };
