import type { ModelUpload } from "./modelFiles";

export interface InboxFile {
  name: string;
  size: number;
  inboxToken: string;
}
export type ImportFile = File | InboxFile;
export interface InboxBatch {
  primary: InboxFile;
  formats: InboxFile[];
  materials: ModelUpload["materials"];
  source: string;
  companions?: InboxFile[];
}
