const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const { randomUUID } = require("node:crypto");

module.exports = function registerBrochures(
  app,
  { requireAuth, requireAdmin, rateLimit, uploadsDir, allProperties },
) {
  const upload = [
    rateLimit(15, 3600000),
    express.raw({ type: "application/pdf", limit: "10mb" }),
    (req, res) => {
      const bytes = req.body;
      if (
        !Buffer.isBuffer(bytes) ||
        bytes.length < 20 ||
        !bytes.subarray(0, 8).toString("ascii").startsWith("%PDF-") ||
        !bytes.subarray(-2048).includes(Buffer.from("%%EOF"))
      )
        return res
          .status(400)
          .json({ error: "Upload a valid PDF brochure up to 10 MB." });
      const filename = `${randomUUID()}.pdf`;
      fs.writeFileSync(path.join(uploadsDir, filename), bytes);
      res.status(201).json({ url: `/uploads/${filename}` });
    },
  ];
  app.post("/api/brochures", requireAuth, ...upload);
  app.post("/api/admin/brochures", requireAdmin, ...upload);
  app.get("/api/properties/:id/brochure", (req, res) => {
    const property = allProperties().find((p) => p.id === req.params.id);
    if (
      !property ||
      !/^\/uploads\/[a-f0-9-]{36}\.pdf$/.test(property.brochureUrl || "")
    )
      return res
        .status(404)
        .json({ error: "A brochure has not been provided for this listing." });
    const file = path.join(uploadsDir, path.basename(property.brochureUrl));
    if (!fs.existsSync(file))
      return res.status(404).json({ error: "Brochure file is unavailable." });
    const name = `${
      property.title
        .replace(/[^a-zA-Z0-9 -]/g, "")
        .trim()
        .slice(0, 80) || "property"
    }-brochure.pdf`;
    res.set({
      "Content-Type": "application/pdf",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "no-store",
    });
    if (req.query.download === "1") return res.download(file, name);
    res.set("Content-Disposition", `inline; filename="${name}"`);
    res.sendFile(file);
  });
};
