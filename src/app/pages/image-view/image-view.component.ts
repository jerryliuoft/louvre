import {
  Component,
  ElementRef,
  inject,
  input,
  signal,
  ViewChild,
  effect,
  ChangeDetectionStrategy,
} from '@angular/core';
import { NgStyle } from '@angular/common';
import { HeaderComponent } from './components/header/header.component';
import { MatDialogRef } from '@angular/material/dialog';
import { ModalComponent } from './modal/modal.component';
import { FileWithType } from '../../models/file.model';
import { ObjectUrlPipe } from '../../pipes/object-url.pipe';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { DisplayService } from '../../services/display.service';

@Component({
  selector: 'app-image-view',
  standalone: true,
  imports: [NgStyle, HeaderComponent, ObjectUrlPipe, MatIconModule, MatButtonModule],
  templateUrl: './image-view.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './image-view.component.scss',
})
export class ImageViewComponent {
  file = input.required<FileWithType>();
  dialogRef = inject(MatDialogRef<ModalComponent>);
  protected displayService = inject(DisplayService);

  @ViewChild('mainImage') mainIamge!: ElementRef;

  scale = 1;
  panning = false;
  pointX = 0;
  pointY = 0;
  start = { x: 0, y: 0 };
  customStyle = signal({
    transform: 'translate(' + this.pointX + 'px, ' + this.pointY + 'px) scale(' + this.scale + ')',
  });

  constructor() {
    effect(() => {
      // depend on file() so this runs when the user hits next/prev in the Modal
      this.file();

      this.scale = 1;
      this.pointX = 0;
      this.pointY = 0;
      this.panning = false;
      this.transform();
    });
  }

  isImg() {
    const parts = this.file().name.split('.');
    const SUPPORTED_VIDEO_TYPES: any = { webm: true, mp4: true, mkv: true, ogg: true, mov: true };
    if (parts.length > 1) {
      return !(parts.at(-1)!.toLocaleLowerCase() in SUPPORTED_VIDEO_TYPES);
    }
    return true;
  }

  transform() {
    this.customStyle.set({
      transform: `translate(${this.pointX}px, ${this.pointY}px) scale(${this.scale})`,
    });
  }

  onMouseDown(e: MouseEvent) {
    e.preventDefault();
    this.start = {
      x: e.clientX - this.pointX,
      y: e.clientY - this.pointY,
    };
    this.panning = true;
  }
  onMouseUp() {
    this.panning = false;
  }
  onMouseMove(e: MouseEvent) {
    e.preventDefault();
    if (!this.panning) {
      return;
    }

    this.pointX = e.clientX - this.start.x;
    this.pointY = e.clientY - this.start.y;
    this.transform();
  }

  onWheel(e: WheelEvent) {
    e.preventDefault();
    let delta = -e.deltaY;

    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const cursorX = e.clientX - rect.left;
    const cursorY = e.clientY - rect.top;

    let xs = (cursorX - this.pointX) / this.scale;
    let ys = (cursorY - this.pointY) / this.scale;
    if (delta > 0) {
      this.scale *= 1.2;
    } else {
      this.scale /= 1.2;
    }
    this.pointX = cursorX - xs * this.scale;
    this.pointY = cursorY - ys * this.scale;
    this.transform();
  }

  onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      this.dialogRef.close();
    }
  }

  /**
   * Arrow-key seeking for videos. Skips 5s forward/back and returns true; returns false once the
   * playhead is already at the end (forward) or start (back), so the viewer moves to the next or
   * previous item instead. Reaching an end pauses there, since the viewer's video loops and would
   * otherwise wrap around before the next key press.
   */
  seekByKey(direction: 1 | -1): boolean {
    const video = this.mainIamge?.nativeElement;
    if (!(video instanceof HTMLVideoElement) || !Number.isFinite(video.duration)) return false;

    const EDGE = 0.25; // seconds that count as "at the start/end"
    const atEdge =
      direction > 0 ? video.currentTime >= video.duration - EDGE : video.currentTime <= EDGE;
    if (atEdge) return false;

    const target = video.currentTime + direction * 5;
    if (target >= video.duration - EDGE || target <= EDGE) {
      video.pause();
      video.currentTime = direction > 0 ? video.duration : 0;
    } else {
      video.currentTime = target;
    }
    return true;
  }

  skip(seconds: number, event: MouseEvent) {
    event.stopPropagation();
    if (this.mainIamge && this.mainIamge.nativeElement instanceof HTMLVideoElement) {
      this.mainIamge.nativeElement.currentTime += seconds;
    }
  }
}
