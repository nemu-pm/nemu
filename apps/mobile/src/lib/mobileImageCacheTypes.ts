export type MobileImageCacheSource = {
  uri?: string | null;
  headers?: Record<string, string>;
  cacheKind?: "cover" | "page";
};

export type MobileCachedImageFileAsset = Readonly<{
  kind: "file";
  uri: string;
}>;

export type MobileCachedImageSegment = Readonly<{
  uri: string;
  byteLength: number;
  width: number;
  height: number;
  mimeType: "image/jpeg" | "image/png";
}>;

export type MobileCachedSegmentedImageAsset = Readonly<{
  kind: "segmented-image";
  manifestVersion: 1;
  generation: string;
  manifestUri: string;
  byteLength: number;
  width: number;
  height: number;
  segments: ReadonlyArray<MobileCachedImageSegment>;
}>;

export type MobileCachedImageAsset =
  | MobileCachedImageFileAsset
  | MobileCachedSegmentedImageAsset;
