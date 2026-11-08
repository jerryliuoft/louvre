import { Pipe, PipeTransform, inject } from '@angular/core';
import { DesktopService } from '../services/desktop.service';
import { FileWithType } from '../models/file.model';

/** Turns a file into an asset:// URL that <img>/<video> stream straight from disk. */
@Pipe({
  name: 'objectUrl',
  standalone: true,
})
export class ObjectUrlPipe implements PipeTransform {
  private desktop = inject(DesktopService);

  transform(file: FileWithType | undefined | null): string | null {
    return file ? this.desktop.mediaUrl(file.absPath) : null;
  }
}
