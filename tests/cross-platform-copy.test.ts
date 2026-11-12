import { describe, expect, test } from "bun:test";
import {
  flattenStrings,
  loadMobileCatalogs,
  loadWebCatalogs,
  type Catalogs,
} from "./helpers/locale-strings";

// Web and mobile keep separate catalogs, so the same English string can drift apart in zh
// and ja. Wherever both platforms show one English string, this audit expects the zh and ja
// translations to match too; a wording fix on one platform then fails here until the other
// platform gets it.

// Pairs that still differ today. Align one and delete its line; never add.
const KNOWN_DIVERGENCES = new Set([
  "web:manga.installSourceNamed|mobile:browse.installSourceNamed",
  "web:collections.notFoundDescription|mobile:library.collectionNotFoundDescription",
  "web:titles.manga|mobile:mangaDetail.manga",
  "web:library.sources|mobile:mangaDetail.sources",
  "web:plugin.dualRead.name|mobile:reader.dualReadDialogTitle",
  "web:plugin.dualRead.dialog.description|mobile:reader.dualReadDialogDescription",
  "web:plugin.dualRead.dialog.noLinkedSources|mobile:reader.dualReadDialogNoLinkedSources",
  "web:plugin.dualRead.dialog.chooseChapter|mobile:reader.dualReadDialogChooseChapter",
  "web:plugin.dualRead.dialog.enable|mobile:reader.dualReadDialogEnable",
  "web:plugin.dualRead.dialog.disable|mobile:reader.dualReadDialogDisable",
  "web:plugin.dualRead.name|mobile:reader.dualReadFabLabel",
  "web:manga.chapters|mobile:reader.chapterList",
  "web:plugin.dualRead.dialog.primaryChapter|mobile:reader.chapterListCurrent",
  "web:plugin.dualRead.name|mobile:reader.pluginDualReadName",
  "web:library.sources|mobile:search.sidebarSources",
  "web:signOut.keepDataDescription|mobile:settings.cloudSyncKeepDataDescription",
  "web:signOut.removeDataDescription|mobile:settings.cloudSyncRemoveDataDescription",
  "web:settings.signInDescription|mobile:settings.cloudSyncSignInPrompt",
  "web:sources.merge.sourcesCount|mobile:settings.sourceDirectorySourceCountOne",
  "web:sources.merge.sourcesCount_plural|mobile:settings.sourceDirectorySourceCountOther",
  "web:settings.toggleSourceLabel|mobile:settings.readerPluginSwitch",
  "web:settings.uninstallSourceLabel|mobile:settings.uninstallSourceNamed",
  "web:settings.toggleSourceLabel|mobile:settings.toggleSourceEnabled",
  "web:library.active|mobile:sourceManager.active",
  "web:plugin.japaneseLearning.chat.read|mobile:designExplore.chapterRead",
]);

type Divergence = { id: string; english: string; web: [string, string]; mobile: [string, string] };

function findDivergences(web: Catalogs, mobile: Catalogs): Divergence[] {
  const webEn = flattenStrings(web.en);
  const webZh = flattenStrings(web.zh);
  const webJa = flattenStrings(web.ja);
  const mobileZh = flattenStrings(mobile.zh);
  const mobileJa = flattenStrings(mobile.ja);

  const webKeysByEnglish = new Map<string, string[]>();
  for (const [key, value] of webEn) {
    if (!value.trim()) continue;
    const keys = webKeysByEnglish.get(value) ?? [];
    keys.push(key);
    webKeysByEnglish.set(value, keys);
  }

  const divergences: Divergence[] = [];
  for (const [mobileKey, english] of flattenStrings(mobile.en)) {
    const webKeys = webKeysByEnglish.get(english);
    if (!webKeys) continue;
    const zh = mobileZh.get(mobileKey);
    const ja = mobileJa.get(mobileKey);
    const aligned = webKeys.some((webKey) => webZh.get(webKey) === zh && webJa.get(webKey) === ja);
    if (aligned) continue;
    const webKey = webKeys[0]!;
    divergences.push({
      id: `web:${webKey}|mobile:${mobileKey}`,
      english,
      web: [webZh.get(webKey) ?? "(missing)", webJa.get(webKey) ?? "(missing)"],
      mobile: [zh ?? "(missing)", ja ?? "(missing)"],
    });
  }
  return divergences;
}

function describeDivergence({ id, english, web, mobile }: Divergence): string {
  return `${id} "${english}" zh: web=${web[0]} mobile=${mobile[0]} | ja: web=${web[1]} mobile=${mobile[1]}`;
}

describe("web and mobile translate shared English strings the same way", () => {
  test("no new divergence between the platforms", async () => {
    const divergences = findDivergences(await loadWebCatalogs(), await loadMobileCatalogs());
    const fresh = divergences.filter(({ id }) => !KNOWN_DIVERGENCES.has(id));
    expect(fresh.map(describeDivergence)).toEqual([]);
  });

  test("the known list only names pairs that still differ", async () => {
    const current = new Set(
      findDivergences(await loadWebCatalogs(), await loadMobileCatalogs()).map(({ id }) => id),
    );
    const stale = [...KNOWN_DIVERGENCES].filter((id) => !current.has(id));
    expect(stale, "aligned now; remove from KNOWN_DIVERGENCES").toEqual([]);
  });
});
