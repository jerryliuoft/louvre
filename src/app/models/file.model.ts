export interface FileWithType {
  name: string;
  /** Path relative to the opened root folder, forward slashes. */
  path: string;
  /** Absolute path on disk. */
  absPath: string;
}

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'apng', 'avif', 'gif', 'svg', 'webp']);
const VIDEO_EXTENSIONS = new Set(['webm', 'mp4', 'mkv', 'ogg', 'mov']);

/** Lower-case extension without the dot, or '' if the name has none. */
function extension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot === -1 ? '' : filename.slice(dot + 1).toLowerCase();
}

export function isVideo(filename: string): boolean {
  return VIDEO_EXTENSIONS.has(extension(filename));
}

/** True for the photo and video types Louvre can show. */
export function isMedia(filename: string): boolean {
  const ext = extension(filename);
  return IMAGE_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext);
}
