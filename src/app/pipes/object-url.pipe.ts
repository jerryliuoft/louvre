import { Pipe, PipeTransform, OnDestroy, ChangeDetectorRef } from '@angular/core';
import { ObjectUrlService } from '../services/object-url.service';
import { DesktopService } from '../services/desktop.service';
import { FileWithType } from '../models/file.model';

/**
 * Turns a file into a URL an <img>/<video> can load.
 * Desktop: an asset:// URL streamed straight from disk.
 * Browser: a blob: URL created from the FileSystemFileHandle.
 */
@Pipe({
  name: 'objectUrl',
  standalone: true,
  pure: false,
})
export class ObjectUrlPipe implements PipeTransform, OnDestroy {
  private currentHandle?: FileSystemFileHandle;
  private currentAbsPath?: string;
  private currentUrl: string | null = null;
  private disposed = false;

  constructor(
    private objectUrlService: ObjectUrlService,
    private desktop: DesktopService,
    private cdr: ChangeDetectorRef,
  ) {}

  transform(file: FileWithType | undefined | null): string | null {
    if (file?.absPath) {
      if (this.currentAbsPath !== file.absPath) {
        this.cleanup();
        this.currentAbsPath = file.absPath;
        this.currentUrl = this.desktop.mediaUrl(file.absPath);
      }
      return this.currentUrl;
    }

    const handle = file?.handle;
    if (!handle) {
      this.cleanup();
      return null;
    }

    if (this.currentHandle === handle) {
      return this.currentUrl;
    }

    this.cleanup();
    this.currentHandle = handle;

    this.objectUrlService.getUrl(handle).then((url) => {
      if (this.currentHandle === handle && !this.disposed) {
        this.currentUrl = url;
        this.cdr.markForCheck();
      }
    });

    return null;
  }

  ngOnDestroy() {
    this.disposed = true;
    this.cleanup();
  }

  private cleanup() {
    if (this.currentHandle) {
      this.objectUrlService.releaseUrl(this.currentHandle);
      this.currentHandle = undefined;
    }
    this.currentAbsPath = undefined;
    this.currentUrl = null;
  }
}
