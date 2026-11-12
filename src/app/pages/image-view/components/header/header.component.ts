import { Component, inject, input, ChangeDetectionStrategy } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatMenuModule } from '@angular/material/menu';

import { MatTooltipModule } from '@angular/material/tooltip';
import { MatDialogRef } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { ModalComponent } from '../../modal/modal.component';
import { FileWithType } from '../../../../models/file.model';
import { FilesService, RecentDirectory } from '../../../../services/files.service';

@Component({
  selector: 'img-header',
  standalone: true,
  imports: [
    MatToolbarModule,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    MatMenuModule,
    MatDividerModule,
  ],
  styles: [
    `
      .move-menu-title {
        opacity: 1;
        color: white;
        cursor: default;
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './header.component.html',
})
export class HeaderComponent {
  file = input.required<FileWithType>();
  dialogRef = inject(MatDialogRef<ModalComponent>);
  filesService = inject(FilesService);

  /** Moves the file and closes the viewer, like delete does. */
  moveTo(dest: RecentDirectory) {
    this.filesService.moveFileTo(this.file(), dest);
    this.dialogRef.close();
  }

  async pickDestination() {
    const file = this.file();
    this.dialogRef.close();
    await this.filesService.pickFileMoveDestination(file);
  }

  goToFolder() {
    this.filesService.goToFolder(this.file());
    this.dialogRef.close();
  }

  async deleteFile() {
    const confirmed = window.confirm(`Move "${this.file().name}" to the Recycle Bin?`);
    if (!confirmed) return;
    await this.filesService.deleteFile(this.file());
    this.dialogRef.close();
  }
}
