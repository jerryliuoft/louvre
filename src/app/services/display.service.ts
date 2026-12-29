import { Injectable, effect, signal } from '@angular/core';

const STORAGE_KEY = 'displayService';

interface ImageConfigs {
  width: string;
  height: string;
  loading: 'auto' | 'lazy' | 'eager' | undefined;
}

/** The settings kept between runs. */
interface SavedSettings {
  pageSize: number;
  folderPreviewSize: number;
  folderDepth: number | null;
  muted: boolean;
  autoplayInView: boolean;
  lowMemoryMode: boolean;
  imageConfigs: ImageConfigs;
}

/** Auto-enable low-memory mode on constrained Linux devices (e.g. Switch / Pi) by default. */
function defaultLowMemoryMode(): boolean {
  if (typeof navigator === 'undefined') return false;
  const cores = navigator.hardwareConcurrency ?? 8;
  return /Linux/i.test(navigator.userAgent) && cores <= 4;
}

/** Reads the saved settings. Corrupt or missing data must not stop the app from starting. */
function loadSaved(): Record<string, unknown> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return saved && typeof saved === 'object' ? (saved as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;
const count = (value: unknown, fallback: number) => (isCount(value) ? value : fallback);
const flag = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);

@Injectable({
  providedIn: 'root',
})
export class DisplayService {
  private saved = loadSaved();

  pageSize = signal(count(this.saved['pageSize'], 50)); // items per page; 0 = no limit
  pageIndex = signal(0); // current page number
  folderPreviewSize = signal(count(this.saved['folderPreviewSize'], 5)); // items previewed per folder; 0 = all
  /**
   * Folder view depth below the current folder: 0 = one flat grid of everything, N = one group per
   * folder N levels down (deeper folders merged in), null = every folder separate.
   */
  folderDepth = signal<number | null>(
    count(this.saved['folderDepth'], -1) < 0 ? null : (this.saved['folderDepth'] as number),
  );
  muted = signal(flag(this.saved['muted'], true)); // Global mute preference for video playback
  autoplayInView = signal(flag(this.saved['autoplayInView'], true)); // Autoplay videos when they are in view
  lowMemoryMode = signal(flag(this.saved['lowMemoryMode'], defaultLowMemoryMode()));
  viewerOpen = signal(false); // Full-screen viewer is showing; grid videos stay paused

  // configurations for the images
  imageConfigs = signal<ImageConfigs>({
    width: 'auto',
    height: '200',
    loading: 'lazy',
    ...(this.saved['imageConfigs'] && typeof this.saved['imageConfigs'] === 'object'
      ? (this.saved['imageConfigs'] as Partial<ImageConfigs>)
      : {}),
  });

  constructor() {
    effect(() => {
      const config: SavedSettings = {
        imageConfigs: this.imageConfigs(),
        pageSize: this.pageSize(),
        folderPreviewSize: this.folderPreviewSize(),
        folderDepth: this.folderDepth(),
        muted: this.muted(),
        autoplayInView: this.autoplayInView(),
        lowMemoryMode: this.lowMemoryMode(),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    });
  }
}
