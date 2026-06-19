import { requestUrl } from "obsidian";
import type { Transport, TransportRequest, TransportResponse } from "../api/transport";

/** Transport over Obsidian's requestUrl(): no browser CORS, works desktop + mobile.
 *  `throw: false` so non-2xx responses come back as data for BackendClient to map. */
export class RequestUrlTransport implements Transport {
  async request(req: TransportRequest): Promise<TransportResponse> {
    const res = await requestUrl({
      url: req.url,
      method: req.method ?? "GET",
      headers: req.headers,
      body: req.body,
      throw: false,
    });
    const text = res.text ?? "";
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, text, json };
  }
}
