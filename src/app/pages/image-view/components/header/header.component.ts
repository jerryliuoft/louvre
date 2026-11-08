import { Component, inject, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatMenuModule } from '@angular/material/menu';

import { Location } from '@angular/common';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { RenameDialogComponent } from '../../../../components/rename-dialog/rename-dialog.component';
import { ModalComponent } from '../../modal/modal.component';
import { FileWithType } from '../../../../models/file.model';
import { FilesService } from '../../../../services/files.service';
import { FaceThumbnailComponent } from '../../../../components/face-thumbnail/face-thumbnail.component';

@Component({
  selector: 'img-header',
  standalone: true,
  imports: [
    MatToolbarModule,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    MatMenuModule,
    FaceThumbnailComponent,
  ],
  templateUrl: './header.component.html',
})
export class HeaderComponent {
  file = input.required<FileWithType>();
  dialogRef = inject(MatDialogRef<ModalComponent>);
  filesService = inject(FilesService);
  private dialog = inject(MatDialog);

  async renameFile() {
    const file = this.file();
    const ref = this.dialog.open(RenameDialogComponent, {
      data: { name: file.name, kind: 'file' },
      width: '400px',
    });
    const newName = await firstValueFrom(ref.afterClosed());
    if (!newName) return;
    const updated = await this.filesService.renameFile(file, newName);
    if (updated) {
      // Keep the viewer open on the renamed file.
      this.dialogRef.componentInstance.currentFile.set(updated);
    }
  }

  goToFolder() {
    this.filesService.goToFolder(this.file());
    this.dialogRef.close();
  }

  filterByFaces(descriptor: Float32Array) {
    this.filesService.targetFaceDescriptor.set(descriptor);
    this.dialogRef.close(); // Close viewer to see the filtered gallery
  }

  async deleteFile() {
    const confirmed = window.confirm(
      this.file().absPath
        ? `Move "${this.file().name}" to the Recycle Bin?`
        : 'Are you sure you want to permanently delete this file?',
    );
    if (!confirmed) return;
    await this.filesService.deleteFile(this.file());
    this.dialogRef.close();
  }
}
