import type { NemuBackgroundDownloadsNativeModule } from "./NemuBackgroundDownloads.types";

/** Web and the Bun test runner have no background execution. */
const NemuBackgroundDownloadsModule: NemuBackgroundDownloadsNativeModule | null = null;
export default NemuBackgroundDownloadsModule;
