const http = require("node:http");

// Bind before opening MongoDB: a duplicate backend must never write startup data.
module.exports = function reservePort({ port, localPreview }) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(503, {
        "Content-Type": "application/json",
        "Retry-After": "2",
      });
      res.end(JSON.stringify({ error: "API is starting. Please retry." }));
    });
    server.once("error", reject);
    server.listen(port, localPreview ? "127.0.0.1" : "0.0.0.0", () => {
      server.removeListener("error", reject);
      resolve(server);
    });
  });
};
