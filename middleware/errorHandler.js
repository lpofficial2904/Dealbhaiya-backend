module.exports = function errorHandler(err, req, res, _next) {
  console.error(err.message);
  if (err.cause)
    console.error(
      JSON.stringify({
        cause: err.cause.name,
        code: err.cause.code,
        message: String(err.cause.message)
          .replaceAll(process.env.MONGODB_URI || "[unset-uri]", "[redacted]")
          .replace(/mongodb(?:\+srv)?:\/\/\S+/gi, "[redacted]")
          .slice(0, 500),
      }),
    );
  const status = [400, 413, 503].includes(err.status) ? err.status : 500;
  res.status(status).json({
    error:
      status === 413
        ? req.path === "/api/uploads"
          ? "File is too large. Maximum photo size is 5 MB."
          : "The submitted content is too large."
        : status === 503
          ? "Database is unavailable. Your save could not be confirmed. Please retry after the connection is restored."
          : status === 400
            ? "Invalid request body."
            : "Unable to complete the request. Please try again.",
  });
};
