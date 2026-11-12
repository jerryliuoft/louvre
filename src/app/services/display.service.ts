import { Injectable, signal, effect } from '@angular/core';

@Injectable({
  providedIn: 'root',
})
export class DisplayService {
  pageSize = signal(50); // how many images to display
  pageIndex = signal(0); // current page number
  folderPreviewSize = signal(5); // Number of images to show on the folder preview
  /**
   * Folder view depth below the current folder: 0 = one flat grid of everything, N = one group per
   * folder N levels down (deeper folders merged in), null = every folder separate.
   */
  folderDepth = signal<number | null>(null);
  muted = signal(true); // Global mute preference for video playback
  autoplayInView = signal(true); // Autoplay videos when they are in view
  viewerOpen = signal(false); // Full-screen viewer is showing; grid videos stay paused

  // configurations for the images
  imageConfigs = signal<{
    width: string;
    height: string;
    loading: 'auto' | 'lazy' | 'eager' | undefined;
  }>({
    width: 'auto',
    height: '200',
    loading: 'lazy',
  });

  constructor() {
    effect(() => {
      const config = {
        imageConfigs: this.imageConfigs(),
        pageSize: this.pageSize(),
        folderPreviewSize: this.folderPreviewSize(),
        folderDepth: this.folderDepth(),
        muted: this.muted(),
        autoplayInView: this.autoplayInView(),
      };
      localStorage.setItem('displayService', JSON.stringify(config));
    });

    const prevJSONConfig = localStorage.getItem('displayService');
    if (prevJSONConfig) {
      const config = JSON.parse(prevJSONConfig);
      this.pageSize.set(config.pageSize);
      this.folderPreviewSize.set(config.folderPreviewSize);
      this.folderDepth.set(config.folderDepth ?? null);
      this.imageConfigs.set(config.imageConfigs);
      this.muted.set(config.muted ?? true);
      this.autoplayInView.set(config.autoplayInView ?? true);
    }
  }
}
