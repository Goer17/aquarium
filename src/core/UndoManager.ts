import type { UndoCommand } from '../types/aquarium';

export class UndoManager {
  private undoStack: UndoCommand[] = [];
  private redoStack: UndoCommand[] = [];
  private readonly maxHistory: number;
  private isReplaying = false;
  private listeners: Array<() => void> = [];

  constructor(maxHistory = 80) {
    this.maxHistory = maxHistory;
  }

  public onChange(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((fn) => fn !== listener);
    };
  }

  private emit(): void {
    for (const fn of this.listeners) {
      fn();
    }
  }

  public get replaying(): boolean {
    return this.isReplaying;
  }

  public push(cmd: UndoCommand): void {
    if (this.isReplaying) return;
    this.undoStack.push(cmd);
    if (this.undoStack.length > this.maxHistory) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
    this.emit();
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public undo(): UndoCommand | null {
    const cmd = this.undoStack.pop();
    if (!cmd) return null;
    this.isReplaying = true;
    try {
      cmd.undo();
      this.redoStack.push(cmd);
    } finally {
      this.isReplaying = false;
      this.emit();
    }
    return cmd;
  }

  public redo(): UndoCommand | null {
    const cmd = this.redoStack.pop();
    if (!cmd) return null;
    this.isReplaying = true;
    try {
      cmd.redo();
      this.undoStack.push(cmd);
    } finally {
      this.isReplaying = false;
      this.emit();
    }
    return cmd;
  }

  public clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.emit();
  }
}
