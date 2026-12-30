import { handler } from "../functions/storage-purge/index.ts";

function assert(ok: unknown, message: string) {
  if (!ok) throw new Error(message);
}

const baseConfig = {
  supabaseUrl: "https://example.supabase.co",
  serviceRoleKey: "service-key",
  workerSecret: "worker-secret-123",
};

Deno.test("storage-purge rejects missing or wrong worker secret", async () => {
  let called = false;
  const fn = handler(baseConfig, async () => {
    called = true;
    return new Response("[]");
  });
  const res = await fn(
    new Request("https://edge.local/storage-purge", {
      method: "POST",
      headers: { "x-worker-secret": "wrong" },
    }),
  );
  assert(res.status === 401, `expected 401, got ${res.status}`);
  assert(!called, "transport should not be called when unauthorized");
});

Deno.test("storage-purge deletes object and treats 404 as already purged", async () => {
  const deletedUrls: string[] = [];
  const finishCalls: Array<{ p_purge_id: string; p_status: string; p_error: string | null }> = [];

  const fn = handler(baseConfig, async (url, init) => {
    if (url.endsWith("/worker_claim_storage_purge")) {
      return Response.json([
        {
          purge_id: "00000000-0000-4000-8000-000000000401",
          storage_object_id: "00000000-0000-4000-8000-000000000411",
          organization_id: "00000000-0000-4000-8000-000000000421",
          bucket_id: "id-verification-temp",
          object_path: "org-1/ath-1/school_id/file-1.pdf",
          reason: "verified_id_purge",
          failures: 0,
        },
        {
          purge_id: "00000000-0000-4000-8000-000000000402",
          storage_object_id: "00000000-0000-4000-8000-000000000412",
          organization_id: "00000000-0000-4000-8000-000000000421",
          bucket_id: "athlete-photos",
          object_path: "org-1/ath-1/profile_photo/old-2.jpg",
          reason: "photo_replaced",
          failures: 0,
        },
      ]);
    }
    if (init.method === "DELETE") {
      deletedUrls.push(url);
      if (url.endsWith("old-2.jpg")) {
        return new Response(
          JSON.stringify({ statusCode: "404", error: "not_found", message: "Object not found" }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      return Response.json({ message: "Successfully deleted" }, { status: 200 });
    }
    if (url.endsWith("/worker_finish_storage_purge")) {
      finishCalls.push(JSON.parse(String(init.body)));
      return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 204 });
  });

  const res = await fn(
    new Request("https://edge.local/storage-purge", {
      method: "POST",
      headers: { "x-worker-secret": "worker-secret-123" },
      body: JSON.stringify({ limit: 10 }),
    }),
  );
  assert(res.status === 200, `expected 200, got ${res.status}`);
  const summary = await res.json();
  assert(summary.claimed === 2 && summary.purged === 2 && summary.failed === 0, "summary mismatch");
  assert(deletedUrls.length === 2, "expected 2 DELETE calls");
  assert(
    deletedUrls[0] === "https://example.supabase.co/storage/v1/object/id-verification-temp/org-1/ath-1/school_id/file-1.pdf",
    `unexpected delete url: ${deletedUrls[0]}`,
  );
  assert(finishCalls.every((c) => c.p_status === "purged"), "both items should finish as purged");
});

Deno.test("storage-purge marks failed with error on 500 so retry backoff applies", async () => {
  const finishCalls: Array<{ p_purge_id: string; p_status: string; p_error: string | null }> = [];
  const fn = handler(baseConfig, async (url, init) => {
    if (url.endsWith("/worker_claim_storage_purge")) {
      return Response.json([
        {
          purge_id: "00000000-0000-4000-8000-000000000501",
          storage_object_id: "00000000-0000-4000-8000-000000000511",
          organization_id: "00000000-0000-4000-8000-000000000521",
          bucket_id: "athlete-photos",
          object_path: "org-1/ath-1/profile_photo/old-3.jpg",
          reason: "photo_replaced",
          failures: 0,
        },
      ]);
    }
    if (init.method === "DELETE") {
      return new Response("upstream error", { status: 500 });
    }
    finishCalls.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  });

  const res = await fn(
    new Request("https://edge.local/storage-purge", {
      method: "POST",
      headers: { "x-worker-secret": "worker-secret-123" },
    }),
  );
  const summary = await res.json();
  assert(summary.claimed === 1 && summary.purged === 0 && summary.failed === 1, "expected failed=1");
  assert(finishCalls[0]?.p_status === "failed", "expected p_status=failed");
  assert(finishCalls[0]?.p_error?.includes("500"), "expected 500 in p_error");
});

Deno.test("storage-purge rejects bucket/ambiguous 400 & 404 errors and purges only on explicit object-missing responses", async () => {
  const finishCalls: Array<{ p_purge_id: string; p_status: string; p_error: string | null }> = [];
  const fn = handler(baseConfig, async (url, init) => {
    if (url.endsWith("/worker_claim_storage_purge")) {
      return Response.json([
        {
          purge_id: "00000000-0000-4000-8000-000000000601",
          storage_object_id: "00000000-0000-4000-8000-000000000611",
          organization_id: "00000000-0000-4000-8000-000000000621",
          bucket_id: "id-verification-temp",
          object_path: "org-1/ath-1/government_id/id-1.pdf",
          reason: "verified_id_purge",
          failures: 0,
        },
        {
          purge_id: "00000000-0000-4000-8000-000000000602",
          storage_object_id: "00000000-0000-4000-8000-000000000612",
          organization_id: "00000000-0000-4000-8000-000000000621",
          bucket_id: "id-verification-temp",
          object_path: "org-1/ath-1/government_id/id-2.pdf",
          reason: "verified_id_purge",
          failures: 0,
        },
        {
          purge_id: "00000000-0000-4000-8000-000000000603",
          storage_object_id: "00000000-0000-4000-8000-000000000613",
          organization_id: "00000000-0000-4000-8000-000000000621",
          bucket_id: "id-verification-temp",
          object_path: "org-1/ath-1/government_id/id-3.pdf",
          reason: "verified_id_purge",
          failures: 0,
        },
        {
          purge_id: "00000000-0000-4000-8000-000000000604",
          storage_object_id: "00000000-0000-4000-8000-000000000614",
          organization_id: "00000000-0000-4000-8000-000000000621",
          bucket_id: "id-verification-temp",
          object_path: "org-1/ath-1/government_id/id-4.pdf",
          reason: "verified_id_purge",
          failures: 0,
        },
      ]);
    }
    if (init.method === "DELETE") {
      if (url.endsWith("id-1.pdf")) {
        return new Response(
          JSON.stringify({ statusCode: "404", error: "Bucket not found", message: "Bucket not found" }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("id-2.pdf")) {
        return new Response(
          JSON.stringify({ statusCode: "404", error: "not_found", message: "Object not found" }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("id-3.pdf")) {
        return new Response("Not found", { status: 404 });
      }
      return new Response(
        JSON.stringify({ code: "NoSuchBucket", message: "NoSuchBucket" }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      );
    }
    finishCalls.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  });

  const res = await fn(
    new Request("https://edge.local/storage-purge", {
      method: "POST",
      headers: { "x-worker-secret": "worker-secret-123" },
    }),
  );
  const summary = await res.json();
  assert(summary.claimed === 4 && summary.purged === 1 && summary.failed === 3, `unexpected summary: ${JSON.stringify(summary)}`);
  assert(finishCalls[0]?.p_status === "failed", "400 Bucket not found must fail for retry");
  assert(finishCalls[0]?.p_error?.includes("Bucket not found"), "error detail should record Bucket not found");
  assert(finishCalls[1]?.p_status === "purged", "400 Object not found should mark purged");
  assert(finishCalls[2]?.p_status === "failed", "ambiguous generic 404 Not found must fail for retry");
  assert(finishCalls[3]?.p_status === "failed", "404 NoSuchBucket must fail for retry");
});
