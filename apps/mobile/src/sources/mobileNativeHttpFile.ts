import { throwIfMobileNativeHttpAborted } from "./mobileNativeHttpAbort";
import type {
  MobileNativeHttpDownloadResponse,
  MobileNativeHttpFileRequest,
} from "./mobileNativeHttpTypes";

/**
 * Native-only. There are no temporary download files to release off-device.
 */
export function releaseMobileNativeHttpFile(fileUri: string | null): void {
  void fileUri;
}

/** Native-only. The base module deliberately has no browser download fallback. */
export async function downloadMobileNativeHttpFile(
  request: MobileNativeHttpFileRequest,
  signal?: AbortSignal | null,
): Promise<MobileNativeHttpDownloadResponse> {
  void request;
  throwIfMobileNativeHttpAborted(signal);
  throw new Error(
    "Native source file downloads are only available in the mobile native app.",
  );
}
