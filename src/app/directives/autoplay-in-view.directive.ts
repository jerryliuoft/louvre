import {
  DestroyRef,
  Directive,
  ElementRef,
  NgZone,
  OnDestroy,
  OnInit,
  effect,
  inject,
  input,
} from '@angular/core';
import { DisplayService } from '../services/display.service';

/** Preload distance around the viewport where a grid video keeps its media pipeline loaded. */
const VIDEO_LOAD_MARGIN_PX = 600;
const LOW_MEM_VIDEO_LOAD_MARGIN_PX = 120;

/** In low-memory mode, only one grid video decodes/plays at a time. */
let activeSingleVideo: HTMLVideoElement | null = null;

@Directive({
  selector: 'video[appAutoplayInView]',
  standalone: true,
})
export class AutoplayInViewDirective implements OnInit, OnDestroy {
  /** Media URL to attach only while near the viewport, avoiding WebMediaPlayer/file-lock exhaustion. */
  src = input.required<string>({ alias: 'appAutoplayInView' });

  private el = inject<ElementRef<HTMLVideoElement>>(ElementRef);
  private ngZone = inject(NgZone);
  private displayService = inject(DisplayService);
  private destroyRef = inject(DestroyRef);

  private nearObserver?: IntersectionObserver;
  private playObserver?: IntersectionObserver;
  private initialized = false;
  private currentNearMargin = -1;
  private isNearView = false;
  private isInView = false;
  private attachedSrc = '';
  private onLoadedDataListener?: () => void;
  private onMouseEnterListener?: () => void;

  constructor() {
    effect(() => {
      // Re-evaluate source, observer margin, and playback when settings or URL change
      this.src();
      this.displayService.autoplayInView();
      this.displayService.viewerOpen();
      const lowMem = this.displayService.lowMemoryMode();
      if (this.initialized) {
        this.ensureNearObserver(lowMem);
      }
      this.syncSource();
      this.updatePlayback(false);
    });

    this.destroyRef.onDestroy(() => {
      this.cleanup();
    });
  }

  ngOnInit() {
    const video = this.el.nativeElement;
    if (!video) return;

    this.initialized = true;
    const root = video.closest('mat-sidenav-content');

    this.onLoadedDataListener = () => {
      if (this.isInView) {
        this.updatePlayback(false);
      }
    };
    this.onMouseEnterListener = () => {
      if (this.displayService.lowMemoryMode() && this.isInView) {
        this.updatePlayback(true);
      }
    };
    video.addEventListener('loadeddata', this.onLoadedDataListener);
    video.addEventListener('mouseenter', this.onMouseEnterListener);

    this.ngZone.runOutsideAngular(() => {
      this.ensureNearObserver(this.displayService.lowMemoryMode());

      this.playObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.target === video) {
              this.isInView = entry.isIntersecting;
              this.updatePlayback(false);
            }
          }
        },
        {
          root,
          threshold: 0.5,
        },
      );

      this.playObserver.observe(video);
    });
  }

  private ensureNearObserver(lowMem: boolean) {
    const margin = lowMem ? LOW_MEM_VIDEO_LOAD_MARGIN_PX : VIDEO_LOAD_MARGIN_PX;
    if (this.currentNearMargin === margin && this.nearObserver) return;
    this.currentNearMargin = margin;

    const video = this.el.nativeElement;
    if (!video) return;
    const root = video.closest('mat-sidenav-content');

    this.nearObserver?.disconnect();
    this.ngZone.runOutsideAngular(() => {
      this.nearObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.target === video) {
              this.isNearView = entry.isIntersecting;
              this.syncSource();
              if (!this.isNearView) this.updatePlayback(false);
            }
          }
        },
        {
          root,
          rootMargin: `${margin}px 0px`,
        },
      );
      this.nearObserver.observe(video);
    });
  }

  private syncSource() {
    const video = this.el.nativeElement;
    if (!video) return;

    const url = this.src();
    if (this.isNearView && url) {
      if (this.attachedSrc !== url) {
        this.attachedSrc = url;
        video.src = url;
      }
    } else if (this.attachedSrc) {
      this.pauseVideo(video);
      this.attachedSrc = '';
      video.removeAttribute('src');
      video.load();
    }
  }

  private updatePlayback(preferThis: boolean) {
    const video = this.el.nativeElement;
    if (!video) return;

    const lowMem = this.displayService.lowMemoryMode();
    const shouldPlay =
      this.isNearView &&
      this.isInView &&
      this.displayService.autoplayInView() &&
      !this.displayService.viewerOpen();

    if (shouldPlay && this.attachedSrc) {
      if (lowMem) {
        // Only one video plays at a time in low-memory mode.
        if (activeSingleVideo && activeSingleVideo !== video && !activeSingleVideo.paused) {
          if (!preferThis) return;
          activeSingleVideo.pause();
        }
        activeSingleVideo = video;
      }
      if (video.paused) {
        const playPromise = video.play();
        if (playPromise !== undefined) {
          playPromise.catch(() => {
            if (activeSingleVideo === video) activeSingleVideo = null;
          });
        }
      }
    } else {
      this.pauseVideo(video);
    }
  }

  private pauseVideo(video: HTMLVideoElement) {
    if (!video.paused) {
      video.pause();
    }
    if (activeSingleVideo === video) {
      activeSingleVideo = null;
    }
  }

  private cleanup() {
    this.nearObserver?.disconnect();
    this.nearObserver = undefined;
    this.playObserver?.disconnect();
    this.playObserver = undefined;

    const video = this.el.nativeElement;
    if (video) {
      if (this.onLoadedDataListener) {
        video.removeEventListener('loadeddata', this.onLoadedDataListener);
      }
      if (this.onMouseEnterListener) {
        video.removeEventListener('mouseenter', this.onMouseEnterListener);
      }
      this.pauseVideo(video);
      if (this.attachedSrc || video.hasAttribute('src')) {
        this.attachedSrc = '';
        video.removeAttribute('src');
        video.load();
      }
    }
  }

  ngOnDestroy() {
    this.cleanup();
  }
}
