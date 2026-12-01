const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const { randomUUID } = require("node:crypto");

module.exports = function registerUploadRoutes(
  app,
  { requireAuth, requireAdmin, rateLimit, uploadsDir },
) {
  const upload = [
    express.raw({ type: "application/octet-stream", limit: "5mb" }),
    (req, res) => {
      const bytes = req.body;
      if (!Buffer.isBuffer(bytes))
        return res
          .status(400)
          .json({ error: "Please select a JPEG, PNG or WebP photo." });
      let ext;
      if (
        bytes.length > 12 &&
        bytes[0] === 0xff &&
        bytes[1] === 0xd8 &&
        bytes[2] === 0xff
      )
        ext = "jpg";
      else if (
        bytes.length > 24 &&
        bytes
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
        bytes.toString("ascii", 12, 16) === "IHDR"
      )
        ext = "png";
      else if (
        bytes.length > 12 &&
        bytes.toString("ascii", 0, 4) === "RIFF" &&
        bytes.toString("ascii", 8, 12) === "WEBP"
      )
        ext = "webp";
      if (!ext)
        return res.status(400).json({
          error: "Only JPEG, PNG or WebP photos up to 5 MB are supported.",
        });
      const filename = `${randomUUID()}.${ext}`;
      fs.writeFileSync(path.join(uploadsDir, filename), bytes);
      res.status(201).json({ url: `/uploads/${filename}` });
    },
  ];
  app.post("/api/uploads", requireAuth, rateLimit(30, 60 * 60 * 1000), ...upload);
  // A complete listing can have 32 gallery, 6 plan and 8 amenity photos.
  app.post("/api/admin/uploads", requireAdmin, rateLimit(120, 60 * 60 * 1000), ...upload);
  const video = [
    rateLimit(10, 60 * 60 * 1000),
    express.raw({ type: "application/octet-stream", limit: "10mb" }),
    (req, res) => {
      const bytes = req.body;
      if (
        !Buffer.isBuffer(bytes) ||
        bytes.length < 16 ||
        bytes.toString("ascii", 4, 8) !== "ftyp"
      )
        return res
          .status(400)
          .json({ error: "Select an MP4 video up to 10 MB." });
      const filename = `${randomUUID()}.mp4`;
      fs.writeFileSync(path.join(uploadsDir, filename), bytes);
      res.status(201).json({ url: `/uploads/${filename}` });
    },
  ];
  app.post("/api/admin/videos", requireAdmin, ...video);
  app.post("/api/videos", requireAuth, ...video);
};
