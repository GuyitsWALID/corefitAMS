const statuses = {
  unauthenticated: 401,
  mfa_required: 403,
  forbidden: 403,
  invitation_unavailable: 404,
  conflict: 409,
  validation_failed: 422,
  rate_limited: 429,
  temporarily_unavailable: 503,
} as const;

type Code = keyof typeof statuses;
type Transport = (url: string, init: RequestInit) => Promise<Response>;

export function handler(url: string, key: string, send: Transport = fetch) {
  return async (request: Request) => {
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers":
        "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Cache-Control": "no-store",
    };
    const fail = (code: Code) =>
      Response.json(
        { error: { code, trace_id: crypto.randomUUID(), fields: [] } },
        { status: statuses[code], headers },
      );
    if (request.method === "OPTIONS") return new Response(null, { headers });
    if (request.method !== "POST") return fail("validation_failed");
    const authorization = request.headers.get("authorization") ?? "";
    if (!/^Bearer [^\s]+$/i.test(authorization)) return fail("unauthenticated");
    if (!url || !key) return fail("temporarily_unavailable");
    const auth = { authorization, apikey: key };
    try {
      const session = await send(url + "/auth/v1/user", {
        headers: auth,
        signal: AbortSignal.timeout(5000),
        redirect: "error",
      });
      if (session.status === 429) return fail("rate_limited");
      if (!session.ok) {
        return fail(
          [401, 403].includes(session.status)
            ? "unauthenticated"
            : "temporarily_unavailable",
        );
      }
      if (!(await session.json())?.id) return fail("unauthenticated");
      const payload = await request.json().catch(() => null);
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return fail("validation_failed");
      }
      // Forward only the verified bearer. SQL resolves auth.uid() and checks
      // the live session, scope, assurance and request fingerprint atomically.
      const response = await send(
        url + "/rest/v1/rpc/staff_invitation_command",
        {
          method: "POST",
          headers: { ...auth, "Content-Type": "application/json" },
          body: JSON.stringify({ payload }),
          signal: AbortSignal.timeout(10000),
          redirect: "error",
        },
      );
      if (response.status === 429) return fail("rate_limited");
      if (response.status === 401) return fail("unauthenticated");
      const result = await response.json();
      if (!response.ok) {
        const code = result?.message as Code;
        return fail(
          Object.hasOwn(statuses, code) && statuses[code] === response.status
            ? code
            : "temporarily_unavailable",
        );
      }
      return Response.json(result, { headers });
    } catch {
      return fail("temporarily_unavailable");
    }
  };
}

if (import.meta.main) {
  Deno.serve(
    handler(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
    ),
  );
}
