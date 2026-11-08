import { FaceDescriptor } from '../services/face-recognition.service';

export interface FileWithType {
  name: string;
  /** Path relative to the opened root folder, forward slashes. */
  path: string;
  /** Absolute path on disk. */
  absPath: string;
  faces?: FaceDescriptor[]; // Complete descriptor objects including bounding boxes
}
