export class DownloadCancelled extends Error {
  constructor(message = "Download cancelled by user.") {
    super(message);
    this.name = "DownloadCancelled";
  }
}

export class DownloadNetworkError extends Error {
  constructor(message = "Download network error.") {
    super(message);
    this.name = "DownloadNetworkError";
  }
}

export class DownloadControl {
  private _paused = false;
  private _cancelled = false;
  private _sealed = false;
  private _waiters: Array<() => void> = [];

  get pauseRequested(): boolean {
    return this._paused && !this._cancelled;
  }

  get cancelled(): boolean {
    return this._cancelled;
  }

  get sealed(): boolean {
    return this._sealed;
  }

  private notifyAll(): void {
    const waiters = this._waiters.splice(0, this._waiters.length);
    for (const resolve of waiters) {
      resolve();
    }
  }

  seal(): void {
    if (this._cancelled) {
      throw new DownloadCancelled("Download cancelled by user.");
    }
    this._sealed = true;
    this._paused = false;
    this.notifyAll();
  }

  pause(): boolean {
    if (this._cancelled || this._sealed) {
      return false;
    }
    this._paused = true;
    this.notifyAll();
    return true;
  }

  resume(): boolean {
    if (this._cancelled || this._sealed) {
      return false;
    }
    this._paused = false;
    this.notifyAll();
    return true;
  }

  cancel(): boolean {
    if (this._sealed) {
      return false;
    }
    this._cancelled = true;
    this._paused = false;
    this.notifyAll();
    return true;
  }

  async checkpoint(): Promise<void> {
    while (this._paused && !this._cancelled) {
      await new Promise<void>((resolve) => {
        this._waiters.push(resolve);
      });
    }
    if (this._cancelled) {
      throw new DownloadCancelled("Download cancelled by user.");
    }
  }

  raiseIfCancelled(): void {
    if (this._cancelled) {
      throw new DownloadCancelled("Download cancelled by user.");
    }
  }
}
