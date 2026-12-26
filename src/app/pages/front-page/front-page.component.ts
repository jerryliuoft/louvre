import { Component, HostListener, ChangeDetectionStrategy } from '@angular/core';
import { ItemViewComponent } from './components/item-view/item-view.component';
import { MatSidenavModule } from '@angular/material/sidenav';
import { DisplayConfigsComponent } from './components/display-configs/display-configs.component';
import { DisplayService } from '../../services/display.service';
import { DirectoryViewComponent } from './components/directory-view/directory-view.component';
import { HeaderComponent } from './components/header/header.component';
import { FilesService } from '../../services/files.service';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

/** Pixels scrolled per ↑/↓ key press. */
const SCROLL_STEP = 300;

@Component({
  selector: 'app-front-page',
  standalone: true,
  imports: [
    ItemViewComponent,
    HeaderComponent,
    MatSidenavModule,
    DisplayConfigsComponent,
    DirectoryViewComponent,
    MatProgressSpinnerModule,
  ],
  templateUrl: './front-page.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './front-page.component.scss',
})
export class FrontPageComponent {
  constructor(
    protected displayService: DisplayService,
    protected filesService: FilesService,
  ) {}

  /** ↑/↓ scroll the grid; ←/→ change page. */
  @HostListener('window:keydown', ['$event'])
  handleKeyDown(event: KeyboardEvent) {
    // Don't handle keys when an input/textarea is focused or a dialog is open
    const tag = (event.target as HTMLElement)?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (document.querySelector('.cdk-overlay-container .mat-mdc-dialog-surface')) return;

    const step = { ArrowUp: -SCROLL_STEP, ArrowDown: SCROLL_STEP }[event.key];
    const pageChange = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step === undefined && pageChange === undefined) return;
    event.preventDefault();

    const scroller = document.querySelector('mat-sidenav-content') ?? window;
    if (step !== undefined) {
      scroller.scrollBy({ top: step, behavior: 'smooth' });
      return;
    }

    const pageSize = this.displayService.pageSize();
    if (!pageSize) return; // "no limit" is a single page
    const lastPage = Math.ceil(this.filesService.pageableCount() / pageSize) - 1;
    const newIndex = this.displayService.pageIndex() + pageChange!;
    if (newIndex < 0 || newIndex > lastPage) return;
    this.displayService.pageIndex.set(newIndex);
    scroller.scrollTo({ top: 0, behavior: 'instant' });
  }
}
