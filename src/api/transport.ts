// The single network seam. Obsidian's requestUrl() implements this in production
// (src/api/requestUrlTransport.ts); tests pass a fake. Keeping it this small is what
// lets BackendClient be unit-tested with zero network.

export interface TransportRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface TransportResponse {
  status: number;
  text: string;
  /** Parsed JSON body, or null if the body wasn't JSON. */
  json: unknown;
}

export interface Transport {
  request(req: TransportRequest): Promise<TransportResponse>;
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public detail?: unknown) {
    super(message);
    this.name = "ApiError";
  }
}
