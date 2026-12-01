function activityStats(properties, sent, received, visibleIds) {
  const enquiries = received.filter((entry) => entry.kind !== "visit");
  const leads = enquiries.filter((entry) => entry.status !== "spam");
  return {
    propertyCount: properties.length,
    publishedCount: properties.filter((entry) => visibleIds.has(entry.id))
      .length,
    draftCount: properties.filter(
      (entry) => entry.publicationStatus === "draft",
    ).length,
    archivedCount: properties.filter(
      (entry) => entry.publicationStatus === "archived",
    ).length,
    enquiriesSent: sent.filter((entry) => entry.kind !== "visit").length,
    enquiriesReceived: enquiries.length,
    leadCount: leads.length,
    uniqueLeadCount: new Set(
      leads.map(
        (entry) => entry.senderId || entry.email || entry.phone || entry.id,
      ),
    ).size,
    visitsSent: sent.filter((entry) => entry.kind === "visit").length,
    visitsReceived: received.filter((entry) => entry.kind === "visit").length,
    newLeadCount: leads.filter(
      (entry) => !entry.status || entry.status === "new",
    ).length,
  };
}

module.exports = function adminUsers({ db, allProperties, publicUser }) {
  const visibleIds = new Set(allProperties().map((entry) => entry.id));
  return db.users.map((user) => ({
    ...publicUser(user),
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt || null,
    ...activityStats(
      db.properties.filter((entry) => entry.ownerId === user.id),
      db.enquiries.filter((entry) => entry.senderId === user.id),
      db.enquiries.filter((entry) => entry.ownerId === user.id),
      visibleIds,
    ),
  }));
};
module.exports.activityStats = activityStats;
