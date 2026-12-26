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

  /** The viewer this header sits in; after a move/delete it shows the next item. */
  private get modal(): ModalComponent {
    return this.dialogRef.componentInstance;
  }

  moveTo(dest: RecentDirectory) {
    const file = this.file();
    const neighbour = this.modal.neighbourOf(file);
    if (this.filesService.moveFileTo(file, dest)) this.modal.showNeighbour(neighbour);
  }

  async pickDestination() {
    const file = this.file();
    const neighbour = this.modal.neighbourOf(file);
    if (await this.filesService.pickFileMoveDestination(file)) {
      this.modal.showNeighbour(neighbour);
    }
  }

  goToFolder() {
    this.filesService.goToFolder(this.file());
    this.dialogRef.close();
  }

  async deleteFile() {
    const file = this.file();
    const neighbour = this.modal.neighbourOf(file);
    if (await this.filesService.deleteFile(file)) this.modal.showNeighbour(neighbour);
  }
}
