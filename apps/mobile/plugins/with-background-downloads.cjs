const { withInfoPlist } = require("expo/config-plugins");

// Continued processing tasks (iOS 26+) take a bundle-ID-prefixed identifier;
// `.*` lets each download session submit under a fresh suffix
// (nemu-background-downloads; WWDC25 "Finish tasks in the background").
const DOWNLOADS_TASK_IDENTIFIER = "$(PRODUCT_BUNDLE_IDENTIFIER).downloads.*";

function applyBackgroundDownloads(infoPlist) {
  const identifiers = Array.isArray(infoPlist.BGTaskSchedulerPermittedIdentifiers)
    ? infoPlist.BGTaskSchedulerPermittedIdentifiers
    : [];
  if (!identifiers.includes(DOWNLOADS_TASK_IDENTIFIER)) {
    infoPlist.BGTaskSchedulerPermittedIdentifiers = [...identifiers, DOWNLOADS_TASK_IDENTIFIER];
  }
  return infoPlist;
}

function withBackgroundDownloads(config) {
  return withInfoPlist(config, (plistConfig) => {
    plistConfig.modResults = applyBackgroundDownloads(plistConfig.modResults);
    return plistConfig;
  });
}

module.exports = withBackgroundDownloads;
module.exports.applyBackgroundDownloads = applyBackgroundDownloads;
