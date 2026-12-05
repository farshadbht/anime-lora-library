import crypto from "node:crypto";
import { DownloadCancelled, DownloadControl } from "./downloadControl.js";

const TERMINAL_STATES = new Set([
  "completed",
  "completed_with_errors",
  "failed",
  "cancelled",
]);

export type ProgressCallback = (event: Record<string, any>) => void;

export type JobTask = (
  progressCallback: ProgressCallback,
  downloadControl: DownloadControl
) => Promise<Record<string, any>>;

export interface DownloadJob {
  job_id: string;
  status: string;
  stage: string;
  message: string;
  progress_percent: number | null;
  asset_progress_percent?: number | null;
  eta_seconds?: number | null;
  downloaded_bytes?: number | null;
  total_bytes?: number | null;
  speed_bytes_per_second?: number;
  asset_name?: string;
  model_name?: string;
  civitai_model_id?: string | null;
  source_url?: string | null;
  franchise?: string | null;
  character_name?: string | null;
  version_index?: number;
  version_total?: number;
  version_name?: string;
  created_at: string;
  result: Record<string, any> | null;
  error: string | null;
  can_pause: boolean;
  can_resume: boolean;
  can_cancel: boolean;
}

export class DownloadJobManager {
  private readonly historyLimit: number;
  private readonly jobs = new Map<string, DownloadJob>();
  private readonly controls = new Map<string, DownloadControl>();
  private readonly tasks = new Map<string, JobTask>();
  private readonly queue: string[] = [];
  private activeJobId: string | null = null;

  constructor(historyLimit = 100) {
    this.historyLimit = historyLimit;
  }

  submit(task: JobTask, initialMeta?: Partial<DownloadJob>): string {
    const jobId = crypto.randomUUID().replace(/-/g, "");
    const control = new DownloadControl();
    this.jobs.set(jobId, {
      job_id: jobId,
      status: "queued",
      stage: "queued",
      message: "Waiting for the download worker...",
      progress_percent: 0,
      model_name: initialMeta?.model_name,
      civitai_model_id: initialMeta?.civitai_model_id ?? null,
      source_url: initialMeta?.source_url ?? null,
      franchise: initialMeta?.franchise ?? null,
      character_name: initialMeta?.character_name ?? null,
      created_at: new Date().toISOString(),
      result: null,
      error: null,
      can_pause: true,
      can_resume: false,
      can_cancel: true,
    });
    this.controls.set(jobId, control);
    this.tasks.set(jobId, task);
    this.trimHistory();
    this.enqueue(jobId);
    return jobId;
  }

  private enqueue(jobId: string): void {
    if (!this.tasks.has(jobId)) return;
    if (!this.queue.includes(jobId) && this.activeJobId !== jobId) {
      this.queue.push(jobId);
    }
    this.scheduleNext();
  }

  private scheduleNext(): void {
    if (this.activeJobId !== null) return;
    while (this.queue.length > 0) {
      const nextId = this.queue.shift()!;
      const job = this.jobs.get(nextId);
      const control = this.controls.get(nextId);
      const task = this.tasks.get(nextId);
      if (!job || !control || !task) continue;
      if (job.status === "paused" || job.status === "cancelled") continue;

      this.activeJobId = nextId;
      void this.runJob(nextId, task, control).finally(() => {
        if (this.activeJobId === nextId) {
          this.activeJobId = null;
        }
        this.scheduleNext();
      });
      return;
    }
  }

  private trimHistory(): void {
    if (this.jobs.size <= this.historyLimit) return;
    const terminalKeys: string[] = [];
    for (const [key, value] of this.jobs.entries()) {
      if (TERMINAL_STATES.has(value.status)) {
        terminalKeys.push(key);
      }
    }
    const overflow = Math.max(0, this.jobs.size - this.historyLimit);
    for (const key of terminalKeys.slice(0, overflow)) {
      this.jobs.delete(key);
      this.controls.delete(key);
      this.tasks.delete(key);
    }
  }

  private update(jobId: string, values: Record<string, any>): void {
    const job = this.jobs.get(jobId);
    if (!job) return;
    Object.assign(job, values);

    const status = job.status;
    const control = this.controls.get(jobId);
    const sealed = Boolean(control?.sealed);
    job.can_pause = !sealed && (status === "queued" || status === "running");
    job.can_resume = !sealed && status === "paused";
    job.can_cancel = !sealed && !TERMINAL_STATES.has(status) && status !== "cancelling";

    const downloaded = job.downloaded_bytes;
    const total = job.total_bytes;
    if (
      typeof downloaded === "number" &&
      typeof total === "number" &&
      Number.isFinite(downloaded) &&
      Number.isFinite(total) &&
      total > 0
    ) {
      job.asset_progress_percent = Math.min(
        100,
        Math.max(0, Math.round((downloaded * 1000) / total) / 10)
      );
      const speed = job.speed_bytes_per_second;
      if (typeof speed === "number" && Number.isFinite(speed) && speed > 0) {
        job.eta_seconds = Math.max(0, Math.round((total - downloaded) / speed));
      } else {
        job.eta_seconds = null;
      }
    } else if (!TERMINAL_STATES.has(status)) {
      job.asset_progress_percent = null;
      job.eta_seconds = null;
    }
  }

  private async runJob(
    jobId: string,
    task: JobTask,
    control: DownloadControl
  ): Promise<void> {
    try {
      await control.checkpoint();
      this.update(jobId, {
        status: "running",
        stage: "starting",
        message: "Starting download...",
      });

      const reportProgress: ProgressCallback = (event) => {
        if (event && typeof event === "object") {
          this.update(jobId, event);
        }
      };

      const result = await task(reportProgress, control);
      control.raiseIfCancelled();

      const errorCount =
        result && typeof result === "object"
          ? Array.isArray(result.errors)
            ? result.errors.length
            : Number(result.errors || 0)
          : 0;
      const hasErrors = Boolean(errorCount);
      this.update(jobId, {
        status: hasErrors ? "completed_with_errors" : "completed",
        stage: "completed",
        message: hasErrors
          ? `Download finished with ${errorCount} error(s).`
          : "Download completed successfully.",
        progress_percent: 100,
        asset_progress_percent: 100,
        eta_seconds: 0,
        result,
      });
    } catch (error: any) {
      if (error instanceof DownloadCancelled || error?.name === "DownloadCancelled") {
        this.update(jobId, {
          status: "cancelled",
          stage: "cancelled",
          message:
            "Download cancelled. Any safe partial files were kept for a later retry.",
          error: error?.message || String(error),
        });
      } else {
        this.update(jobId, {
          status: "failed",
          stage: "failed",
          message: "Download failed.",
          error: error?.message || String(error),
        });
      }
    } finally {
      this.tasks.delete(jobId);
      this.trimHistory();
    }
  }

  control(jobId: unknown, action: unknown): DownloadJob {
    const id = String(jobId ?? "");
    const job = this.jobs.get(id);
    const control = this.controls.get(id);
    if (!job || !control) {
      throw new Error("Download job was not found.");
    }
    const status = job.status;
    if (control.sealed) {
      throw new Error("The download is finalizing and can no longer be interrupted.");
    }
    if (TERMINAL_STATES.has(status) || status === "cancelling") {
      throw new Error(`This download is already ${status}.`);
    }

    if (action === "pause") {
      if (status === "paused") {
        return structuredClone(job);
      }
      control.pause();
      if (status === "queued") {
        const idx = this.queue.indexOf(id);
        if (idx !== -1) this.queue.splice(idx, 1);
      }
      Object.assign(job, {
        status: "paused",
        stage: "paused",
        message: "Paused. Resume to continue the download.",
      });
    } else if (action === "resume") {
      if (status !== "paused") {
        throw new Error("Only a paused download can be resumed.");
      }
      control.resume();
      if (this.activeJobId !== id) {
        Object.assign(job, {
          status: "queued",
          stage: "queued",
          message: "Resumed and waiting for the download worker...",
        });
        this.enqueue(id);
      } else {
        Object.assign(job, {
          status: "running",
          stage: "resuming",
          message: "Resuming download...",
        });
      }
    } else if (action === "cancel") {
      if (!control.cancel()) {
        throw new Error("The download is finalizing and can no longer be interrupted.");
      }
      const idx = this.queue.indexOf(id);
      if (idx !== -1) {
        this.queue.splice(idx, 1);
        this.tasks.delete(id);
        Object.assign(job, {
          status: "cancelled",
          stage: "cancelled",
          message: "Download cancelled before it started or resumed.",
        });
      } else if (this.activeJobId !== id) {
        this.tasks.delete(id);
        Object.assign(job, {
          status: "cancelled",
          stage: "cancelled",
          message: "Download cancelled before it started or resumed.",
        });
      } else {
        Object.assign(job, {
          status: "cancelling",
          stage: "cancelling",
          message: "Cancelling after the current network operation...",
        });
      }
    } else {
      throw new Error("Unsupported download action.");
    }

    const sealed = control.sealed;
    job.can_pause = !sealed && (job.status === "queued" || job.status === "running");
    job.can_resume = !sealed && job.status === "paused";
    job.can_cancel =
      !sealed && !TERMINAL_STATES.has(job.status) && job.status !== "cancelling";
    return structuredClone(job);
  }

  get(jobId: unknown): DownloadJob | null {
    const job = this.jobs.get(String(jobId ?? ""));
    return job ? structuredClone(job) : null;
  }

  list(): DownloadJob[] {
    return Array.from(this.jobs.values())
      .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""))
      .map((job) => structuredClone(job));
  }
}
