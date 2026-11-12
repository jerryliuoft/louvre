import {
  Directive,
  ElementRef,
  NgZone,
  OnInit,
  OnDestroy,
  effect,
  inject,
  DestroyRef,
} from '@angular/core';
import { DisplayService } from '../services/display.service';

@Directive({
  selector: 'video[appAutoplayInView]',
  standalone: true,
})
export class AutoplayInViewDirective implements OnInit, OnDestroy {
  private el = inject<ElementRef<HTMLVideoElement>>(ElementRef);
  private ngZone = inject(NgZone);
  private displayService = inject(DisplayService);
  private destroyRef = inject(DestroyRef);

  private observer?: IntersectionObserver;
  private isInView = false;
  private onLoadedDataListener?: () => void;

  constructor() {
    effect(() => {
      // Re-evaluate playback when autoplay is toggled or the full-screen viewer opens/closes
      this.displayService.autoplayInView();
      this.displayService.viewerOpen();
      this.updatePlayback();
    });

    this.destroyRef.onDestroy(() => {
      this.cleanup();
    });
  }

  ngOnInit() {
    const video = this.el.nativeElement;
    if (!video) return;

    this.onLoadedDataListener = () => {
      if (this.isInView) {
        this.updatePlayback();
      }
    };
    video.addEventListener('loadeddata', this.onLoadedDataListener);

    this.ngZone.runOutsideAngular(() => {
      this.observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.target === video) {
              this.isInView = entry.isIntersecting;
              this.updatePlayback();
            }
          }
        },
        {
          threshold: 0.5,
        },
      );

      this.observer.observe(video);
    });
  }

  private updatePlayback() {
    const video = this.el.nativeElement;
    if (!video) return;

    if (
      this.isInView &&
      this.displayService.autoplayInView() &&
      !this.displayService.viewerOpen()
    ) {
      if (video.paused) {
        const playPromise = video.play();
        if (playPromise !== undefined) {
          playPromise.catch(() => {
            // Autoplay may be rejected by browser policy or paused before resolving
          });
        }
      }
    } else {
      if (!video.paused) {
        video.pause();
      }
    }
  }

  private cleanup() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = undefined;
    }

    const video = this.el.nativeElement;
    if (video) {
      if (this.onLoadedDataListener) {
        video.removeEventListener('loadeddata', this.onLoadedDataListener);
      }
      if (!video.paused) {
        video.pause();
      }
    }
  }

  ngOnDestroy() {
    this.cleanup();
  }
}
