const fs = require("node:fs");
const path = require("node:path");
const localPreviewDir = path.resolve(__dirname, "../data/local-preview");

module.exports = function resolveDataDir() {
  if (process.env.DATA_DIR) return path.resolve(process.env.DATA_DIR);
  // Preserve storage created before the Next.js migration.
  const existingConfigData = path.join(__dirname, "data");
  if (fs.existsSync(path.join(existingConfigData, "store.json")))
    return existingConfigData;
  return path.resolve(__dirname, "../data");
};

function prepareLocalPreview(sourceDir, previewDir = localPreviewDir) {
  const sourceStore = path.join(sourceDir, "store.json");
  const previewStore = path.join(previewDir, "store.json");
  if (fs.existsSync(previewStore) || !fs.existsSync(sourceStore))
    return previewDir;

  const sourceUploads = path.join(sourceDir, "uploads");
  const previewUploads = path.join(previewDir, "uploads");
  fs.mkdirSync(previewUploads, { recursive: true });
  if (fs.existsSync(sourceUploads)) {
    for (const file of fs.readdirSync(sourceUploads, { withFileTypes: true })) {
      if (file.isFile()) {
        fs.copyFileSync(
          path.join(sourceUploads, file.name),
          path.join(previewUploads, file.name),
        );
      }
    }
  }
  const temporaryStore = `${previewStore}.${process.pid}.tmp`;
  fs.copyFileSync(sourceStore, temporaryStore);
  fs.renameSync(temporaryStore, previewStore);
  return previewDir;
}

module.exports.prepareLocalPreview = prepareLocalPreview;
module.exports.localPreviewDir = localPreviewDir;
