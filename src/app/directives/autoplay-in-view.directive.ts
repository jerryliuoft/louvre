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
  private isNearView = false;
  private isInView = false;
  private attachedSrc = '';
  private onLoadedDataListener?: () => void;

  constructor() {
    effect(() => {
      // Re-evaluate source and playback when URL, autoplay, or full-screen viewer state changes
      this.src();
      this.displayService.autoplayInView();
      this.displayService.viewerOpen();
      this.syncSource();
      this.updatePlayback();
    });

    this.destroyRef.onDestroy(() => {
      this.cleanup();
    });
  }

  ngOnInit() {
    const video = this.el.nativeElement;
    if (!video) return;

    const root = video.closest('mat-sidenav-content');

    this.onLoadedDataListener = () => {
      if (this.isInView) {
        this.updatePlayback();
      }
    };
    video.addEventListener('loadeddata', this.onLoadedDataListener);

    this.ngZone.runOutsideAngular(() => {
      this.nearObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.target === video) {
              this.isNearView = entry.isIntersecting;
              this.syncSource();
              if (!this.isNearView) this.updatePlayback();
            }
          }
        },
        {
          root,
          rootMargin: `${VIDEO_LOAD_MARGIN_PX}px 0px`,
        },
      );

      this.playObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.target === video) {
              this.isInView = entry.isIntersecting;
              this.updatePlayback();
            }
          }
        },
        {
          root,
          threshold: 0.5,
        },
      );

      this.nearObserver.observe(video);
      this.playObserver.observe(video);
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
      if (!video.paused) video.pause();
      this.attachedSrc = '';
      video.removeAttribute('src');
      video.load();
    }
  }

  private updatePlayback() {
    const video = this.el.nativeElement;
    if (!video) return;

    if (
      this.isNearView &&
      this.isInView &&
      this.displayService.autoplayInView() &&
      !this.displayService.viewerOpen()
    ) {
      if (video.paused && this.attachedSrc) {
        const playPromise = video.play();
        if (playPromise !== undefined) {
          playPromise.catch(() => {
            // Autoplay may be rejected by browser policy or paused before resolving
          });
        }
      }
    } else if (!video.paused) {
      video.pause();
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
      if (!video.paused) {
        video.pause();
      }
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
