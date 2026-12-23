type Transport = (url: string, init: RequestInit) => Promise<Response>;

export interface ClaimedStaffNotice {
  notice_id: string;
  occurrence_id: string;
  recipient_email: string;
  category: "security" | "administrative" | "optional";
  organization_id: string;
  organization_name: string;
  target_id: string;
  required_action: string;
  failures: number;
}

export interface NoticeWorkerConfig {
  supabaseUrl: string;
  serviceRoleKey: string;
  resendApiKey: string;
  fromEmail: string;
  workerSecret: string;
  appBaseUrl: string;
  resendBaseUrl?: string;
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

export function normalizeFrom(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "CoreFit AMS <onboarding@resend.dev>";
  return trimmed.includes("@") ? trimmed : `${trimmed} <onboarding@resend.dev>`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function renderStaffNoticeEmail(notice: ClaimedStaffNotice, appBaseUrl: string) {
  const base = appBaseUrl.replace(/\/+$/, "");
  // Opaque target reference only; destination re-authorizes on open.
  const link = `${base}/notices?target=${encodeURIComponent(notice.target_id)}`;
  const org = escapeHtml(notice.organization_name);
  const categoryEn =
    notice.category === "security"
      ? "Security Notice"
      : notice.category === "administrative"
      ? "Mandatory Programme & Administrative Notice"
      : "Organization Update";
  const categoryAm =
    notice.category === "security"
      ? "የደህንነት ማሳሰቢያ"
      : notice.category === "administrative"
      ? "ግዴታዊ የፕሮግራም እና አስተዳደራዊ ማሳሰቢያ"
      : "የድርጅት መረጃ";

  const subject = `[CoreFit AMS] ${categoryEn} — ${notice.organization_name}`;
  const html = `<!doctype html><html><body style="font-family:system-ui,-apple-system,sans-serif;background:#f7f8fa;padding:24px;color:#111827">
<div style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:10px;padding:28px">
  <p style="margin:0 0 6px;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:#4b5563">${escapeHtml(categoryEn)} · ${escapeHtml(categoryAm)}</p>
  <h2 style="margin:0 0 12px;font-size:20px">${org}</h2>
  <p style="margin:0 0 12px;line-height:1.5;color:#374151">A new ${escapeHtml(notice.category)} notice is ready in your CoreFit AMS workspace. Sign in to review the details securely.</p>
  <p style="margin:0 0 20px;line-height:1.6;color:#374151">አዲስ ${escapeHtml(categoryAm)} በ CoreFit AMS መለያዎ ውስጥ ደርሷል። ዝርዝሩን በደህንነት ለማየት ይግቡ።</p>
  <p style="margin:0 0 20px"><a href="${link}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:600">Open in CoreFit AMS / በ CoreFit AMS ክፈት</a></p>
  <p style="margin:0;font-size:12px;color:#6b7280">For privacy protection, no athlete data is included in emails. Access is verified when you sign in.</p>
</div></body></html>`;
  const text = `${subject}\n\n${categoryEn} (${categoryAm}) — ${notice.organization_name}\n\nOpen in CoreFit AMS:\n${link}\n`;
  return { subject, html, text };
}

export function handler(config: NoticeWorkerConfig, send: Transport = fetch) {
  const resendUrl = (config.resendBaseUrl ?? "https://api.resend.com").replace(/\/+$/, "");
  const from = normalizeFrom(config.fromEmail);

  return async (request: Request): Promise<Response> => {
    const headers = { "Cache-Control": "no-store" };
    if (request.method !== "POST") {
      return Response.json({ error: "method_not_allowed" }, { status: 405, headers });
    }
    const provided = request.headers.get("x-worker-secret") ?? "";
    if (!config.workerSecret || !timingSafeEqual(provided, config.workerSecret)) {
      return Response.json({ error: "unauthorized" }, { status: 401, headers });
    }
    if (!config.supabaseUrl || !config.serviceRoleKey || !config.resendApiKey) {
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
      `${config.supabaseUrl}/rest/v1/rpc/worker_claim_staff_notice`,
      {
        method: "POST",
        headers: rpcHeaders,
        body: JSON.stringify({ p_limit: limit }),
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!claimRes.ok) {
      return Response.json(
        { error: "claim_failed", claimed: 0, sent: 0, failed: 0 },
        { status: 502, headers },
      );
    }

    const rows = (await claimRes.json()) as ClaimedStaffNotice[];
    if (!Array.isArray(rows) || rows.length === 0) {
      return Response.json({ claimed: 0, sent: 0, failed: 0 }, { status: 200, headers });
    }

    let sent = 0;
    let failed = 0;

    for (const notice of rows) {
      let ok = false;
      let errMsg: string | null = null;
      try {
        const rendered = renderStaffNoticeEmail(notice, config.appBaseUrl);
        const sendRes = await send(`${resendUrl}/emails`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.resendApiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `${notice.notice_id}:email`,
          },
          body: JSON.stringify({
            from,
            to: [notice.recipient_email],
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
          }),
          signal: AbortSignal.timeout(10000),
        });
        ok = sendRes.ok;
        if (!ok) {
          const detail = await sendRes.text().catch(() => "");
          errMsg = `resend_http_${sendRes.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`;
        }
      } catch (err) {
        ok = false;
        errMsg = err instanceof Error ? err.message.slice(0, 200) : "transport_error";
      }

      if (ok) sent++;
      else failed++;

      await send(
        `${config.supabaseUrl}/rest/v1/rpc/worker_finish_staff_notice`,
        {
          method: "POST",
          headers: rpcHeaders,
          body: JSON.stringify({
            p_notice_id: notice.notice_id,
            p_status: ok ? "delivered" : "failed",
            p_error: errMsg,
          }),
          signal: AbortSignal.timeout(10000),
        },
      );
    }

    return Response.json({ claimed: rows.length, sent, failed }, { status: 200, headers });
  };
}

if (import.meta.main) {
  Deno.serve(
    handler({
      supabaseUrl: Deno.env.get("SUPABASE_URL") ?? "",
      serviceRoleKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      resendApiKey: Deno.env.get("RESEND_API_KEY") ?? "",
      fromEmail: Deno.env.get("INVITATION_FROM_EMAIL") ?? "",
      workerSecret: Deno.env.get("DELIVERY_WORKER_SECRET") ?? "",
      appBaseUrl: Deno.env.get("APP_BASE_URL") ?? "http://localhost:5173",
    }),
  );
}
