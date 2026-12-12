import type { ConsoleMessage, Page, Request, Response, TestInfo } from "@playwright/test";

export interface UIDiagnosticsOptions {
  failOnConsoleError: boolean;
  failOnPageError: boolean;
  failOnRequestFailure: boolean;
  failOnServerError: boolean;
  ignoredMessages: RegExp[];
  ignoredUrls: RegExp[];
}

export const DEFAULT_DIAGNOSTICS: UIDiagnosticsOptions = {
  failOnConsoleError: true,
  failOnPageError: true,
  failOnRequestFailure: true,
  failOnServerError: true,
  ignoredMessages: [/net::ERR_ABORTED|NS_BINDING_ABORTED|Load request cancelled/i],
  ignoredUrls: [],
};

interface DiagnosticEntry {
  kind: "console" | "pageerror" | "requestfailed" | "response";
  message: string;
  url?: string;
  status?: number;
}

export class BrowserDiagnostics {
  readonly entries: DiagnosticEntry[] = [];
  readonly unexpected: DiagnosticEntry[] = [];

  constructor(private readonly options: UIDiagnosticsOptions) {}

  observe(page: Page): () => void {
    const onConsole = (message: ConsoleMessage) => {
      if (message.type() !== "error") return;
      this.record({ kind: "console", message: message.text() }, this.options.failOnConsoleError);
    };
    const onPageError = (error: Error) => {
      this.record({ kind: "pageerror", message: error.message }, this.options.failOnPageError);
    };
    const onRequestFailed = (request: Request) => {
      this.record(
        {
          kind: "requestfailed",
          message: request.failure()?.errorText ?? "Request failed",
          url: request.url(),
        },
        this.options.failOnRequestFailure,
      );
    };
    const onResponse = (response: Response) => {
      if (response.status() < 500) return;
      this.record(
        {
          kind: "response",
          message: `${response.status()} ${response.statusText()}`,
          status: response.status(),
          url: response.url(),
        },
        this.options.failOnServerError,
      );
    };
    page.on("console", onConsole);
    page.on("pageerror", onPageError);
    page.on("requestfailed", onRequestFailed);
    page.on("response", onResponse);
    return () => {
      page.off("console", onConsole);
      page.off("pageerror", onPageError);
      page.off("requestfailed", onRequestFailed);
      page.off("response", onResponse);
    };
  }

  async attach(testInfo: TestInfo): Promise<void> {
    if (this.entries.length === 0) return;
    await testInfo.attach("browser-diagnostics", {
      body: Buffer.from(JSON.stringify(this.entries, null, 2)),
      contentType: "application/json",
    });
  }

  failureMessage(): string | null {
    if (this.unexpected.length === 0) return null;
    const details = this.unexpected
      .slice(0, 10)
      .map((entry) => `- ${entry.kind}: ${entry.message}${entry.url ? ` (${entry.url})` : ""}`)
      .join("\n");
    return `Unexpected browser diagnostics:\n${details}`;
  }

  private record(entry: DiagnosticEntry, fail: boolean): void {
    this.entries.push(entry);
    if (!fail || this.isIgnored(entry)) return;
    this.unexpected.push(entry);
  }

  private isIgnored(entry: DiagnosticEntry): boolean {
    if (this.options.ignoredMessages.some((pattern) => pattern.test(entry.message))) return true;
    return Boolean(
      entry.url && this.options.ignoredUrls.some((pattern) => pattern.test(entry.url!)),
    );
  }
}
