import { Directive, ElementRef, NgZone, OnDestroy, OnInit, inject, output } from '@angular/core';

/** Distance ahead of the visible scroll area where the next batch starts rendering. */
const PRELOAD_MARGIN_PX = 600;

/**
 * Sentinel placed at the end of a progressively rendered list. Emits `loadMore` at most once per
 * animation frame while within `PRELOAD_MARGIN_PX` of the scroll viewport, and re-checks on the
 * next frame in case a tall monitor or tiny thumbnail size wasn't filled by a single batch.
 */
@Directive({
  selector: '[appLoadMore]',
  standalone: true,
})
export class LoadMoreDirective implements OnInit, OnDestroy {
  loadMore = output<void>();

  private el = inject<ElementRef<HTMLElement>>(ElementRef);
  private ngZone = inject(NgZone);
  private root: Element | null = null;
  private observer?: IntersectionObserver;
  private intersecting = false;
  private emitRafId: number | null = null;
  private recheckRafId: number | null = null;

  ngOnInit() {
    const target = this.el.nativeElement;
    this.root = target.closest('mat-sidenav-content');

    this.ngZone.runOutsideAngular(() => {
      this.observer = new IntersectionObserver(
        (entries) => {
          this.intersecting = entries.some((e) => e.isIntersecting);
          if (this.intersecting) this.scheduleEmit();
          else this.cancelPending();
        },
        {
          root: this.root,
          rootMargin: `${PRELOAD_MARGIN_PX}px 0px`,
        },
      );
      this.observer.observe(target);
    });
  }

  private scheduleEmit() {
    if (this.emitRafId !== null) return;
    this.emitRafId = requestAnimationFrame(() => {
      this.emitRafId = null;
      if (!this.intersecting) return;

      this.ngZone.run(() => this.loadMore.emit());

      // IntersectionObserver won't fire again if the sentinel stayed inside the margin after
      // adding a batch, so check its new position on the next frame once layout has updated.
      this.recheckRafId = requestAnimationFrame(() => {
        this.recheckRafId = null;
        if (!this.intersecting) return;
        const rootBottom = this.root
          ? this.root.getBoundingClientRect().bottom
          : window.innerHeight;
        const targetTop = this.el.nativeElement.getBoundingClientRect().top;
        if (targetTop <= rootBottom + PRELOAD_MARGIN_PX) {
          this.scheduleEmit();
        }
      });
    });
  }

  private cancelPending() {
    if (this.emitRafId !== null) {
      cancelAnimationFrame(this.emitRafId);
      this.emitRafId = null;
    }
    if (this.recheckRafId !== null) {
      cancelAnimationFrame(this.recheckRafId);
      this.recheckRafId = null;
    }
  }

  ngOnDestroy() {
    this.cancelPending();
    this.observer?.disconnect();
    this.observer = undefined;
  }
}
