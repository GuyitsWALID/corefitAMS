type Transport = (url: string, init: RequestInit) => Promise<Response>;

export interface ClaimedStoragePurge {
  purge_id: string;
  storage_object_id: string;
  organization_id: string;
  bucket_id: string;
  object_path: string;
  reason: string;
  failures: number;
}

export interface PurgeWorkerConfig {
  supabaseUrl: string;
  serviceRoleKey: string;
  workerSecret: string;
}

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length === 0 || ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

function encodeStoragePath(objectPath: string): string {
  return objectPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export function handler(config: PurgeWorkerConfig, send: Transport = fetch) {
  const baseUrl = config.supabaseUrl.replace(/\/+$/, "");

  return async (request: Request): Promise<Response> => {
    const headers = { "Cache-Control": "no-store" };
    if (request.method !== "POST") {
      return Response.json({ error: "method_not_allowed" }, { status: 405, headers });
    }
    const provided = request.headers.get("x-worker-secret") ?? "";
    if (!config.workerSecret || !timingSafeEqual(provided, config.workerSecret)) {
      return Response.json({ error: "unauthorized" }, { status: 401, headers });
    }
    if (!baseUrl || !config.serviceRoleKey) {
      return Response.json({ error: "not_configured" }, { status: 503, headers });
    }

    const body = await request.json().catch(() => ({}));
    const rawLimit = Number((body as { limit?: unknown })?.limit ?? 20);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(Math.trunc(rawLimit), 50)) : 20;

    const rpcHeaders = {
      apikey: config.serviceRoleKey,
      Authorization: `Bearer ${config.serviceRoleKey}`,
      "Content-Type": "application/json",
    };

    const claimRes = await send(
      `${baseUrl}/rest/v1/rpc/worker_claim_storage_purge`,
      {
        method: "POST",
        headers: rpcHeaders,
        body: JSON.stringify({ p_limit: limit }),
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!claimRes.ok) {
      return Response.json(
        { error: "claim_failed", claimed: 0, purged: 0, failed: 0 },
        { status: 502, headers },
      );
    }

    const rows = (await claimRes.json()) as ClaimedStoragePurge[];
    if (!Array.isArray(rows) || rows.length === 0) {
      return Response.json({ claimed: 0, purged: 0, failed: 0 }, { status: 200, headers });
    }

    let purged = 0;
    let failed = 0;

    for (const item of rows) {
      let ok = false;
      let errMsg: string | null = null;
      try {
        const delUrl = `${baseUrl}/storage/v1/object/${encodeURIComponent(item.bucket_id)}/${encodeStoragePath(item.object_path)}`;
        const delRes = await send(delUrl, {
          method: "DELETE",
          headers: {
            apikey: config.serviceRoleKey,
            Authorization: `Bearer ${config.serviceRoleKey}`,
          },
          signal: AbortSignal.timeout(10000),
        });
        // Treat 2xx and explicit object-missing 400/404 as already purged; fail safe on
        // bucket errors, empty 404s, gateway 404s, and ambiguous errors so retries apply.
        if (delRes.ok) {
          ok = true;
        } else {
          const detail = await delRes.text().catch(() => "");
          const isBucketError = /bucket/i.test(detail);
          const isObjectMissing =
            !isBucketError &&
            (delRes.status === 404 || delRes.status === 400) &&
            (/\b(object|resource|key)\s+not\s+found\b/i.test(detail) || /\bNoSuchKey\b/i.test(detail));
          if (isObjectMissing) {
            ok = true;
          } else {
            ok = false;
            errMsg = `storage_http_${delRes.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`;
          }
        }
      } catch (err) {
        ok = false;
        errMsg = err instanceof Error ? err.message.slice(0, 200) : "transport_error";
      }

      if (ok) purged++;
      else failed++;

      await send(
        `${baseUrl}/rest/v1/rpc/worker_finish_storage_purge`,
        {
          method: "POST",
          headers: rpcHeaders,
          body: JSON.stringify({
            p_purge_id: item.purge_id,
            p_status: ok ? "purged" : "failed",
            p_error: errMsg,
          }),
          signal: AbortSignal.timeout(10000),
        },
      );
    }

    return Response.json({ claimed: rows.length, purged, failed }, { status: 200, headers });
  };
}

if (import.meta.main) {
  Deno.serve(
    handler({
      supabaseUrl: Deno.env.get("SUPABASE_URL") ?? "",
      serviceRoleKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      workerSecret: Deno.env.get("DELIVERY_WORKER_SECRET") ?? "",
    }),
  );
}
