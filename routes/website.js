const express = require("express");

// Next.js owns HTML pages, metadata, robots and sitemap. Express serves API uploads.
module.exports = function registerWebsiteRoutes(app, { uploadsDir }) {
  app.use(
    "/uploads",
    express.static(uploadsDir, {
      dotfiles: "deny",
      index: false,
      maxAge: "7d",
      setHeaders: (response) =>
        response.set("Content-Security-Policy", "default-src 'none'; sandbox"),
    }),
  );
  app.use("/uploads", (_request, response) => response.sendStatus(404));

  const frontendOrigin = process.env.FRONTEND_URL || "http://localhost:5173";
  app.get("/{*route}", (request, response) => {
    response.redirect(307, frontendOrigin + request.originalUrl);
  });
};
