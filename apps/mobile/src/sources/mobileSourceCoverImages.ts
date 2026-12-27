import type { MobileProcessedCoverInput } from "./mobileSourceCoverProcessing";

/**
 * Cover processing needs the bounded native file download, which only exists
 * in the native app. Off-device the cover keeps its plain url+headers path.
 */
export async function resolveMobileProcessedCoverUri(
  input: MobileProcessedCoverInput,
): Promise<string | null> {
  void input;
  return null;
}
