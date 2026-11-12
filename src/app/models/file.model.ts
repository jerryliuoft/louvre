export interface FileWithType {
  name: string;
  /** Path relative to the opened root folder, forward slashes. */
  path: string;
  /** Absolute path on disk. */
  absPath: string;
}
