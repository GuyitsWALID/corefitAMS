import { handler, renderStaffNoticeEmail } from "../functions/notice-delivery/index.ts";

function assert(ok: unknown, message: string) {
  if (!ok) throw new Error(message);
}

const baseConfig = {
  supabaseUrl: "https://example.supabase.co",
  serviceRoleKey: "service-key",
  resendApiKey: "re_test_key",
  fromEmail: "CoreFit AMS <notifications@corefitams.et>",
  workerSecret: "worker-secret-123",
  appBaseUrl: "https://ams.corefitams.et",
};

Deno.test("notice-delivery rejects missing or wrong worker secret", async () => {
  let called = false;
  const fn = handler(baseConfig, async () => {
    called = true;
    return new Response("[]");
  });
  const res = await fn(
    new Request("https://edge.local/notice-delivery", {
      method: "POST",
      headers: { "x-worker-secret": "bad-secret" },
    }),
  );
  assert(res.status === 401, `expected 401, got ${res.status}`);
  assert(!called, "transport should not be called when unauthorized");
});

Deno.test("renderStaffNoticeEmail outputs EN/AM HTML without PII and opaque target link", () => {
  const rendered = renderStaffNoticeEmail(
    {
      notice_id: "00000000-0000-4000-8000-000000000101",
      occurrence_id: "00000000-0000-4000-8000-000000000102",
      recipient_email: "admin@club.example.invalid",
      category: "administrative",
      organization_id: "00000000-0000-4000-8000-000000000103",
      organization_name: "Addis Youth FC",
      target_id: "00000000-0000-4000-8000-000000000104",
      required_action: "manage_invitations",
      failures: 0,
    },
    baseConfig.appBaseUrl,
  );
  assert(rendered.subject.includes("Mandatory Programme"), "subject should mention category");
  assert(rendered.html.includes("ግዴታዊ የፕሮግራም"), "html should include Amharic translation");
  assert(
    rendered.html.includes("https://ams.corefitams.et/notices?target=00000000-0000-4000-8000-000000000104"),
    "html should contain opaque target link",
  );
});

Deno.test("notice-delivery claims batch, sends via Resend with Idempotency-Key, and finishes delivered", async () => {
  const calls: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
  const fn = handler(baseConfig, async (url, init) => {
    const hdrs = Object.fromEntries(new Headers(init.headers).entries());
    const parsed = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, headers: hdrs, body: parsed });

    if (url.endsWith("/worker_claim_staff_notice")) {
      return Response.json([
        {
          notice_id: "00000000-0000-4000-8000-000000000201",
          occurrence_id: "00000000-0000-4000-8000-000000000202",
          recipient_email: "admin@club.example.invalid",
          category: "administrative",
          organization_id: "00000000-0000-4000-8000-000000000203",
          organization_name: "Addis Youth FC",
          target_id: "00000000-0000-4000-8000-000000000204",
          required_action: "manage_invitations",
          failures: 0,
        },
      ]);
    }
    if (url.endsWith("/emails")) {
      return Response.json({ id: "re_notice_1" }, { status: 200 });
    }
    return new Response(null, { status: 204 });
  });

  const res = await fn(
    new Request("https://edge.local/notice-delivery", {
      method: "POST",
      headers: { "x-worker-secret": "worker-secret-123" },
      body: JSON.stringify({ limit: 10 }),
    }),
  );
  assert(res.status === 200, `expected 200, got ${res.status}`);
  const summary = await res.json();
  assert(summary.claimed === 1 && summary.sent === 1 && summary.failed === 0, "summary mismatch");

  const emailCall = calls.find((c) => c.url === "https://api.resend.com/emails");
  assert(emailCall, "Resend API not called");
  assert(
    emailCall!.headers["idempotency-key"] === "00000000-0000-4000-8000-000000000201:email",
    "missing or wrong Idempotency-Key",
  );

  const finishCall = calls.find((c) => c.url.endsWith("/worker_finish_staff_notice"));
  assert(finishCall, "finish RPC not called");
  assert((finishCall!.body as { p_status: string }).p_status === "delivered", "expected delivered");
});

Deno.test("notice-delivery marks failed with error details on Resend 429 so backoff applies", async () => {
  const finishBodies: Array<{ p_status?: string; p_error?: string | null }> = [];
  const fn = handler(baseConfig, async (url, init) => {
    if (url.endsWith("/worker_claim_staff_notice")) {
      return Response.json([
        {
          notice_id: "00000000-0000-4000-8000-000000000301",
          occurrence_id: "00000000-0000-4000-8000-000000000302",
          recipient_email: "admin@club.example.invalid",
          category: "security",
          organization_id: "00000000-0000-4000-8000-000000000303",
          organization_name: "Addis Youth FC",
          target_id: "00000000-0000-4000-8000-000000000304",
          required_action: "manage_invitations",
          failures: 0,
        },
      ]);
    }
    if (url.endsWith("/emails")) {
      return Response.json({ message: "rate limit" }, { status: 429 });
    }
    finishBodies.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  });

  const res = await fn(
    new Request("https://edge.local/notice-delivery", {
      method: "POST",
      headers: { "x-worker-secret": "worker-secret-123" },
    }),
  );
  const summary = await res.json();
  assert(summary.claimed === 1 && summary.sent === 0 && summary.failed === 1, "expected failed=1");
  assert(finishBodies[0]?.p_status === "failed", "expected p_status=failed");
  assert(finishBodies[0]?.p_error?.includes("429"), "expected error to mention 429");
});
