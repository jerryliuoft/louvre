import { inject, Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { ModalComponent } from '../pages/image-view/modal/modal.component';

import { FileWithType } from '../models/file.model';
import { DisplayService } from './display.service';

@Injectable({
  providedIn: 'root',
})
export class ImageViewService {
  readonly dialog = inject(MatDialog);
  private displayService = inject(DisplayService);

  openDialog(file: FileWithType): void {
    if (this.dialog.openDialogs.length > 0) return;

    // Pause every grid video so only the opened one plays (and is heard)
    this.displayService.viewerOpen.set(true);
    this.dialog
      .open(ModalComponent, {
        data: { file },
        maxWidth: '100vw',
        maxHeight: '100vh',
        height: '100%',
        width: '100%',
      })
      .afterClosed()
      .subscribe(() => this.displayService.viewerOpen.set(false));
  }
}
