type Transport = (url: string, init: RequestInit) => Promise<Response>;

interface ClaimedNotice {
  invitation_id: string;
  kind: "initial" | "reminder";
  email: string;
  secret: string;
  organization_name: string;
  role: string;
  expires_at: string;
}

export interface WorkerConfig {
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

function renderInvitationEmail(notice: ClaimedNotice, appBaseUrl: string) {
  const base = appBaseUrl.replace(/\/+$/, "");
  const link = `${base}/invite?secret=${encodeURIComponent(notice.secret)}`;
  const roleLabel = notice.role.replaceAll("_", " ");
  const org = escapeHtml(notice.organization_name);
  const expiry = notice.expires_at.slice(0, 10);
  const isReminder = notice.kind === "reminder";
  const subject = isReminder
    ? `Reminder: Your CoreFit AMS invitation to ${notice.organization_name}`
    : `You're invited to ${notice.organization_name} on CoreFit AMS`;
  const heading = isReminder
    ? `Reminder: join ${org} on CoreFit AMS`
    : `You're invited to ${org}`;
  const intro = isReminder
    ? `Your staff invitation (${escapeHtml(roleLabel)}) is still pending and expires on ${expiry}.`
    : `You have been invited to join ${org} as ${escapeHtml(roleLabel)}. This link expires on ${expiry}.`;
  const html = `<!doctype html><html><body style="font-family:system-ui,-apple-system,sans-serif;background:#f7f8fa;padding:24px;color:#111827">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:10px;padding:28px">
  <h2 style="margin:0 0 12px;font-size:20px">${heading}</h2>
  <p style="margin:0 0 20px;line-height:1.5;color:#374151">${intro}</p>
  <p style="margin:0 0 20px"><a href="${link}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:600">Accept invitation</a></p>
  <p style="margin:0;font-size:12px;color:#6b7280">Sign in with the verified email address this invitation was sent to. If you did not expect this invitation, you can ignore this message.</p>
</div></body></html>`;
  const text = `${subject}\n\nAccept your invitation (${roleLabel}, expires ${expiry}):\n${link}\n`;
  return { subject, html, text };
}

export function handler(config: WorkerConfig, send: Transport = fetch) {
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
    const rawLimit = Number((body as { limit?: unknown })?.limit ?? 10);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(Math.trunc(rawLimit), 25)) : 10;

    const rpcHeaders = {
      apikey: config.serviceRoleKey,
      Authorization: `Bearer ${config.serviceRoleKey}`,
      "Content-Type": "application/json",
    };

    let claimed = 0;
    let sent = 0;
    let failed = 0;

    for (let i = 0; i < limit; i++) {
      const claimRes = await send(
        `${config.supabaseUrl}/rest/v1/rpc/worker_claim_invitation_notice`,
        {
          method: "POST",
          headers: rpcHeaders,
          body: JSON.stringify({ lease_seconds: 60 }),
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!claimRes.ok) {
        return Response.json(
          { error: "claim_failed", claimed, sent, failed },
          { status: 502, headers },
        );
      }
      const rows = (await claimRes.json()) as ClaimedNotice[];
      if (!Array.isArray(rows) || rows.length === 0) break;

      const notice = rows[0];
      claimed++;

      let delivered = false;
      try {
        const rendered = renderInvitationEmail(notice, config.appBaseUrl);
        const sendRes = await send(`${resendUrl}/emails`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.resendApiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `${notice.invitation_id}:${notice.kind}`,
          },
          body: JSON.stringify({
            from,
            to: [notice.email],
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
          }),
          signal: AbortSignal.timeout(10000),
        });
        delivered = sendRes.ok;
      } catch {
        delivered = false;
      }

      if (delivered) sent++;
      else failed++;

      await send(
        `${config.supabaseUrl}/rest/v1/rpc/worker_finish_invitation_notice`,
        {
          method: "POST",
          headers: rpcHeaders,
          body: JSON.stringify({
            target: notice.invitation_id,
            notice: notice.kind,
            delivered,
          }),
          signal: AbortSignal.timeout(10000),
        },
      );
    }

    return Response.json({ claimed, sent, failed }, { status: 200, headers });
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
