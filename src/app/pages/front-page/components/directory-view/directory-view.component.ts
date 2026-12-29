import { Component, computed, effect, signal, ChangeDetectionStrategy } from '@angular/core';
import { DecimalPipe } from '@angular/common';

import { FilesService } from '../../../../services/files.service';
import { MediaContainerComponent } from '../../../../components/media-container/media-container.component';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { DisplayService } from '../../../../services/display.service';
import { DirectoryChipsComponent } from '../directory-chips/directory-chips.component';
import { FileWithType, isMedia } from '../../../../models/file.model';
import { EmptyStateComponent } from '../empty-state/empty-state.component';
import { GenericFileItemComponent } from '../../../../components/generic-file-item/generic-file-item.component';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatMenuModule } from '@angular/material/menu';
import { MatDividerModule } from '@angular/material/divider';
import { LoadMoreDirective } from '../../../../directives/load-more.directive';
import {
  FOLDER_STREAM_BATCH_SIZE,
  FolderSlice,
  INITIAL_FOLDER_STREAM_SIZE,
  OTHER_FILES_BATCH_SIZE,
  OTHER_FILES_PREVIEW_SIZE,
  SCROLL_BATCH_SIZE,
  computeFolderSlice,
  inlineFolderPageSize,
  slicePage,
} from '../../../../utils/pagination';

interface FolderRowView {
  path: string;
  mediaTotal: number;
  mediaSlice: FolderSlice<FileWithType>;
  othersTotal: number;
  shownOthers: FileWithType[];
  hiddenOthersCount: number;
}

@Component({
  selector: 'app-directory-view',
  standalone: true,
  imports: [
    DecimalPipe,
    MediaContainerComponent,
    MatIconModule,
    MatButtonModule,
    DirectoryChipsComponent,
    EmptyStateComponent,
    GenericFileItemComponent,
    MatTooltipModule,
    MatMenuModule,
    MatDividerModule,
    LoadMoreDirective,
  ],
  templateUrl: './directory-view.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './directory-view.component.scss',
})
export class DirectoryViewComponent {
  private folderRenderLimit = signal(FOLDER_STREAM_BATCH_SIZE);
  private singleFolderStreamLimit = signal(SCROLL_BATCH_SIZE);
  private expandedFolders = signal<ReadonlyMap<string, number>>(new Map());
  private folderStreamLimits = signal<ReadonlyMap<string, number>>(new Map());
  private otherLimits = signal<ReadonlyMap<string, number>>(new Map());

  protected imageHeight = computed(() => this.displayService.imageConfigs().height);

  private visibleDirectories = computed(() => {
    const dirs = this.filesService.displayedDirectories();
    if (this.filesService.isSingleFolderView()) return dirs;
    const pageSize = this.displayService.pageSize();
    if (pageSize > 0) return slicePage(dirs, this.displayService.pageIndex(), pageSize);
    return dirs.slice(0, this.folderRenderLimit());
  });

  protected hasMoreFolders = computed(
    () =>
      !this.filesService.isSingleFolderView() &&
      this.displayService.pageSize() === 0 &&
      this.visibleDirectories().length < this.filesService.displayedDirectories().length,
  );

  /** Split media vs non-media once per visible-folder change instead of on every CD cycle. */
  private splitDirectories = computed(() =>
    this.visibleDirectories().map(([path, files]) => {
      const media: FileWithType[] = [];
      const others: FileWithType[] = [];
      for (const file of files) {
        if (isMedia(file.name)) media.push(file);
        else others.push(file);
      }
      return { path, media, others };
    }),
  );

  protected folderRows = computed<FolderRowView[]>(() => {
    const isSingle = this.filesService.isSingleFolderView();
    const pageSize = this.displayService.pageSize();
    const pageIndex = this.displayService.pageIndex();
    const previewSize = this.displayService.folderPreviewSize();
    const expanded = this.expandedFolders();
    const streamLimits = this.folderStreamLimits();
    const otherLimits = this.otherLimits();
    const singleLimit = this.singleFolderStreamLimit();
    const perFolderPageSize = inlineFolderPageSize(pageSize);

    return this.splitDirectories().map(({ path, media, others }) => {
      let mediaSlice: FolderSlice<FileWithType>;
      if (isSingle) {
        const shown =
          pageSize > 0 ? slicePage(media, pageIndex, pageSize) : media.slice(0, singleLimit);
        const startOffset = pageSize > 0 ? pageIndex * pageSize : 0;
        mediaSlice = {
          shown,
          total: media.length,
          rangeStart: shown.length ? startOffset + 1 : 0,
          rangeEnd: startOffset + shown.length,
          hiddenCount: 0,
          expanded: false,
          page: 0,
          totalPages: 1,
          hasPrevPage: false,
          hasNextPage: false,
          nextPageCount: 0,
          hasMoreToStream: pageSize === 0 && shown.length < media.length,
        };
      } else {
        mediaSlice = computeFolderSlice(media, {
          previewSize,
          inlinePage: expanded.get(path),
          folderPageSize: perFolderPageSize,
          streamLimit: streamLimits.get(path) ?? INITIAL_FOLDER_STREAM_SIZE,
        });
      }

      const shownOthers = others.slice(0, otherLimits.get(path) ?? OTHER_FILES_PREVIEW_SIZE);
      return {
        path,
        mediaTotal: media.length,
        mediaSlice,
        othersTotal: others.length,
        shownOthers,
        hiddenOthersCount: Math.max(0, others.length - shownOthers.length),
      };
    });
  });

  constructor(
    protected filesService: FilesService,
    protected displayService: DisplayService,
  ) {
    // Reset progressive scroll windows when navigation or paging settings change
    effect(() => {
      this.filesService.currentPath();
      this.filesService.subPathFilter();
      this.displayService.folderDepth();
      this.displayService.folderPreviewSize();
      this.displayService.pageIndex();
      this.displayService.pageSize();

      this.folderRenderLimit.set(FOLDER_STREAM_BATCH_SIZE);
      this.singleFolderStreamLimit.set(SCROLL_BATCH_SIZE);
    });

    // Reset per-folder expansion/streaming when switching folders, depth, or preview setting
    effect(() => {
      this.filesService.currentPath();
      this.filesService.subPathFilter();
      this.displayService.folderDepth();
      this.displayService.folderPreviewSize();

      this.expandedFolders.set(new Map());
      this.folderStreamLimits.set(new Map());
      this.otherLimits.set(new Map());
    });
  }

  protected expandFolder(path: string) {
    const next = new Map(this.expandedFolders());
    next.set(path, 0);
    this.expandedFolders.set(next);
  }

  protected collapseFolder(path: string, folderEl: HTMLElement) {
    const next = new Map(this.expandedFolders());
    next.delete(path);
    this.expandedFolders.set(next);
    this.scrollFolderIntoViewIfAbove(folderEl);
  }

  protected stepFolderPage(
    path: string,
    currentPage: number,
    delta: 1 | -1,
    folderEl: HTMLElement,
  ) {
    const next = new Map(this.expandedFolders());
    next.set(path, Math.max(0, currentPage + delta));
    this.expandedFolders.set(next);
    this.scrollFolderIntoViewIfAbove(folderEl);
  }

  protected streamMoreMedia(path: string, total: number) {
    if (this.filesService.isSingleFolderView()) {
      this.singleFolderStreamLimit.update((n) => Math.min(total, n + SCROLL_BATCH_SIZE));
      return;
    }
    const next = new Map(this.folderStreamLimits());
    const current = next.get(path) ?? INITIAL_FOLDER_STREAM_SIZE;
    next.set(path, Math.min(total, current + SCROLL_BATCH_SIZE));
    this.folderStreamLimits.set(next);
  }

  protected streamMoreFolders() {
    this.folderRenderLimit.update((n) =>
      Math.min(this.filesService.displayedDirectories().length, n + FOLDER_STREAM_BATCH_SIZE),
    );
  }

  protected showMoreOthers(path: string, total: number) {
    const next = new Map(this.otherLimits());
    const current = next.get(path) ?? OTHER_FILES_PREVIEW_SIZE;
    next.set(path, Math.min(total, current + OTHER_FILES_BATCH_SIZE));
    this.otherLimits.set(next);
  }

  /** Keeps the folder header visible if paging/collapsing from the bottom scrolled past it. */
  private scrollFolderIntoViewIfAbove(folderEl: HTMLElement) {
    const scroller = folderEl.closest('mat-sidenav-content');
    const headerHeight = document.querySelector('app-header')?.getBoundingClientRect().height ?? 64;
    const scrollerTop = scroller ? scroller.getBoundingClientRect().top : 0;
    const rect = folderEl.getBoundingClientRect();

    if (rect.top < scrollerTop + headerHeight) {
      const currentScroll = scroller ? scroller.scrollTop : window.scrollY;
      const targetTop = currentScroll + (rect.top - scrollerTop - headerHeight - 8);
      (scroller ?? window).scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    }
  }
}
