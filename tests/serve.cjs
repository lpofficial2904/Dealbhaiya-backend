// Isolated HTTP fixtures use their temporary DATA_DIR, never the normal CLI.
if (process.env.MONGODB_URI || !process.env.DATA_DIR)
  throw new Error("The test HTTP server requires isolated local storage.");
const app = require("../server");
app.listen(Number(process.env.PORT), "127.0.0.1");
