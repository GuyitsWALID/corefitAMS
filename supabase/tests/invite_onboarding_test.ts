import { handler } from "../functions/staff-invitations/index.ts";

function assert(ok: unknown, message: string) {
  if (!ok) throw new Error(message);
}

const VALID_SECRET = "00000000-0000-4000-8000-000000000999";

const postUnauth = (body: unknown) =>
  new Request("https://edge.local/staff-invitations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

Deno.test("preview returns invitation metadata for new user (account_exists=false)", async () => {
  const endpoint = handler(
    "https://example.supabase.co",
    "anon-key",
    async (url, init) => {
      assert(url.endsWith("/rest/v1/rpc/worker_preview_invitation"), "unexpected url");
      assert(
        new Headers(init.headers).get("authorization") === "Bearer svc-key",
        "must use service_role key",
      );
      assert(init.body === JSON.stringify({ p_secret: VALID_SECRET }), "secret mismatch");
      return Response.json([
        {
          organization_name: "Test Academy",
          role: "organization_administrator",
          invited_email: "admin@example.com",
          account_exists: false,
          expires_at: "2027-01-02T00:00:00Z",
        },
      ]);
    },
    "svc-key",
  );

  const res = await endpoint(postUnauth({ operation: "preview", secret: VALID_SECRET }));
  assert(res.status === 200, `expected 200, got ${res.status}`);
  const data = await res.json();
  assert(data.organization_name === "Test Academy", "org name mismatch");
  assert(data.role === "organization_administrator", "role mismatch");
  assert(data.invited_email === "admin@example.com", "email mismatch");
  assert(data.account_exists === false, "account_exists should be false");
  assert(data.expires_at === "2027-01-02T00:00:00Z", "expires_at mismatch");
});

Deno.test("preview returns account_exists=true for existing user", async () => {
  const endpoint = handler(
    "https://example.supabase.co",
    "anon-key",
    async () =>
      Response.json([
        {
          organization_name: "Test Academy",
          role: "head_coach",
          invited_email: "existing@example.com",
          account_exists: true,
          expires_at: "2027-01-02T00:00:00Z",
        },
      ]),
    "svc-key",
  );

  const res = await endpoint(postUnauth({ operation: "preview", secret: VALID_SECRET }));
  assert(res.status === 200, `expected 200, got ${res.status}`);
  const data = await res.json();
  assert(data.account_exists === true, "account_exists should be true");
});

Deno.test("preview returns 404 invitation_unavailable for missing, malformed, or expired secret", async () => {
  let called = 0;
  const endpoint = handler(
    "https://example.supabase.co",
    "anon-key",
    async () => {
      called++;
      return Response.json([]);
    },
    "svc-key",
  );

  const badFormat = await endpoint(postUnauth({ operation: "preview", secret: "not-a-uuid" }));
  assert(badFormat.status === 404, `expected 404, got ${badFormat.status}`);
  assert((await badFormat.json()).error === "invitation_unavailable", "wrong error code");
  assert(called === 0, "malformed secret should not hit RPC");

  const expired = await endpoint(postUnauth({ operation: "preview", secret: VALID_SECRET }));
  assert(expired.status === 404, `expected 404, got ${expired.status}`);
  assert((await expired.json()).error === "invitation_unavailable", "wrong error code");
  assert(called === 1, "valid UUID should query preview RPC");
});

Deno.test("register_and_accept rejects weak password with 422 without calling upstream", async () => {
  let called = false;
  const endpoint = handler(
    "https://example.supabase.co",
    "anon-key",
    async () => {
      called = true;
      return Response.json([]);
    },
    "svc-key",
  );

  const res = await endpoint(
    postUnauth({ operation: "register_and_accept", secret: VALID_SECRET, password: "short" }),
  );
  assert(res.status === 422, `expected 422, got ${res.status}`);
  assert((await res.json()).error === "weak_password", "expected weak_password");
  assert(!called, "should not call upstream on weak password");
});

Deno.test("register_and_accept rejects existing account with 409 without calling admin/users", async () => {
  let adminCalled = false;
  const endpoint = handler(
    "https://example.supabase.co",
    "anon-key",
    async (url) => {
      if (url.endsWith("/auth/v1/admin/users")) {
        adminCalled = true;
        return Response.json({ id: "should-not-happen" });
      }
      return Response.json([
        {
          organization_name: "Test Academy",
          role: "organization_administrator",
          invited_email: "existing@example.com",
          account_exists: true,
          expires_at: "2027-01-02T00:00:00Z",
        },
      ]);
    },
    "svc-key",
  );

  const res = await endpoint(
    postUnauth({
      operation: "register_and_accept",
      secret: VALID_SECRET,
      password: "StrongPassword123!",
    }),
  );
  assert(res.status === 409, `expected 409, got ${res.status}`);
  assert((await res.json()).error === "account_exists", "expected account_exists");
  assert(!adminCalled, "must never overwrite existing user via admin/users");
});

Deno.test("register_and_accept creates confirmed Auth user and returns ready_to_sign_in", async () => {
  const created: Array<Record<string, unknown>> = [];
  const endpoint = handler(
    "https://example.supabase.co",
    "anon-key",
    async (url, init) => {
      if (url.endsWith("/rest/v1/rpc/worker_preview_invitation")) {
        return Response.json([
          {
            organization_name: "Test Academy",
            role: "organization_administrator",
            invited_email: "newadmin@example.com",
            account_exists: false,
            expires_at: "2027-01-02T00:00:00Z",
          },
        ]);
      }
      if (url.endsWith("/auth/v1/admin/users")) {
        created.push(JSON.parse(String(init.body)));
        return Response.json({ id: "user-123", email: "newadmin@example.com" }, { status: 200 });
      }
      throw new Error(`unexpected url: ${url}`);
    },
    "svc-key",
  );

  const res = await endpoint(
    postUnauth({
      operation: "register_and_accept",
      secret: VALID_SECRET,
      password: "StrongPassword123!",
    }),
  );
  assert(res.status === 200, `expected 200, got ${res.status}`);
  const data = await res.json();
  assert(data.email === "newadmin@example.com", "email mismatch");
  assert(data.ready_to_sign_in === true, "ready_to_sign_in should be true");
  assert(created.length === 1, "expected 1 admin/users call");
  assert(created[0].email === "newadmin@example.com", "admin/users email mismatch");
  assert(created[0].email_confirm === true, "email_confirm must be true");
});
