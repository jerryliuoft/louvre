import { Component, computed, input, signal, ChangeDetectionStrategy } from '@angular/core';

import { DisplayService } from '../../services/display.service';
import { ImageViewService } from '../../services/image-view.service';
import { FileWithType, isVideo } from '../../models/file.model';
import { ObjectUrlPipe } from '../../pipes/object-url.pipe';
import { AutoplayInViewDirective } from '../../directives/autoplay-in-view.directive';

@Component({
  selector: 'app-media-container',
  standalone: true,
  imports: [ObjectUrlPipe, AutoplayInViewDirective],
  templateUrl: './media-container.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './media-container.component.scss',
})
export class MediaContainerComponent {
  height = computed(() => this.displayService.imageConfigs().height);
  /** Non-zero width reserved before an image decodes so thousands don't pack into one viewport row. */
  placeholderWidth = computed(() => Math.max(40, Math.round((+this.height() || 200) * 0.75)));
  isMuted = computed(() => this.displayService.muted());
  file = input.required<FileWithType>();

  private loadedPath = signal<string | null>(null);
  protected isLoaded = computed(() => this.loadedPath() === this.file().path);

  constructor(
    private displayService: DisplayService,
    protected imageViewService: ImageViewService,
  ) {}

  isImg() {
    return !isVideo(this.file().name);
  }

  protected markLoaded() {
    this.loadedPath.set(this.file().path);
  }
}
