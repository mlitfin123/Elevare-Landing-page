import { getMarketplaceServerClient } from "@/lib/marketplace-server";
import { readBoundedJson } from "@/lib/professional-request";
import { tryRevalidateProfessional } from "@/lib/professional-revalidation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/)?.[1];
  if (!token) return Response.json({ error: "unauthorized" }, { status: 401 });
  let payload: Record<string, unknown>;
  try { payload = await readBoundedJson(request, 196608) as Record<string, unknown>; }
  catch { return Response.json({ error: "invalid_request" }, { status: 400 }); }
  if (!payload || !["availability", "confirmation", "retry", "profile", "routine", "profile_review", "profile_details", "website_edits"].includes(String(payload.action))) return Response.json({ error: "invalid_request" }, { status: 400 });
  try {
    // Supabase verifies this token and all mutations execute as the professional,
    // preserving database review guards and RLS. No privileged write client.
    const client = getMarketplaceServerClient(token);
    const { data: ownerId, error: ownerError } = await client.rpc("marketplace_current_user_id");
    if (ownerError || !ownerId) return Response.json({ error: "unauthorized" }, { status: 401 });
    let record: unknown = null;
    if (payload.action !== "retry") {
      const rpc = payload.action === "availability" ? "marketplace_update_professional_availability"
        : payload.action === "confirmation" ? "marketplace_confirm_professional_profile"
        : payload.action === "routine" ? "marketplace_save_website_routine"
        : payload.action === "website_edits" ? "marketplace_save_website_edits"
        : payload.action === "profile_details" ? "marketplace_save_website_profile_details"
        : payload.action === "profile_review" ? "marketplace_request_website_profile_review"
        : "marketplace_save_professional_profile";
      const version = { p_expected_updated_at: payload.version ?? null };
      const args = payload.action === "profile" ? { ...version, p_payload: payload.profile }
        : payload.action === "profile_review" ? { ...version, p_proposal: payload.profile }
        : payload.action === "routine" ? { ...version, p_routine: payload.routine }
        : payload.action === "website_edits" ? { ...version, p_edits: payload.edits }
        : payload.action === "profile_details" ? { ...version, p_details: payload.details }
        : payload.action === "availability" ? { ...version, p_status: payload.status } : version;
      const result = await client.rpc(rpc, args);
      if (result.error) {
        const conflict = result.error.code === "40001" || /changed in another session|website_editor_reload_required|website_review_changed/.test(result.error.message);
        if (payload.action === "website_edits" && ["website_content_blocked", "invalid_website_content",
          "website_review_attestation_required", "website_review_already_pending"].includes(result.error.message)) {
          return Response.json({ error: result.error.message }, { status: 422 });
        }
        if (payload.action === "profile_details") {
          if (result.error.message === "website_introduction_requires_review") return Response.json({ error: "introduction_review" }, { status: 422 });
          if (result.error.message === "website_location_requires_review") return Response.json({ error: "location_review" }, { status: 422 });
        }
        return Response.json({ error: conflict ? "conflict" : "save_failed" }, { status: conflict ? 409 : 422 });
      }
      record = result.data;
    }
    if (payload.action === "profile_review" || (payload.action === "website_edits" && (record as { published?: boolean })?.published === false)) {
      return Response.json({ record, propagation: "current" }, { headers: { "cache-control": "no-store" } });
    }
    const { data: profile, error } = await client.from("trainer_profiles").select("id").eq("user_id", ownerId).single();
    // A committed save is never reported as a failed write if propagation fails.
    const propagation = error || !profile ? "delayed" : await tryRevalidateProfessional(profile.id);
    return Response.json({ record, propagation }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503 });
  }
}
