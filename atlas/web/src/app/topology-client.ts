// The only network code in the client. One GET per poll, with the stored ETag as If-None-Match.
// Every outcome is returned as data: a failure never throws into React and never clears the
// last good payload (the caller keeps it and shows the error line).

import type { Payload } from "../../../src/shared/payload";

export const TOPOLOGY_PATH = "/api/topology";
export const PAYLOAD_SCHEMA = "pi-atlas.payload/v1";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type PollOutcome =
  | { kind: "unchanged" }
  | { kind: "updated"; payload: Payload; etag: string }
  | { kind: "error"; message: string };

export async function pollTopology(etag: string | null, fetchImpl: FetchLike): Promise<PollOutcome> {
  const headers: Record<string, string> = {};
  if (etag) headers["If-None-Match"] = etag;
  let res: Response;
  try {
    res = await fetchImpl(TOPOLOGY_PATH, { method: "GET", headers, cache: "no-cache" });
  } catch {
    return { kind: "error", message: "server unreachable" };
  }
  if (res.status === 304) return { kind: "unchanged" };
  if (!res.ok) return { kind: "error", message: `server answered ${res.status}` };
  const newEtag = res.headers.get("ETag");
  if (!newEtag) return { kind: "error", message: "server sent no ETag" };
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { kind: "error", message: "payload is not valid JSON" };
  }
  const schema = (body as { meta?: { schema?: unknown } } | null)?.meta?.schema;
  if (schema !== PAYLOAD_SCHEMA) return { kind: "error", message: "unexpected payload schema" };
  return { kind: "updated", payload: body as Payload, etag: newEtag };
}
