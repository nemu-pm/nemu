import { requireOptionalNativeModule } from "expo";
import type { NemuBackgroundDownloadsNativeModule } from "./NemuBackgroundDownloads.types";

/** Null in binaries built before this module existed. */
export default requireOptionalNativeModule<NemuBackgroundDownloadsNativeModule>("NemuBackgroundDownloads");
