import { AfterViewInit, Component, ElementRef, inject, ViewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

export interface RenameDialogData {
  name: string;
  kind: 'file' | 'folder';
}

const INVALID_CHARS = /[\\/:*?"<>|]/;

/** Asks for a new name. Closes with the trimmed name, or null if cancelled or unchanged. */
@Component({
  selector: 'app-rename-dialog',
  standalone: true,
  imports: [
    FormsModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
    MatIconModule,
  ],
  template: `
    <h2 mat-dialog-title class="flex-container align-items-center gap-sm">
      <mat-icon>drive_file_rename_outline</mat-icon>
      Rename {{ data.kind }}
    </h2>
    <mat-dialog-content>
      <mat-form-field appearance="outline" style="width: 100%;">
        <mat-label>New name</mat-label>
        <input #nameInput matInput [(ngModel)]="newName" (keydown.enter)="confirm()" />
        @if (error()) {
          <mat-hint style="color: #ff9800;">{{ error() }}</mat-hint>
        }
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button (click)="dialogRef.close(null)">Cancel</button>
      <button mat-flat-button color="primary" [disabled]="!!error()" (click)="confirm()">
        Rename
      </button>
    </mat-dialog-actions>
  `,
  styles: [':host { display: block; min-width: 350px; }'],
})
export class RenameDialogComponent implements AfterViewInit {
  readonly data = inject<RenameDialogData>(MAT_DIALOG_DATA);
  readonly dialogRef = inject(MatDialogRef<RenameDialogComponent, string | null>);
  @ViewChild('nameInput') nameInput!: ElementRef<HTMLInputElement>;

  newName = this.data.name;

  error(): string | null {
    const n = this.newName.trim();
    if (!n) return 'Name cannot be empty';
    if (n === '.' || n === '..' || INVALID_CHARS.test(n)) {
      return 'Names cannot contain \\ / : * ? " < > |';
    }
    return null;
  }

  ngAfterViewInit() {
    // Select the name without its extension, like Explorer does.
    setTimeout(() => {
      const input = this.nameInput.nativeElement;
      const dot = this.data.kind === 'file' ? this.data.name.lastIndexOf('.') : -1;
      input.focus();
      input.setSelectionRange(0, dot > 0 ? dot : this.data.name.length);
    });
  }

  confirm() {
    if (this.error()) return;
    const n = this.newName.trim();
    this.dialogRef.close(n === this.data.name ? null : n);
  }
}
