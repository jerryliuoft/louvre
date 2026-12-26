import {
  Component,
  HostListener,
  ViewChild,
  computed,
  inject,
  signal,
  ChangeDetectionStrategy,
} from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { ImageViewComponent } from '../image-view.component';
import { FilesService } from '../../../services/files.service';
import { FileWithType, isVideo } from '../../../models/file.model';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ObjectUrlPipe } from '../../../pipes/object-url.pipe';

/** Items shown on each side of the current one in the filmstrip. */
const FILMSTRIP_REACH = 4;

@Component({
  selector: 'app-modal',
  standalone: true,
  imports: [ImageViewComponent, MatButtonModule, MatIconModule, ObjectUrlPipe],
  templateUrl: './modal.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './modal.component.scss',
})
export class ModalComponent {
  readonly data = inject<{ file: FileWithType; startTime?: number }>(MAT_DIALOG_DATA);
  readonly filesService = inject(FilesService);
  readonly dialogRef = inject(MatDialogRef<ModalComponent>);
  private dialog = inject(MatDialog);

  currentFile = signal<FileWithType | null>(this.data.file);
  /**
   * Where the opened video was in the grid, so it carries on from there instead of restarting.
   * Used once: cleared as soon as the video has picked it up.
   */
  protected resumeAt = signal(this.data.startTime ?? 0);
  @ViewChild(ImageViewComponent) private imageView?: ImageViewComponent;

  /** The viewer steps through every photo and video under the open folder. */
  private files = this.filesService.mediaFiles;
  /** Position of the current item, or -1. Worked out once per change, not on every render. */
  private index = computed(() => {
    const current = this.currentFile();
    return current ? this.files().findIndex((f) => f.path === current.path) : -1;
  });

  protected hasPrev = computed(() => this.index() > 0);
  protected hasNext = computed(() => this.index() >= 0 && this.index() < this.files().length - 1);
  /** A sliding window around the current item. */
  protected filmstrip = computed(() => {
    const idx = this.index();
    if (idx === -1) return [];
    return this.files().slice(Math.max(0, idx - FILMSTRIP_REACH), idx + FILMSTRIP_REACH + 1);
  });
  protected isVideo = (file: FileWithType) => isVideo(file.name);

  /** After the current item was moved or deleted: show `neighbour`, or close if none is left. */
  showNeighbour(neighbour: FileWithType | null) {
    if (neighbour) this.currentFile.set(neighbour);
    else this.dialogRef.close();
  }

  /** The item to show if `file` is removed: the next one, else the previous one. */
  neighbourOf(file: FileWithType): FileWithType | null {
    const files = this.files();
    const idx = files.findIndex((f) => f.path === file.path);
    if (idx === -1) return null;
    return files[idx + 1] ?? files[idx - 1] ?? null;
  }

  prev() {
    if (this.hasPrev()) this.currentFile.set(this.files()[this.index() - 1]);
  }

  next() {
    if (this.hasNext()) this.currentFile.set(this.files()[this.index() + 1]);
  }

  onBackdropClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    // Only close if the click was directly on the backdrop (imageContainer div),
    // not on the image/video, header, controls, nav buttons, or filmstrip
    if (
      target.classList.contains('imageContainer') ||
      target.classList.contains('modal-backdrop')
    ) {
      this.dialogRef.close();
    }
  }

  /** ←/→: images go to the previous/next item; videos seek 5s until they're at the start/end. */
  @HostListener('window:keydown', ['$event'])
  handleKeyDown(event: KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    // A dialog on top of the viewer (e.g. the delete confirmation) owns the keyboard
    if (this.dialog.openDialogs.at(-1) !== this.dialogRef) return;
    event.preventDefault(); // stop the focused <video>'s own arrow-key seeking from doubling up
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    if (this.imageView?.seekByKey(direction)) return;
    if (direction > 0) this.next();
    else this.prev();
  }
}
