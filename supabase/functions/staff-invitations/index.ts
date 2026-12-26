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

interface PreviewRow {
  organization_name: string;
  role: string;
  invited_email: string;
  account_exists: boolean;
  expires_at: string;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function handler(
  url: string,
  key: string,
  send: Transport = fetch,
  serviceRoleKey = "",
) {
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

    const rawPayload = await request.json().catch(() => null);
    const op =
      rawPayload && typeof rawPayload === "object" && !Array.isArray(rawPayload)
        ? (rawPayload as Record<string, unknown>).operation
        : undefined;

    // Unauthenticated, secret-authorized onboarding operations for brand-new invited users.
    if (op === "preview" || op === "register_and_accept") {
      if (!url || !serviceRoleKey) return fail("temporarily_unavailable");
      const body = rawPayload as Record<string, unknown>;
      const secret = typeof body.secret === "string" ? body.secret.trim() : "";

      if (op === "register_and_accept") {
        const password = typeof body.password === "string" ? body.password : "";
        if (password.length < 8) {
          return Response.json(
            { error: "weak_password" },
            { status: 422, headers },
          );
        }
      }

      if (!UUID_RE.test(secret)) {
        return Response.json(
          { error: "invitation_unavailable" },
          { status: 404, headers },
        );
      }

      const svcHeaders = {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
      };

      try {
        const previewRes = await send(
          url + "/rest/v1/rpc/worker_preview_invitation",
          {
            method: "POST",
            headers: svcHeaders,
            body: JSON.stringify({ p_secret: secret }),
            signal: AbortSignal.timeout(10000),
            redirect: "error",
          },
        );
        if (previewRes.status === 429) return fail("rate_limited");
        if (!previewRes.ok) return fail("temporarily_unavailable");
        const rows = (await previewRes.json()) as PreviewRow[];
        if (!Array.isArray(rows) || rows.length === 0) {
          return Response.json(
            { error: "invitation_unavailable" },
            { status: 404, headers },
          );
        }
        const invite = rows[0];

        if (op === "preview") {
          return Response.json(
            {
              organization_name: invite.organization_name,
              role: invite.role,
              invited_email: invite.invited_email,
              account_exists: Boolean(invite.account_exists),
              expires_at: invite.expires_at,
            },
            { status: 200, headers },
          );
        }

        // register_and_accept: never overwrite an existing user's password via an invite link.
        if (invite.account_exists) {
          return Response.json(
            { error: "account_exists" },
            { status: 409, headers },
          );
        }

        const password = String(body.password ?? "");
        const createRes = await send(url + "/auth/v1/admin/users", {
          method: "POST",
          headers: svcHeaders,
          body: JSON.stringify({
            email: invite.invited_email,
            password,
            email_confirm: true,
          }),
          signal: AbortSignal.timeout(10000),
          redirect: "error",
        });

        if (createRes.status === 429) return fail("rate_limited");
        if (!createRes.ok) {
          const detail = await createRes.text().catch(() => "");
          if (
            createRes.status === 409 ||
            (createRes.status === 422 && /already|exists|registered/i.test(detail))
          ) {
            return Response.json(
              { error: "account_exists" },
              { status: 409, headers },
            );
          }
          return fail("temporarily_unavailable");
        }

        return Response.json(
          { email: invite.invited_email, ready_to_sign_in: true },
          { status: 200, headers },
        );
      } catch {
        return fail("temporarily_unavailable");
      }
    }

    // Strictly JWT-authenticated operations: issue, list, resend, revoke, accept.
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
      const payload = rawPayload;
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
      fetch,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    ),
  );
}
