// Aidoku source adapter for nemu
export { createAidokuMangaSource, type BrowsableSource, type CreateAidokuSourceResult, hasHomeBeenRefreshed, markHomeRefreshed } from "./adapter";
export { AidokuUrlRegistry, AIDOKU_REGISTRIES } from "./url-registry";

// Re-export from @nemu.pm/aidoku-runtime
export { extractAix, loadSource, type AsyncAidokuSource } from "@nemu.pm/aidoku-runtime";

// Re-export types from @nemu.pm/aidoku-runtime for convenience
export type {
  Manga,
  Chapter,
  Page,
  MangaPageResult,
  SourceManifest,
  SourceInfo,
  Filter,
  FilterValue,
  FilterInfo,
  Listing,
  HomeLayout,
  HomeComponent,
  HomeComponentValue,
} from "@nemu.pm/aidoku-runtime";

export { FilterType, MangaStatus, Viewer, CloudflareBlockedError } from "@nemu.pm/aidoku-runtime";
