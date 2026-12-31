import type { ModelUpload } from "./modelFiles";
import type { TextureSize } from "./textureSize";

export interface InboxFile {
  name: string;
  size: number;
  inboxToken: string;
  dimensions?: TextureSize;
}
export type ImportFile = File | InboxFile;
export interface InboxBatch {
  primary: InboxFile;
  formats: InboxFile[];
  materials: ModelUpload["materials"];
  source: string;
  companions?: InboxFile[];
}
