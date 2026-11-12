import {
  Component,
  EventEmitter,
  Output,
  effect,
  ViewChild,
  ChangeDetectionStrategy,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatToolbarModule } from '@angular/material/toolbar';
import { FilesService } from '../../../../services/files.service';
import { DisplayService } from '../../../../services/display.service';
import { MatPaginatorModule, PageEvent, MatPaginator } from '@angular/material/paginator';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressBarModule } from '@angular/material/progress-bar';

@Component({
  selector: 'app-header',
  standalone: true,
  imports: [
    MatToolbarModule,
    MatButtonModule,
    MatIconModule,
    MatPaginatorModule,
    MatMenuModule,
    MatTooltipModule,
    MatProgressBarModule,
  ],
  templateUrl: './header.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: [
    `
      .depth-btn {
        border-radius: 16px;
        border-color: rgba(255, 255, 255, 0.2);
        color: inherit;
      }
      .depth-hint {
        margin-left: 12px;
        font-size: 12px;
        opacity: 0.6;
      }
      .move-progress-bar {
        background-color: #31363f;
        color: #eeeeee;
        padding: 6px 16px 8px 16px;
        box-shadow: 0 2px 4px rgba(0, 0, 0, 0.3);
      }
      .move-progress-info {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 13px;
        margin-bottom: 6px;
      }
      .move-progress-count {
        margin-left: auto;
        font-size: 12px;
        color: #76abae;
        font-weight: 500;
      }
    `,
  ],
})
export class HeaderComponent {
  @Output() toggleMenuEvent = new EventEmitter<void>();
  @ViewChild(MatPaginator) paginator?: MatPaginator;

  constructor(
    protected filesService: FilesService,
    protected displayService: DisplayService,
  ) {
    effect(() => {
      // Re-run whenever the directory changes
      this.filesService.subPathFilter();
      this.filesService.currentPath();

      // Ensure the paginator visually resets to 0
      if (this.paginator) {
        this.paginator.pageIndex = 0;
      }

      // Scroll to top when directory changes
      const container =
        document.querySelector('mat-sidenav-content') ||
        document.querySelector('.mat-drawer-content');
      if (container) {
        container.scrollTo({ top: 0, behavior: 'instant' });
      } else {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
    });
  }
  async selectDirectory() {
    this.filesService.pickNewDirectory();
  }
  async randomize() {
    this.filesService.randomize();
  }
  handlePageEvent(event: PageEvent) {
    this.displayService.pageIndex.set(event.pageIndex);
    this.displayService.pageSize.set(event.pageSize);

    // Scroll the content container back to the top
    const container =
      document.querySelector('mat-sidenav-content') ||
      document.querySelector('.mat-drawer-content');
    if (container) {
      container.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  protected readonly depthOptions: { value: number | null; label: string; hint: string }[] = [
    { value: 0, label: 'Flat', hint: 'Everything in one grid' },
    { value: 1, label: '1 level', hint: 'One group per subfolder' },
    { value: 2, label: '2 levels', hint: 'Groups two folders deep' },
    { value: 3, label: '3 levels', hint: 'Groups three folders deep' },
    { value: null, label: 'All folders', hint: 'Every folder separately' },
  ];
  protected depthLabel() {
    const d = this.displayService.folderDepth();
    return this.depthOptions.find((o) => o.value === d)?.label ?? `${d} levels`;
  }
  setDepth(depth: number | null) {
    this.displayService.folderDepth.set(depth);
    this.displayService.pageIndex.set(0);
  }
}
