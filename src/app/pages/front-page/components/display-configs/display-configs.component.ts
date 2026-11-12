import { Component, ChangeDetectionStrategy } from '@angular/core';
import { DisplayService } from '../../../../services/display.service';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatRadioModule } from '@angular/material/radio';
import { MatSliderModule } from '@angular/material/slider';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

@Component({
  selector: 'app-display-configs',
  standalone: true,
  imports: [
    MatButtonToggleModule,
    MatExpansionModule,
    MatRadioModule,
    MatSliderModule,
    MatSlideToggleModule,
  ],
  templateUrl: './display-configs.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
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
    this.displayService.imageConfigs.update((config) => {
      config.height = height.toString();
      return { ...config };
    });
  }

  formatLabel(value: number): string {
    return `${value}px`;
  }

  changePageSize(size: number) {
    this.displayService.pageSize.set(size);
  }

  updatePreviewSize(size: number) {
    this.displayService.folderPreviewSize.set(size);
  }
}
