import { handler } from "../functions/staff-invitations/index.ts";
import examples from "../../contracts/staff-access.json" with { type: "json" };

function check(ok: boolean) {
  if (!ok) throw Error("unexpected invitation response");
}

const post = (body: unknown) =>
  new Request("https://test.invalid/", {
    method: "POST",
    headers: { authorization: "Bearer synthetic" },
    body: JSON.stringify(body),
  });

Deno.test("verify caller then forward the five fixture requests with the same session", async () => {
  for (const example of examples["staff-invitations"]) {
    let calls = 0;
    const endpoint = handler(
      "https://test.invalid",
      "fixture",
      async (url, init) => {
        check(
          new Headers(init.headers).get("authorization") === "Bearer synthetic",
        );
        if (++calls === 1) {
          check(url.endsWith("/auth/v1/user"));
          return Response.json({ id: "synthetic" });
        }
        check(url.endsWith("/rpc/staff_invitation_command"));
        check(init.body === JSON.stringify({ payload: example.request }));
        return Response.json(example.response);
      },
    );
    const response = await endpoint(post(example.request));
    check(
      calls === 2 && response.status === 200 &&
        JSON.stringify(await response.json()) ===
          JSON.stringify(example.response),
    );
  }
});

Deno.test("reject missing or invalid sessions before dispatch and sanitize failures", async () => {
  let calls = 0;
  const invalid = handler("test", "fixture", async () => {
    calls++;
    return new Response(null, { status: 401 });
  });
  check(
    (await invalid(new Request("https://test.invalid", { method: "POST" })))
          .status === 401 && calls === 0,
  );
  check((await invalid(post({}))).status === 401 && calls === 1);
  for (
    const [status, message] of [
      [403, "forbidden"],
      [403, "mfa_required"],
      [404, "invitation_unavailable"],
      [409, "conflict"],
      [422, "validation_failed"],
      [429, "rate_limited"],
      [500, "internal"],
    ] as const
  ) {
    const endpoint = handler(
      "test",
      "fixture",
      async (url) =>
        url.endsWith("/user")
          ? Response.json({ id: "fixture" })
          : Response.json({ message, detail: "sensitive" }, { status }),
    );
    const response = await endpoint(post({ operation: "issue" }));
    const data = await response.json();
    check(response.status === (status === 500 ? 503 : status));
    check(
      data.error.code ===
        (status === 500 ? "temporarily_unavailable" : message),
    );
    check(
      typeof data.error.trace_id === "string" && data.error.fields.length === 0,
    );
    check(!JSON.stringify(data).includes("sensitive"));
  }
});
