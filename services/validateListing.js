const fs = require("node:fs");
const path = require("node:path");
const { clean, emailValid } = require("../utils/values");
const validateMoreDetails = require("./moreDetails");

function isListingImage(value, uploadsDir) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return (
      /^\/uploads\/[a-f0-9-]{36}\.(jpg|png|webp)$/.test(value) &&
      fs.existsSync(path.join(uploadsDir, path.basename(value)))
    );
  }
}

function optionalPositiveNumber(value, label, maximum) {
  if (value == null || (typeof value === "string" && !value.trim())) return;
  const number =
    typeof value === "number" || typeof value === "string"
      ? Number(value)
      : NaN;
  if (!Number.isFinite(number) || number <= 0 || number > maximum) {
    throw new Error(`Enter valid ${label} or leave it blank.`);
  }
  return number;
}

function validateFloorPlans(plans, uploadsDir) {
  if (!Array.isArray(plans) || plans.length > 6) {
    throw new Error("Add up to 6 floor plans.");
  }
  return plans.map((plan) => {
    const name = typeof plan?.name === "string" ? plan.name.trim() : "";
    if (!name || name.length > 80) {
      throw new Error("Each floor plan needs a name of 1 to 80 characters.");
    }

    const result = { name };
    if (plan.image != null) {
      if (typeof plan.image !== "string") {
        throw new Error("Use an HTTPS URL or an uploaded floor plan image.");
      }
      const image = plan.image.trim();
      if (image) {
        if (image.length > 2000 || !isListingImage(image, uploadsDir)) {
          throw new Error("Use an HTTPS URL or an uploaded floor plan image.");
        }
        result.image = image;
      }
    }

    const area = optionalPositiveNumber(plan.area, "floor plan area", 10000000);
    const price = optionalPositiveNumber(
      plan.price,
      "floor plan price",
      100000000000,
    );
    const maxPrice = optionalPositiveNumber(
      plan.maxPrice,
      "floor plan maximum price",
      100000000000,
    );
    if (maxPrice !== undefined && (price === undefined || maxPrice < price))
      throw new Error(
        "Enter a floor plan price and a maximum price at least as high.",
      );
    if (area !== undefined) result.area = area;
    if (price !== undefined) result.price = price;
    if (maxPrice !== undefined) result.maxPrice = maxPrice;
    const dimensions = listingText(plan.dimensions, "plan dimensions", 80);
    if (dimensions) result.dimensions = dimensions;
    return result;
  });
}

function validateAmenityPhotos(photos, uploadsDir) {
  if (!Array.isArray(photos) || photos.length > 8) {
    throw new Error("Add up to 8 amenity photos.");
  }

  return photos.map((photo) => {
    const name = typeof photo?.name === "string" ? photo.name.trim() : "";
    if (!name || name.length > 80) {
      throw new Error("Each amenity photo needs a name of 1 to 80 characters.");
    }

    const image = typeof photo.image === "string" ? photo.image.trim() : "";
    if (!image || image.length > 2000 || !isListingImage(image, uploadsDir)) {
      throw new Error(
        "Use an HTTPS URL or an uploaded image for each amenity photo.",
      );
    }

    return { name, image };
  });
}

function listingText(value, label, max) {
  if (value === undefined) return "";
  if (typeof value !== "string" || value.trim().length > max)
    throw new Error(
      `Enter valid ${label} up to ${max} characters or leave it blank.`,
    );
  return value.trim();
}

function validateProjectDetails(details) {
  if (!details || typeof details !== "object" || Array.isArray(details))
    throw new Error("Enter valid technical details.");
  const developer = listingText(details.developer, "developer name", 100);
  const possession = listingText(details.possession, "possession month", 7);
  const reraNumber = listingText(
    details.reraNumber,
    "RERA registration number",
    80,
  );
  if (possession && !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(possession))
    throw new Error("Enter a valid possession month and year.");
  const units = optionalPositiveNumber(details.units, "total units", 1000000);
  if (units !== undefined && !Number.isInteger(units))
    throw new Error("Total units must be a whole number.");
  return {
    developer,
    ...(details.society !== undefined && {
      society: listingText(details.society, "society / project name", 120),
    }),
    possession,
    reraNumber,
    ...(units !== undefined && { units }),
  };
}

module.exports = function validateListing(body, { db, uploadsDir }) {
  if (body.areaUnit !== undefined && !["sqft", "bigha"].includes(body.areaUnit))
    throw new Error("Choose square feet or bigha for the area unit.");
  const values = {
    title: clean(body.title, 100),
    type: clean(body.type),
    purpose: clean(body.purpose),
    price: Number(body.price),
    bhk: Number(body.bhk),
    area: Number(body.area),
    locality: clean(body.locality, 80),
    city: clean(body.city, 80),
    state: clean(body.state || "", 80),
    image: clean(body.image, 2000),
    status: clean(body.status),
    description: clean(body.description, 3000),
    amenities: Array.isArray(body.amenities)
      ? [
          ...new Set(body.amenities.map((x) => clean(x, 50)).filter(Boolean)),
        ].slice(0, 20)
      : [],
  };
  if (
    [values.locality, values.city, values.state].some((value) =>
      /[|<>]|\bsource\s*:|https?:\/\//i.test(value),
    )
  ) {
    throw new Error(
      "Enter only the property's actual locality, city and state. Remove copied source/attribution text and website links from these fields.",
    );
  }
  // An omitted gallery leaves existing photos in place. An empty array clears it.
  if (body.brochureUrl !== undefined) {
    if (
      typeof body.brochureUrl !== "string" ||
      (body.brochureUrl !== "" &&
        (!/^\/uploads\/[a-f0-9-]{36}\.pdf$/.test(body.brochureUrl) ||
          !fs.existsSync(
            path.join(uploadsDir, path.basename(body.brochureUrl)),
          )))
    )
      throw new Error("Upload a PDF brochure or leave the brochure empty.");
    values.brochureUrl = body.brochureUrl;
  }
  if (body.galleryImages !== undefined) {
    if (!Array.isArray(body.galleryImages) || body.galleryImages.length > 32) {
      throw new Error("Add up to 32 additional property photos.");
    }
    const gallery = body.galleryImages.map((entry) =>
      typeof entry === "string" ? entry.trim() : "",
    );
    if (
      gallery.some(
        (url) => url.length > 2000 || !isListingImage(url, uploadsDir),
      )
    ) {
      throw new Error(
        "Use an HTTPS URL or an uploaded property photo for each gallery image.",
      );
    }
    values.galleryImages = [...new Set(gallery)].filter(
      (url) => url !== values.image,
    );
  }
  // Leave existing plans in place unless the edit explicitly supplies them.
  if (body.floorPlans !== undefined) {
    values.floorPlans = validateFloorPlans(body.floorPlans, uploadsDir);
  }
  if (body.projectDetails !== undefined) {
    values.projectDetails = validateProjectDetails(body.projectDetails);
  }
  if (body.amenityPhotos !== undefined) {
    values.amenityPhotos = validateAmenityPhotos(
      body.amenityPhotos,
      uploadsDir,
    );
  }
  if (
    body.topFacilities !== undefined &&
    (!Array.isArray(body.topFacilities) ||
      body.topFacilities.length > 40 ||
      body.topFacilities.some(
        (name) =>
          typeof name !== "string" || !name.trim() || name.trim().length > 60,
      ))
  )
    throw new Error(
      "Add up to 40 facilities, each with a name of 1-60 characters.",
    );
  values.topFacilities = [
    ...new Map(
      (body.topFacilities || []).map((name) => [
        name.trim().toLowerCase(),
        name.trim(),
      ]),
    ).values(),
  ];
  if (
    body.locationAdvantages !== undefined &&
    (!Array.isArray(body.locationAdvantages) ||
      body.locationAdvantages.length > 20)
  )
    throw new Error("Add up to 20 location advantages.");
  values.locationAdvantages = (body.locationAdvantages || []).map((item) => {
    if (
      !item ||
      typeof item !== "object" ||
      typeof item.name !== "string" ||
      item.name.trim().length < 2 ||
      item.name.trim().length > 120 ||
      !db.site.catalogs.locationCategories.some(
        (option) => option.name === item.category,
      ) ||
      !["string", "number"].includes(typeof item.distanceKm) ||
      String(item.distanceKm).trim() === "" ||
      !Number.isFinite(Number(item.distanceKm)) ||
      Number(item.distanceKm) < 0 ||
      Number(item.distanceKm) > 10000
    )
      throw new Error(
        "Each location advantage needs a valid category, place name and distance between 0 and 10,000 km.",
      );
    return {
      category: item.category,
      name: item.name.trim(),
      distanceKm: Number(item.distanceKm),
    };
  });
  values.postedBy = clean(body.postedBy || "Owner");
  if (!["Owner", "Dealer", "Builder"].includes(values.postedBy))
    throw new Error("Choose a valid listing contact type.");
  if (body.listingContact !== undefined) {
    const contact = body.listingContact;
    if (!contact || typeof contact !== "object" || Array.isArray(contact))
      throw new Error("Enter valid public contact details.");
    const name = typeof contact.name === "string" ? contact.name.trim() : "";
    const phone = typeof contact.phone === "string" ? contact.phone.trim() : "";
    const whatsapp =
      typeof contact.whatsapp === "string" ? contact.whatsapp.trim() : "";
    const email = typeof contact.email === "string" ? contact.email.trim() : "";
    if (
      [contact.name, contact.phone, contact.whatsapp, contact.email].some(
        (value) => value !== undefined && typeof value !== "string",
      ) ||
      name.length > 80
    )
      throw new Error("Enter valid public contact details.");
    for (const [label, number] of [
      ["phone", phone],
      ["WhatsApp", whatsapp],
    ]) {
      if (
        number &&
        (number.length > 30 ||
          !/^\+?[\d(). -]+$/.test(number) ||
          !/^\d{7,15}$/.test(number.replace(/\D/g, "")))
      )
        throw new Error(
          `Enter a valid public ${label} number or leave it blank.`,
        );
    }
    if (email && (email.length > 254 || !emailValid(email)))
      throw new Error("Enter a valid public email address or leave it blank.");
    values.listingContact = { name, phone, email };
    if (contact.whatsapp !== undefined)
      values.listingContact.whatsapp = whatsapp;
  }
  const lat = body.latitude ?? body.coordinates?.latitude,
    lon = body.longitude ?? body.coordinates?.longitude;
  const empty = (n) =>
    n === undefined || n === null || (typeof n === "string" && !n.trim());
  values.coordinates = null;
  if (!empty(lat) || !empty(lon)) {
    if (
      empty(lat) ||
      empty(lon) ||
      !["number", "string"].includes(typeof lat) ||
      !["number", "string"].includes(typeof lon) ||
      !Number.isFinite(Number(lat)) ||
      !Number.isFinite(Number(lon)) ||
      Math.abs(Number(lat)) > 90 ||
      Math.abs(Number(lon)) > 180
    )
      throw new Error(
        "Enter a valid latitude and longitude together, or leave both blank.",
      );
    values.coordinates = { latitude: Number(lat), longitude: Number(lon) };
  }
  if (
    values.title.length < 3 ||
    values.city.length < 2 ||
    values.city.toLowerCase() === "india" ||
    values.locality.length < 2 ||
    values.description.length < 30 ||
    !db.site.catalogs.propertyTypes.includes(values.type) ||
    !["buy", "rent"].includes(values.purpose) ||
    !["Ready to move", "Under construction", "Ready to build"].includes(
      values.status,
    ) ||
    !Number.isFinite(values.price) ||
    values.price <= 0 ||
    values.price > 100000000000 ||
    !Number.isFinite(values.area) ||
    values.area <= 0 ||
    values.area > 10000000 ||
    !Number.isInteger(values.bhk) ||
    values.bhk < 0 ||
    values.bhk > 6 ||
    !isListingImage(values.image, uploadsDir)
  )
    throw new Error(
      "Please complete all property details with valid values and an HTTPS image URL.",
    );
  for (const [key, choices] of Object.entries({
    furnishing: ["Unfurnished", "Semi-furnished", "Furnished"],
    transactionType: ["New booking", "Resale"],
  })) {
    if (body[key] !== undefined) {
      if (body[key] !== "" && !choices.includes(body[key]))
        throw new Error(`Choose valid ${key}.`);
      values[key] = body[key];
    }
  }
  for (const key of ["bathrooms", "balconies", "parking"]) {
    if (body[key] !== undefined) {
      if (body[key] === "") {
        values[key] = null;
        continue;
      }
      const number = Number(body[key]);
      if (
        body[key] === null ||
        typeof body[key] === "boolean" ||
        !Number.isInteger(number) ||
        number < 0 ||
        number > 20
      )
        throw new Error(`Enter ${key} between 0 and 20.`);
      values[key] = number;
    }
  }
  if (body.areaUnit !== undefined) values.areaUnit = body.areaUnit;
  if (body.videoUrl !== undefined) {
    if (
      typeof body.videoUrl !== "string" ||
      (body.videoUrl !== "" &&
        (!/^\/uploads\/[a-f0-9-]{36}\.mp4$/.test(body.videoUrl) ||
          !fs.existsSync(path.join(uploadsDir, path.basename(body.videoUrl)))))
    )
      throw new Error("Use an uploaded MP4 video or leave the video empty.");
    values.videoUrl = body.videoUrl;
  }
  if (body.moreDetails !== undefined)
    values.moreDetails = validateMoreDetails(body.moreDetails);
  return values;
};
