import { handler, normalizeFrom } from "../functions/invitation-delivery/index.ts";

function assert(ok: unknown, message: string) {
  if (!ok) throw new Error(message);
}

const baseConfig = {
  supabaseUrl: "https://example.supabase.co",
  serviceRoleKey: "service-key",
  resendApiKey: "re_test_key",
  fromEmail: "corefitams",
  workerSecret: "worker-secret-123",
  appBaseUrl: "https://ams.example.invalid",
};

Deno.test("normalizeFrom handles bare label and full address", () => {
  assert(
    normalizeFrom("corefitams") === "corefitams <onboarding@resend.dev>",
    "bare label should default to onboarding@resend.dev",
  );
  assert(
    normalizeFrom("CoreFit <noreply@corefit.et>") === "CoreFit <noreply@corefit.et>",
    "full address should be preserved",
  );
});

Deno.test("rejects missing or wrong worker secret", async () => {
  let called = false;
  const fn = handler(baseConfig, async () => {
    called = true;
    return new Response("[]");
  });
  const res = await fn(
    new Request("https://edge.local/invitation-delivery", {
      method: "POST",
      headers: { "x-worker-secret": "wrong" },
    }),
  );
  assert(res.status === 401, `expected 401, got ${res.status}`);
  assert(!called, "transport should not be called when unauthorized");
});

Deno.test("claims notice, sends via Resend with idempotency key, and finishes", async () => {
  const calls: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
  let claimCount = 0;
  const fn = handler(baseConfig, async (url, init) => {
    const hdrs = Object.fromEntries(new Headers(init.headers).entries());
    const parsed = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, headers: hdrs, body: parsed });
    if (url.endsWith("/worker_claim_invitation_notice")) {
      claimCount++;
      if (claimCount === 1) {
        return Response.json([
          {
            invitation_id: "00000000-0000-4000-8000-000000000099",
            kind: "initial",
            email: "coach@example.invalid",
            secret: "00000000-0000-4000-8000-000000000088",
            organization_name: "Example Academy",
            role: "performance_coach",
            expires_at: "2026-12-22T00:00:00Z",
          },
        ]);
      }
      return Response.json([]);
    }
    if (url.endsWith("/emails")) {
      return Response.json({ id: "re_msg_1" }, { status: 200 });
    }
    return new Response(null, { status: 204 });
  });

  const res = await fn(
    new Request("https://edge.local/invitation-delivery", {
      method: "POST",
      headers: { "x-worker-secret": "worker-secret-123" },
      body: JSON.stringify({ limit: 5 }),
    }),
  );
  assert(res.status === 200, `expected 200, got ${res.status}`);
  const summary = await res.json();
  assert(summary.claimed === 1 && summary.sent === 1 && summary.failed === 0, "summary mismatch");

  const emailCall = calls.find((c) => c.url === "https://api.resend.com/emails");
  assert(emailCall, "Resend API was not called");
  assert(
    emailCall!.headers["idempotency-key"] === "00000000-0000-4000-8000-000000000099:initial",
    "missing or wrong Idempotency-Key",
  );
  assert(
    (emailCall!.body as { from: string }).from === "corefitams <onboarding@resend.dev>",
    "unexpected from address",
  );

  const finishCall = calls.find((c) => c.url.endsWith("/worker_finish_invitation_notice"));
  assert(finishCall, "finish RPC was not called");
  assert((finishCall!.body as { delivered: boolean }).delivered === true, "expected delivered=true");
});

Deno.test("marks delivered=false on Resend error so backoff applies", async () => {
  const finishBodies: Array<{ delivered?: boolean }> = [];
  let claimed = false;
  const fn = handler(baseConfig, async (url, init) => {
    if (url.endsWith("/worker_claim_invitation_notice")) {
      if (!claimed) {
        claimed = true;
        return Response.json([
          {
            invitation_id: "00000000-0000-4000-8000-000000000077",
            kind: "reminder",
            email: "coach@example.invalid",
            secret: "00000000-0000-4000-8000-000000000066",
            organization_name: "Example Academy",
            role: "head_coach",
            expires_at: "2026-12-22T00:00:00Z",
          },
        ]);
      }
      return Response.json([]);
    }
    if (url.endsWith("/emails")) {
      return Response.json({ message: "rate limit" }, { status: 429 });
    }
    finishBodies.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  });

  const res = await fn(
    new Request("https://edge.local/invitation-delivery", {
      method: "POST",
      headers: { "x-worker-secret": "worker-secret-123" },
    }),
  );
  const summary = await res.json();
  assert(summary.claimed === 1 && summary.sent === 0 && summary.failed === 1, "expected failed=1");
  assert(finishBodies[0]?.delivered === false, "expected delivered=false");
});
