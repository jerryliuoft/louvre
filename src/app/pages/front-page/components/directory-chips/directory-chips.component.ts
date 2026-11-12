import { Component, computed, inject, input, ChangeDetectionStrategy } from '@angular/core';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { FilesService } from '../../../../services/files.service';

@Component({
  selector: 'app-directory-chips',
  standalone: true,
  imports: [MatChipsModule, MatIconModule],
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
    if (!cur_path || cur_path === '' || cur_path === '/') {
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
  protected sep = computed(() => (this.filesService.currentRootAbs()?.includes('\\') ? '\\' : '/'));

  /**
   * The folders above the open one, each with its absolute path. Clicking one reopens the app
   * there, so the folder you were in becomes an ordinary (movable, deletable) row. The drive
   * itself (e.g. C:) isn't clickable: scanning a whole drive would take forever.
   */
  protected ancestors = computed(() => {
    const abs = this.filesService.currentRootAbs()?.replace(/[\\/]+$/, '');
    if (!abs) return [];
    const sep = this.sep();
    const parts = abs.split(/[\\/]/).slice(0, -1); // drop the open folder itself
    return parts.map((name, i) => ({
      name: name || sep, // a leading "" means a Unix root
      absPath: parts.slice(0, i + 1).join(sep) + (i === 0 ? sep : ''),
      clickable: i > 0,
    }));
  });

  openAncestor(absPath: string) {
    this.filesService.openParentFolder(absPath);
  }

  getChipTitle(folder_path: string) {
    if (folder_path === '/') return this.filesService.currentPath();

    // Remove trailing slash if present before splitting
    const cleanPath = folder_path.endsWith('/') ? folder_path.slice(0, -1) : folder_path;
    return cleanPath.split('/').pop() || cleanPath;
  }

  goToDirectory(folder_path: string) {
    this.filesService.setNewDirectory(folder_path);
  }
}
