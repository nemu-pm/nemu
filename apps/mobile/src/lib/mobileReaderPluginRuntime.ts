import type { InstalledSource, LocalSourceLink } from "@/data/schema";
import { mobileInstalledSourceMatchesLink } from "./mobileInstalledSourceKeys";
import { isMobileInstalledSourceDisabled } from "@/sources/mobileSourceRuntime";

export type MobileDualReadSourcePresentation = {
  name?: string;
  icon?: string;
  language?: string;
};

function isSameMobileRuntimeSource(
  a: LocalSourceLink,
  b: LocalSourceLink,
  installedSources: InstalledSource[] = [],
): boolean {
  if (
    installedSources.some(
      (installed) =>
        mobileInstalledSourceMatchesLink(installed, a) &&
        mobileInstalledSourceMatchesLink(installed, b),
    )
  ) {
    return true;
  }
  return a.registryId === b.registryId && a.sourceId === b.sourceId;
}

/**
 * A link whose install the user disabled can never be the dual-read secondary:
 * the executor would refuse it, so it is dropped from the picker instead of
 * being offered and failing on selection. Links with no matching install are
 * left in place — the caller may simply not have loaded the install list.
 */
function isMobileDualReadSourceDisabled(
  link: LocalSourceLink,
  installedSources: InstalledSource[],
): boolean {
  const installed = installedSources.find((item) =>
    mobileInstalledSourceMatchesLink(item, link),
  );
  return installed != null && isMobileInstalledSourceDisabled(installed);
}

export function getMobileDualReadCandidateSources(
  sources: LocalSourceLink[],
  selectedSource: LocalSourceLink | null | undefined,
  installedSources: InstalledSource[] = [],
): LocalSourceLink[] {
  if (!selectedSource) return sources;
  return sources.filter(
    (source) =>
      source.id !== selectedSource.id &&
      !isSameMobileRuntimeSource(source, selectedSource, installedSources) &&
      !isMobileDualReadSourceDisabled(source, installedSources),
  );
}

/** Resolve a linked source's display presentation (name/icon/language) from its InstalledSource. */
export function getMobileDualReadSourcePresentation(
  link: LocalSourceLink,
  installedSources: InstalledSource[] = [],
): MobileDualReadSourcePresentation {
  const installed = installedSources.find((item) =>
    mobileInstalledSourceMatchesLink(item, link),
  );
  const language = installed?.languages && installed.languages.length > 0
    ? installed.languages[0]
    : undefined;
  return { name: installed?.name, icon: installed?.icon, language };
}

/**
 * Pick a default secondary source for the config sheet, mirroring web's
 * `pickDefaultSecondary`: prefer a candidate whose language differs from the
 * primary's; otherwise the first candidate. Returns null if there are none.
 */
export function pickDefaultMobileDualReadSecondary(
  primary: LocalSourceLink | null,
  candidates: LocalSourceLink[],
  installedSources: InstalledSource[] = [],
): LocalSourceLink | null {
  if (!primary || candidates.length === 0) return null;
  const primaryLangs = new Set(
    getMobileDualReadSourcePresentation(primary, installedSources).language
      ? [getMobileDualReadSourcePresentation(primary, installedSources).language!]
      : [],
  );
  if (primaryLangs.size > 0) {
    const diffLang = candidates.find((c) => {
      const lang = getMobileDualReadSourcePresentation(c, installedSources).language;
      return lang != null && !primaryLangs.has(lang);
    });
    if (diffLang) return diffLang;
  }
  return candidates[0] ?? null;
}

