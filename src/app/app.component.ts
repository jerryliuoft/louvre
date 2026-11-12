import { Component, ChangeDetectionStrategy } from '@angular/core';
import { FrontPageComponent } from './pages/front-page/front-page.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [FrontPageComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './app.component.html',
})
export class AppComponent {}
