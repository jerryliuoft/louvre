import { Component, computed, inject, input, ChangeDetectionStrategy } from '@angular/core';
import { MatChipsModule } from '@angular/material/chips';
import { FilesService } from '../../../../services/files.service';
import { ancestorsOf, basename, isRootPath, separatorOf } from '../../../../utils/paths';

@Component({
  selector: 'app-directory-chips',
  standalone: true,
  imports: [MatChipsModule],
  templateUrl: './directory-chips.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './directory-chips.component.scss',
})
export class DirectoryChipsComponent {
  path = input<string>('');
  filesService = inject(FilesService);

  protected parsedPaths = computed(() => {
    // change 1/2/3 to an array [/, 1, 1/2, 1/2/3]

    const cur_path = this.path();
    const paths: string[] = ['/'];
    if (isRootPath(cur_path)) {
      return paths;
    }

    const segments = cur_path.split('/');
    let current = '';
    for (const segment of segments) {
      if (segment === '') continue;
      current = current ? `${current}/${segment}` : segment;
      paths.push(current);
    }
    return paths;
  });

  /** Path separator used by the open folder (backslash on Windows). */
  protected sep = computed(() => separatorOf(this.filesService.currentRootAbs() ?? ''));

  /**
   * The folders above the open one, each with its absolute path. Clicking one reopens the app
   * there, so the folder you were in becomes an ordinary (movable, deletable) row. The drive
   * itself (e.g. C:) isn't clickable: scanning a whole drive would take forever.
   */
  protected ancestors = computed(() => {
    const abs = this.filesService.currentRootAbs();
    return abs ? ancestorsOf(abs) : [];
  });

  openAncestor(absPath: string) {
    this.filesService.openParentFolder(absPath);
  }

  getChipTitle(folder_path: string) {
    return folder_path === '/' ? this.filesService.currentPath() : basename(folder_path);
  }

  /** True for the chip of the folder being viewed. */
  isCurrent(folder_path: string) {
    const viewing = this.filesService.subPathFilter();
    return folder_path === '/' ? viewing === '' : viewing === folder_path;
  }

  goToDirectory(folder_path: string) {
    this.filesService.setNewDirectory(folder_path);
  }
}
