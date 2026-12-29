import { Component, computed, effect, signal, ChangeDetectionStrategy } from '@angular/core';
import { FilesService } from '../../../../services/files.service';
import { DisplayService } from '../../../../services/display.service';
import { MediaContainerComponent } from '../../../../components/media-container/media-container.component';
import { EmptyStateComponent } from '../empty-state/empty-state.component';
import { LoadMoreDirective } from '../../../../directives/load-more.directive';
import { SCROLL_BATCH_SIZE, slicePage } from '../../../../utils/pagination';

@Component({
  selector: 'app-item-view',
  standalone: true,
  imports: [MediaContainerComponent, EmptyStateComponent, LoadMoreDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './item-view.component.html',
  styles: [
    `
      .scroll-sentinel {
        flex: 0 0 100%;
        height: 1px;
      }
    `,
  ],
})
export class ItemViewComponent {
  private streamLimit = signal(SCROLL_BATCH_SIZE);

  private pageImages = computed(() =>
    slicePage(
      this.filesService.imagesOrdered(),
      this.displayService.pageIndex(),
      this.displayService.pageSize(),
    ),
  );

  protected visibleImages = computed(() => {
    const items = this.pageImages();
    return this.displayService.pageSize() ? items : items.slice(0, this.streamLimit());
  });

  protected hasMoreToStream = computed(
    () => this.visibleImages().length < this.pageImages().length,
  );

  constructor(
    protected filesService: FilesService,
    protected displayService: DisplayService,
  ) {
    effect(() => {
      this.filesService.currentPath();
      this.filesService.subPathFilter();
      this.displayService.pageSize();
      this.streamLimit.set(SCROLL_BATCH_SIZE);
    });
  }

  protected loadMore() {
    this.streamLimit.update((n) => Math.min(this.pageImages().length, n + SCROLL_BATCH_SIZE));
  }
}
