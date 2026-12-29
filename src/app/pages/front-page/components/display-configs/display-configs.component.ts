import { Component, ChangeDetectionStrategy } from '@angular/core';
import { DisplayService } from '../../../../services/display.service';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatRadioModule } from '@angular/material/radio';
import { MatSliderModule } from '@angular/material/slider';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

@Component({
  selector: 'app-display-configs',
  standalone: true,
  imports: [MatExpansionModule, MatRadioModule, MatSliderModule, MatSlideToggleModule],
  templateUrl: './display-configs.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      .toggle-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        width: 100%;
        margin-bottom: 8px;
      }
      .toggle-row:last-child {
        margin-bottom: 0;
      }
      .slider-container {
        display: flex;
        flex-direction: column;
        width: 100%;
        padding: 4px 0;
      }
      .slider-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 14px;
        margin-bottom: 4px;
      }
      .slider-labels {
        display: flex;
        justify-content: space-between;
        font-size: 12px;
        opacity: 0.7;
        padding: 0 4px;
      }
      mat-slider {
        width: 100%;
      }
      .setting-hint {
        margin: 4px 0 0;
        font-size: 12px;
        opacity: 0.7;
        line-height: 1.35;
      }
    `,
  ],
})
export class DisplayConfigsComponent {
  protected pageSizes = new Map([
    ['no limit', 0],
    ['single', 1],
    ['short', 10],
    ['medium', 50],
    ['long', 200],
  ]);
  protected previewNum = [5, 10, 15, 0];

  constructor(protected displayService: DisplayService) {}

  updateImageHeight(height: number | string) {
    this.displayService.imageConfigs.update((config) => ({ ...config, height: String(height) }));
  }

  formatLabel(value: number): string {
    return `${value}px`;
  }

  changePageSize(size: number) {
    this.displayService.pageSize.set(size);
    this.displayService.pageIndex.set(0); // the old page number means nothing at the new size
  }

  updatePreviewSize(size: number) {
    this.displayService.folderPreviewSize.set(size);
  }
}
