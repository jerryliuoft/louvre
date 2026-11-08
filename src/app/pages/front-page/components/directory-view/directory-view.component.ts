import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { RenameDialogComponent } from '../../../../components/rename-dialog/rename-dialog.component';
import { Component, computed } from '@angular/core';

import { FilesService } from '../../../../services/files.service';
import { MediaContainerComponent } from '../../../../components/media-container/media-container.component';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { DisplayService } from '../../../../services/display.service';
import { DirectoryChipsComponent } from '../directory-chips/directory-chips.component';
import { FileWithType } from '../../../../models/file.model';
import { EmptyStateComponent } from '../empty-state/empty-state.component';
import { GenericFileItemComponent } from '../../../../components/generic-file-item/generic-file-item.component';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';

@Component({
  selector: 'app-directory-view',
  standalone: true,
  imports: [
    MediaContainerComponent,
    MatIconModule,
    MatButtonModule,
    DirectoryChipsComponent,
    EmptyStateComponent,
    GenericFileItemComponent,
    MatTooltipModule,
    MatSnackBarModule,
  ],
  templateUrl: './directory-view.component.html',
  styleUrl: './directory-view.component.scss',
})
export class DirectoryViewComponent {
  protected currentPage = computed(() => {
    if (this.displayService.pageSize()) {
      const startingIndex = this.displayService.pageIndex() * this.displayService.pageSize();
      const endingIndex = startingIndex + this.displayService.pageSize();
      return this.filesService.displayedDirectories().slice(startingIndex, endingIndex);
    }
    return this.filesService.displayedDirectories();
  });

  constructor(
    protected filesService: FilesService,
    protected displayService: DisplayService,
    private snackBar: MatSnackBar,
    private dialog: MatDialog,
  ) {}

  getMediaPreview(files: FileWithType[]) {
    const media = files.filter((f) => this.filesService.isMedia(f.name));
    if (this.displayService.folderPreviewSize()) {
      return media.slice(0, this.displayService.folderPreviewSize());
    }
    return media;
  }

  getOthers(files: FileWithType[]) {
    return files.filter((f) => !this.filesService.isMedia(f.name));
  }

  async copyFolderPath(folderPath: string) {
    const pathToCopy =
      this.filesService.folderAbsPath(folderPath) ??
      (!folderPath || folderPath === '/' ? this.filesService.currentPath() : folderPath);
    try {
      await navigator.clipboard.writeText(pathToCopy);
      this.snackBar.open(`Copied: ${pathToCopy}`, 'Close', { duration: 2500 });
    } catch (e) {
      console.error('Failed to copy folder path to clipboard', e);
      this.snackBar.open('Failed to copy path to clipboard', 'Close', { duration: 2500 });
    }
  }

  async renameFolder(folderPath: string) {
    const ref = this.dialog.open(RenameDialogComponent, {
      data: { name: folderPath.split('/').pop() || folderPath, kind: 'folder' },
      width: '400px',
    });
    const newName = await firstValueFrom(ref.afterClosed());
    if (newName) await this.filesService.renameFolder(folderPath, newName);
  }

  async deleteFolder(folderPath: string) {
    const folderName = folderPath.split('/').pop() || folderPath;
    const confirmed = window.confirm(
      this.filesService.desktop.isDesktop
        ? `Move the folder "${folderName}" and all its contents to the Recycle Bin?`
        : `Are you sure you want to permanently delete the folder "${folderName}" and all its contents? This cannot be undone.`,
    );
    if (!confirmed) return;
    await this.filesService.deleteFolder(folderPath);
  }
}
