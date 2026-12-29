import {
  Component,
  ChangeDetectionStrategy,
  DestroyRef,
  ElementRef,
  NgZone,
  OnInit,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';

import { DisplayService } from '../../services/display.service';
import { ImageViewService } from '../../services/image-view.service';
import { FileWithType, isVideo } from '../../models/file.model';
import { ObjectUrlPipe } from '../../pipes/object-url.pipe';
import { AutoplayInViewDirective } from '../../directives/autoplay-in-view.directive';

const UNLOAD_MARGIN_NORMAL_PX = 1500;
const UNLOAD_MARGIN_LOW_MEM_PX = 350;
const THUMB_MAX_DISPLAY_HEIGHT = 500;

@Component({
  selector: 'app-media-container',
  standalone: true,
  imports: [ObjectUrlPipe, AutoplayInViewDirective],
  templateUrl: './media-container.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './media-container.component.scss',
})
export class MediaContainerComponent implements OnInit {
  private hostEl = inject<ElementRef<HTMLElement>>(ElementRef);
  private ngZone = inject(NgZone);
  private destroyRef = inject(DestroyRef);

  height = computed(() => this.displayService.imageConfigs().height);
  isMuted = computed(() => this.displayService.muted());
  file = input.required<FileWithType>();

  /** Remember the decoded aspect ratio so off-screen placeholders keep exact layout width. */
  private aspectRatio = signal<number | null>(null);
  protected placeholderWidth = computed(() => {
    const h = +this.height() || 200;
    const ratio = this.aspectRatio() ?? 0.75;
    return Math.max(40, Math.round(h * ratio));
  });

  protected imgVariant = computed<'thumb' | 'full'>(() =>
    this.displayService.lowMemoryMode() || (+this.height() || 200) <= THUMB_MAX_DISPLAY_HEIGHT
      ? 'thumb'
      : 'full',
  );

  private loadedPath = signal<string | null>(null);
  protected isLoaded = computed(() => this.loadedPath() === this.file().path);

  /** Unmounts far-off-screen <img>/<video> elements so WebKit frees decoded bitmaps/decoders. */
  protected isMounted = signal(true);
  private mountObserver?: IntersectionObserver;
  private currentMargin = -1;
  private initialized = false;

  constructor(
    private displayService: DisplayService,
    protected imageViewService: ImageViewService,
  ) {
    effect(() => {
      const lowMem = this.displayService.lowMemoryMode();
      if (this.initialized) {
        this.setupMountObserver(lowMem);
      }
    });

    this.destroyRef.onDestroy(() => {
      this.mountObserver?.disconnect();
      this.mountObserver = undefined;
    });
  }

  ngOnInit() {
    this.initialized = true;
    this.setupMountObserver(this.displayService.lowMemoryMode());
  }

  private setupMountObserver(lowMem: boolean) {
    const margin = lowMem ? UNLOAD_MARGIN_LOW_MEM_PX : UNLOAD_MARGIN_NORMAL_PX;
    if (this.currentMargin === margin && this.mountObserver) return;
    this.currentMargin = margin;

    this.mountObserver?.disconnect();
    const el = this.hostEl.nativeElement;
    const root = el.closest('mat-sidenav-content');

    this.ngZone.runOutsideAngular(() => {
      this.mountObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.target === el) {
              const near = entry.isIntersecting;
              if (this.isMounted() !== near) {
                this.ngZone.run(() => this.isMounted.set(near));
              }
            }
          }
        },
        {
          root,
          rootMargin: `${margin}px 0px`,
        },
      );
      this.mountObserver.observe(el);
    });
  }

  isImg() {
    return !isVideo(this.file().name);
  }

  protected markLoaded(event?: Event) {
    if (event?.target instanceof HTMLImageElement && event.target.naturalHeight > 0) {
      this.aspectRatio.set(event.target.naturalWidth / event.target.naturalHeight);
    }
    this.loadedPath.set(this.file().path);
  }
}
