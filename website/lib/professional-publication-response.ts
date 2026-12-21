// A lost or malformed response is an unknown write outcome, never a saved draft.
export async function requestProfessionalPublication(
  payload: Record<string, unknown>, token: string, request: typeof fetch = fetch,
) {
  const failure = (code: string) => ({ data: null, error: { code }, propagation: "delayed" });
  try {
    const response = await request("/api/professional-publication/", {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      if (response.status === 401) return failure("unauthorized");
      if (response.status === 409) return failure("conflict");
      if (response.status >= 500) return failure("network");
      if (response.status === 422 && payload.action === "website_edits") {
        const { error } = await response.json();
        if (["website_content_blocked", "invalid_website_content", "website_review_attestation_required",
          "website_review_already_pending"].includes(error)) return failure(error);
      }
      if (response.status === 422 && payload.action === "profile_details") {
        const code = (await response.json()).error;
        if (code === "introduction_review" || code === "location_review") return failure(code);
      }
      return failure(response.status === 400 ? "invalid_request" : "save_failed");
    }
    const result = await response.json();
    if (!result || !["current", "delayed"].includes(result.propagation)) return failure("network");
    if (payload.action === "profile" && (
      typeof result.record?.profile?.id !== "string"
      || typeof result.record?.profile?.updated_at !== "string"
      || !result.record?.status || !Array.isArray(result.record?.credentials)
    )) return failure("network");
    if (payload.action === "website_edits" && (typeof result.record?.published !== "boolean"
      || typeof result.record?.review_requested !== "boolean" || !Array.isArray(result.record?.review_fields))) return failure("network");
    if (["routine", "profile_review", "profile_details", "website_edits"].includes(String(payload.action)) && (
      typeof result.record?.id !== "string" || typeof result.record?.updated_at !== "string"
    )) return failure("network");
    if (payload.action === "profile_details" && result.record?.photo_url !== null && typeof result.record?.photo_url !== "string") return failure("network");
    return { data: result.record, error: null, propagation: result.propagation as string };
  } catch { return failure("network"); }
}
