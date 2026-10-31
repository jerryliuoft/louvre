import { Component, OnInit, HostListener, effect } from '@angular/core';
import { ItemViewComponent } from './components/item-view/item-view.component';
import { MatSidenavModule } from '@angular/material/sidenav';
import { DisplayConfigsComponent } from './components/display-configs/display-configs.component';
import { DisplayService } from '../../services/display.service';
import { DirectoryViewComponent } from './components/directory-view/directory-view.component';
import { HeaderComponent } from './components/header/header.component';
import { FilesService } from '../../services/files.service';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { FaceViewComponent } from './components/face-view/face-view';

@Component({
  selector: 'app-front-page',
  standalone: true,
  imports: [
    ItemViewComponent,
    HeaderComponent,
    MatSidenavModule,
    DisplayConfigsComponent,
    DirectoryViewComponent,
    FaceViewComponent,
    MatProgressSpinnerModule,
  ],
  templateUrl: './front-page.component.html',
  styleUrl: './front-page.component.scss',
})
export class FrontPageComponent implements OnInit {
  constructor(
    protected displayService: DisplayService,
    protected filesService: FilesService,
  ) {
    effect(
      () => {
        const currentPath = this.filesService.currentPath();
        const subPathFilter = this.filesService.subPathFilter();

        if (subPathFilter && subPathFilter !== '' && subPathFilter !== currentPath) {
          this.displayService.displayType.set('item');
        } else {
          this.displayService.displayType.set('folder');
        }
      },
      { allowSignalWrites: true },
    );
  }

  ngOnInit(): void {}

  @HostListener('window:keydown', ['$event'])
  handleKeyDown(event: KeyboardEvent) {
    // Don't handle keys when an input/textarea is focused or a dialog is open
    const tag = (event.target as HTMLElement)?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (document.querySelector('.cdk-overlay-container .mat-mdc-dialog-surface')) return;

    const container =
      document.querySelector('mat-sidenav-content') ||
      document.querySelector('.mat-drawer-content');
    const scrollTarget = container || window;

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (container) {
        container.scrollBy({ top: -300, behavior: 'smooth' });
      } else {
        window.scrollBy({ top: -300, behavior: 'smooth' });
      }
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (container) {
        container.scrollBy({ top: 300, behavior: 'smooth' });
      } else {
        window.scrollBy({ top: 300, behavior: 'smooth' });
      }
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      const newIndex = this.displayService.pageIndex() - 1;
      if (newIndex >= 0) {
        this.displayService.pageIndex.set(newIndex);
        if (container) {
          container.scrollTo({ top: 0, behavior: 'instant' });
        } else {
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
      }
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      const totalItems =
        this.displayService.displayType() === 'folder'
          ? this.filesService.displayedDirectories().length
          : this.filesService.imagesOrdered().length;
      const maxPage = Math.ceil(totalItems / this.displayService.pageSize()) - 1;
      const newIndex = this.displayService.pageIndex() + 1;
      if (newIndex <= maxPage) {
        this.displayService.pageIndex.set(newIndex);
        if (container) {
          container.scrollTo({ top: 0, behavior: 'instant' });
        } else {
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
      }
    }
  }
}
