const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const createCors = require("../middleware/cors");

let server, origin;
before(async () => {
  process.env.ADMIN_URL = "https://admin.example.test";
  process.env.FRONTEND_URL = "https://website.example.test";
  process.env.CORS_ORIGINS = "https://preview.example.test";
  process.env.ADMIN_CORS_ORIGINS = "https://admin-preview.example.test";
  const app = express();
  app.use(createCors({ site: "https://website.example.test" }));
  app.use(express.json());
  app.use((_req, res) => res.json({ ok: true }));
  server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

test("allowed website and local origins receive credentialed CORS and Vary headers", async () => {
  for (const value of [
    "https://website.example.test",
    "https://preview.example.test",
    "http://localhost:5173",
    "http://127.0.0.1:5174",
  ]) {
    const response = await fetch(origin + "/api/site", {
      headers: { Origin: value },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), value);
    assert.equal(
      response.headers.get("access-control-allow-credentials"),
      "true",
    );
    assert.match(response.headers.get("vary"), /Origin/);
    await response.arrayBuffer();
  }
});

test("preflight succeeds before authenticated routes, including brochure and upload requests", async () => {
  for (const route of [
    "/api/admin/properties",
    "/api/admin/brochures",
    "/uploads/example.pdf",
  ]) {
    const response = await fetch(origin + route, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:5174",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,authorization",
      },
    });
    assert.equal(response.status, 204);
    assert.match(response.headers.get("access-control-allow-methods"), /POST/);
    assert.match(
      response.headers.get("access-control-allow-headers"),
      /Content-Type/,
    );
  }
});

test("website origins cannot become admin origins and unrelated origins remain rejected", async () => {
  for (const value of [
    "https://website.example.test",
    "http://localhost:5173",
    "https://unrelated.example",
  ]) {
    const response = await fetch(origin + "/api/admin/auth/login", {
      method: "OPTIONS",
      headers: { Origin: value, "Access-Control-Request-Method": "POST" },
    });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    await response.arrayBuffer();
  }
  const allowed = await fetch(origin + "/api/admin/auth/me", {
    headers: { Origin: "https://admin-preview.example.test" },
  });
  assert.equal(allowed.status, 200);
  await allowed.arrayBuffer();
});

test("trusted cross-site writes are allowed while untrusted or missing-origin browser writes fail", async () => {
  const trusted = await fetch(origin + "/api/properties", {
    method: "POST",
    headers: {
      Origin: "https://website.example.test",
      "Sec-Fetch-Site": "cross-site",
    },
  });
  assert.equal(trusted.status, 200);
  await trusted.arrayBuffer();
  const missing = await fetch(origin + "/api/properties", {
    method: "POST",
    headers: { "Sec-Fetch-Site": "cross-site" },
  });
  assert.equal(missing.status, 403);
  await missing.arrayBuffer();
  const invalid = await fetch(origin + "/api/site", {
    method: "OPTIONS",
    headers: {
      Origin: "http://localhost:5173",
      "Access-Control-Request-Method": "TRACE",
    },
  });
  assert.equal(invalid.status, 403);
  await invalid.arrayBuffer();
});
