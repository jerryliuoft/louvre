import { FaceDescriptor } from '../services/face-recognition.service';

export interface FileWithType {
  name: string;
  path: string;
  /** Absolute path on disk (desktop app only). */
  absPath?: string;
  handle?: FileSystemFileHandle; // browser only
  parentHandle?: FileSystemDirectoryHandle; // browser only
  faces?: FaceDescriptor[]; // Complete descriptor objects including bounding boxes
}
