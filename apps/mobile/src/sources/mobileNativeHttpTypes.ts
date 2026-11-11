import type {
  NemuAidokuHttpClientStatus,
  NemuAidokuHttpFileRequest,
  NemuAidokuHttpFileResponse,
  NemuAidokuHttpResponseMode,
} from "../../modules/nemu-aidoku/src/NemuAidoku.types";

export type MobileNativeHttpStatus = NemuAidokuHttpClientStatus;

export type MobileNativeFetchResponse = {
  ok: boolean;
  status: number;
  headers: Record<string, string>;
  body: string;
  bytes: Uint8Array;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
  arrayBuffer: () => Promise<ArrayBuffer>;
};

export type MobileNativeFetchInit = RequestInit & {
  responseMode?: NemuAidokuHttpResponseMode;
  maxResponseBytes?: number;
  requireHttps?: boolean;
  /**
   * Source cookie scope (profile-scoped execution key). Requests carrying it
   * share that source's cookie jar and receive its scoped local-network grant.
   */
  cookieScope?: string;
  /** false: return a 3xx response instead of following it. */
  followRedirects?: boolean;
};

export type MobileNativeHttpFileRequest = Omit<
  NemuAidokuHttpFileRequest,
  "requestId"
>;
type MobileNativeHttpResponseBase = Omit<
  NemuAidokuHttpFileResponse,
  | "kind"
  | "fileUri"
  | "byteLength"
  | "manifestVersion"
  | "imageWidth"
  | "imageHeight"
  | "imageSegments"
>;

export type MobileNativeHttpFileResponse = MobileNativeHttpResponseBase & {
  kind: "file";
  fileUri: string;
  byteLength: number;
};

export type MobileNativeHttpImageSegment = Readonly<{
  fileUri: string;
  byteLength: number;
  width: number;
  height: number;
  mimeType: "image/jpeg" | "image/png";
}>;

export type MobileNativeHttpSegmentedImageResponse =
  MobileNativeHttpResponseBase & {
    kind: "segmented-image";
    byteLength: number;
    manifestVersion: 1;
    imageWidth: number;
    imageHeight: number;
    imageSegments: MobileNativeHttpImageSegment[];
  };

export type MobileNativeHttpDownloadResponse =
  | MobileNativeHttpFileResponse
  | MobileNativeHttpSegmentedImageResponse;
