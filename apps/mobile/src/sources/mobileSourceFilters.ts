import type { InstalledSource } from "@/data/schema";
import { toSearchSourceDisplay, type SearchSourceDisplay } from "@/lib/mobileSearch";
import {
  type Filter,
  type MobileSourceExecutorOptions,
  type MobileSourceExecutorRuntime,
} from "./mobileSourceExecutor";
import {
  type MobileSourceSessionCache,
  prepareMobileSourceSession,
} from "./mobileSourceExecutorCache";

export type MobileSourceFiltersResult =
  | {
      status: "ready";
      source: SearchSourceDisplay;
      runtime: MobileSourceExecutorRuntime;
      filters: Filter[];
    }
  | {
      status: "blocked";
      source: SearchSourceDisplay;
      reason: string;
      detail: string;
    };

export type MobileSourceFiltersOptions = {
  getSourceSettings?: (sourceKey: string, source: InstalledSource) => Promise<Record<string, unknown>>;
  executor?: Pick<MobileSourceExecutorOptions, "bridge" | "readBytes">;
  sessionCache?: MobileSourceSessionCache;
};

export async function fetchMobileSourceFilters(
  source: InstalledSource,
  options: MobileSourceFiltersOptions = {}
): Promise<MobileSourceFiltersResult> {
  const display = toSearchSourceDisplay(source);
  const { normalized, settings, cache } = await prepareMobileSourceSession(
    source,
    options,
  );

  return cache.withSession(
    normalized,
    { ...options.executor, settings },
    async (session): Promise<MobileSourceFiltersResult> => {
      if (session.status === "blocked") {
        return {
          status: "blocked",
          source: display,
          reason: session.reason,
          detail: session.detail,
        };
      }

      return {
        status: "ready",
        source: display,
        runtime: session.runtime,
        filters: await session.source.getFilters(),
      };
    },
  );
}
