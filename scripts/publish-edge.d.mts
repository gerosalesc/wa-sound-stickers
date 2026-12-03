export const EDGE_API_BASE: string;

export function extractOperationId(locationHeader: string | null | undefined): string;

export function buildEdgeHeaders(
  clientId: string,
  apiKey: string,
  extra?: Record<string, string>,
): Record<string, string>;

export interface EdgeOperationError {
  message?: string;
  [key: string]: unknown;
}

export interface EdgeOperationResult {
  status?: string;
  errorCode?: string;
  message?: string;
  errors?: Array<string | EdgeOperationError>;
  [key: string]: unknown;
}

export interface PollEdgeOperationOptions {
  url: string;
  headers: Record<string, string>;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  intervalMs?: number;
  label?: string;
}

export function pollEdgeOperation(options: PollEdgeOperationOptions): Promise<EdgeOperationResult>;

export interface PublishToEdgeOptions {
  productId: string | undefined;
  clientId: string | undefined;
  apiKey: string | undefined;
  zipPath: string;
  uploadOnly?: boolean;
  notes?: string;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
}

export interface PublishToEdgeResult {
  uploaded: true;
  published: boolean;
  uploadOperationId: string;
  publishOperationId?: string;
}

export function publishToEdgeAddons(options: PublishToEdgeOptions): Promise<PublishToEdgeResult>;
