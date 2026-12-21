"use client";

import Link from "next/link";
import CategorySpecialties from "./CategorySpecialties";
import { CategoryCatalog, CategoryMembership, CategorySnapshot, categoryCopy, categorySelectionValid } from "@/lib/category-specialties";
import { categoryAvailable, scopeCopy } from '@/lib/launch-scope';
import { planWebsiteEdits, type WebsiteEditResult } from "@/lib/website-profile-edits";
import { saveProfessionalSection } from "@/lib/professional-publication-client";
import { getProfessionalPublicationMessages } from "@/lib/i18n/professional-publication-messages";
import { focusProfileField, profileFieldTarget } from "@/lib/profile-field-navigation";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useSupabaseSession } from "@/hooks/useSupabaseSession";
import { trackEvent } from "@/lib/analytics";
import { localeFromPathname, localizePathname } from "@/lib/i18n/config";
import {
  getMarketplaceCategoryCopy,
  localizeApprovalStatus,
  localizeMarketplaceSpecialty,
  localizeServiceMode,
  marketplaceText,
} from "@/lib/i18n/marketplace-content";
import { deriveTrainerModality, getMarketplaceAppUserByAuthId } from "@/lib/marketplace-account";
import { buildProfessionalPath, getProfessionalStatusMessage } from "@/lib/marketplace-helpers";
import { PROFESSIONAL_ATTESTATION_TEXT, PROFESSIONAL_ATTESTATION_VERSION } from "@/lib/legal";
import {
  COMMON_CURRENCY_CODES,
  distanceToMeters,
  getCountryDisplayName,
  getCountryOptions,
  getDefaultCurrencyCode,
  getDistanceUnit,
  getRegionLabel,
  getRegionOptions,
  isRegionRequired,
  metersToDistance,
  metersToMiles,
  normalizeCountryCode,
  normalizeCurrencyCode,
  normalizeRegionValue,
} from "@/lib/marketplace-location";
import {
  getMarketplaceLegacyCategoryMapping,
  getMarketplaceTaxonomySelections,
} from "@/lib/marketplace-taxonomy";
import {
  ACCEPTANCE_OPTIONS,
  AVAILABILITY_OPTIONS,
  calculateProfileCompleteness,
  countWords,
  formatCredentialVerificationStatus,
  formatServicePricingSummary,
  isValidOptionalUrl,
  PRICING_BASIS_OPTIONS,
  PROFESSIONAL_EXPERIENCE_LEVEL_OPTIONS,
  PROFESSIONAL_GOAL_OPTIONS,
  PROFESSIONAL_LANGUAGE_SUGGESTIONS,
  CONSULTATION_TYPE_OPTIONS,
  type ProfessionalSectionId,
  SERVICE_MODE_OPTIONS,
  validatePublicProfessionalContent,
} from "@/lib/professional-profile";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import {
  hasCompatibleVerifiedCredential,
  REGULATED_TITLE_REVIEW_MESSAGE,
} from "@/lib/regulated-professional-titles";
import { TRUST_EVIDENCE_EXTENSIONS, validateTrustEvidenceFile } from "@/lib/trust-evidence";
import { ProfessionalTrustStatus } from "@/components/marketplace/ProfessionalTrustStatus";
import {
  professionalAcquisitionAnalytics,
  readProfessionalAcquisitionAttribution,
  readProfessionalAcquisitionMetadata,
} from "@/lib/professional-acquisition";

type CredentialDraft = {
  id: string;
  organizationName: string;
  credentialName: string;
  credentialType: string;
  credentialNumber: string;
  issueDate: string;
  expirationDate: string;
  supportingDocumentUrl: string;
  supportingReferenceUrl: string;
  verificationStatus: string;
  countryCode: string;
  jurisdiction: string;
  publicDisplay: boolean;
  reviewFeedbackPublic: string;
};

type CredentialUploadFeedback = {
  kind: "info" | "success" | "error";
  message: string;
};

type ServiceDraft = {
  id: string;
  name: string;
  description: string;
  serviceMode: string;
  durationMinutes: string;
  priceFrom: string;
  priceTo: string;
  pricingBasis: string;
  contactForPricing: boolean;
  isActive: boolean;
  currencyCode: string;
  intendedFor: string;
  includedItems: string;
  deliveryCadence: string;
  minimumCommitment: string;
  consultationType: string;
  additionalCostsNote: string;
};

type ProfessionalFormState = {
  displayName: string;
  profilePhotoUrl: string;
  professionalTitle: string;
  publicHeadline: string;
  bestFitSummary: string;
  bio: string;
  introduction: string;
  yearsExperience: string;
  selectedSpecialties: string[];
  goalTags: string[];
  experienceLevelsServed: string[];
  coachingStyle: string;
  serviceBoundaries: string;
  consultationExpectations: string;
  countryCode: string;
  city: string;
  state: string;
  postalCode: string;
  serviceArea: string;
  serviceRadius: string;
  serviceModes: string[];
  acceptanceStatus: string;
  availabilityWindows: string[];
  availabilityDetails: string;
  priceFrom: string;
  priceTo: string;
  pricingBasis: string;
  contactForPricing: boolean;
  currencyCode: string;
  websiteUrl: string;
  websiteLinkText: string;
  instagramUrl: string;
  facebookUrl: string;
  tiktokUrl: string;
  youtubeUrl: string;
  linkedinUrl: string;
  languages: string[];
  primaryCategoryStableId: string;
  additionalCategoryStableIds: string[];
};

type WebsiteDetailsSnapshot = {
  content?: { bio?: string; coaching_style?: string; languages?: string[]; availability_details?: string };
  introduction: string | null;
  photo_url: string | null;
  photo_path: string | null;
  links: { website_url: string | null; social_links: Record<string, unknown> } | null;
  country: string | null;
  region: string | null;
  location: { city: string; service_area: string } | null;
};

const websiteLinkFields = [
  ["website", "websiteUrl"], ["websiteLinkText", "websiteLinkText"],
  ["instagram", "instagramUrl"], ["facebook", "facebookUrl"], ["tiktok", "tiktokUrl"],
  ["youtube", "youtubeUrl"], ["linkedin", "linkedinUrl"],
] as const;

function websiteLinks(form: ProfessionalFormState) {
  return {
    website_url: form.websiteUrl.trim() || null,
    social_links: {
      website_label: form.websiteLinkText.trim() || null,
      instagram: form.instagramUrl.trim() || null,
      facebook: form.facebookUrl.trim() || null,
      tiktok: form.tiktokUrl.trim() || null,
      youtube: form.youtubeUrl.trim() || null,
      linkedin: form.linkedinUrl.trim() || null,
    },
  };
}

type TrainerProfileStatusRow = {
  marketplace_status: string;
  status_message: string;
  is_publicly_listed: boolean;
  review_feedback_public: string | null;
  public_slug: string | null;
};

type TrainerProfileRow = {
  updated_at: string;
  id: string;
  bio: string | null;
  years_experience: number | null;
  location_city: string | null;
  location_state: string | null;
  country_code: string | null;
  postal_code: string | null;
  primary_specialty: string | null;
  secondary_specialties: string[] | null;
  marketplace_specialties: string[] | null;
  marketplace_goal_tags: string[] | null;
  experience_levels_served: string[] | null;
  public_headline: string | null;
  best_fit_summary: string | null;
  coaching_style: string | null;
  coaching_approach: string | null;
  service_boundaries: string | null;
  consultation_expectations: string | null;
  modality: string | null;
  verification_status: string | null;
  profile_live: boolean | null;
  accepting_clients: boolean | null;
  client_acceptance_status: string | null;
  typical_availability: string[] | null;
  availability_details: string | null;
  marketplace_price_min_cents: number | null;
  marketplace_price_max_cents: number | null;
  marketplace_pricing_basis: string | null;
  marketplace_currency_code: string | null;
  contact_for_pricing: boolean | null;
  website_url: string | null;
  social_links: Record<string, unknown> | null;
  public_slug: string | null;
  public_display_name: string | null;
  professional_title: string | null;
  review_feedback_public: string | null;
  languages: string[] | null;
};

type MatchingProfileRow = {
  delivery_modes: unknown;
  goal_tags: unknown;
  experience_tags: unknown;
  price_min_cents: number | null;
  price_max_cents: number | null;
  availability_summary: unknown;
  currency_code: string | null;
};

type TrainerLocationRow = {
  id: string;
  location_name: string | null;
  location_city: string | null;
  location_state: string | null;
  service_radius_miles: number | null;
  country_code: string | null;
  postal_code: string | null;
  service_radius_meters: number | null;
  is_primary: boolean | null;
};
type CertificationRow = {
  id: string;
  cert_name: string | null;
  issuing_body: string | null;
  cert_org: string | null;
  cert_id: string | null;
  credential_number: string | null;
  credential_type: string | null;
  issue_date: string | null;
  expiration_date: string | null;
  expiry_date: string | null;
  document_url: string | null;
  supporting_reference_url: string | null;
  verification_status: string | null;
  credential_country_code: string | null;
  credential_jurisdiction: string | null;
  public_display: boolean | null;
  review_feedback_public: string | null;
};
type ServiceOfferingRow = {
  id: string;
  name: string;
  description: string | null;
  service_mode: string | null;
  duration_minutes: number | null;
  price_min_cents: number | null;
  price_max_cents: number | null;
  pricing_basis: string | null;
  contact_for_pricing: boolean | null;
  is_active: boolean | null;
  currency_code: string | null;
  intended_for: string | null;
  included_items: string[] | null;
  delivery_cadence: string | null;
  minimum_commitment: string | null;
  consultation_type: string | null;
  additional_costs_note: string | null;
};
type UploadedProfilePhoto = { publicUrl: string; storagePath: string };
type FieldErrors = Record<string, string>;

const CREDENTIAL_DOCUMENT_BUCKET = "credential-documents";
const CREDENTIAL_DOCUMENT_MAX_BYTES = 8 * 1024 * 1024;
const CREDENTIAL_DOCUMENT_EXTENSIONS = TRUST_EVIDENCE_EXTENSIONS;

const initialFormState: ProfessionalFormState = {
  displayName: "",
  profilePhotoUrl: "",
  professionalTitle: "",
  publicHeadline: "",
  bestFitSummary: "",
  bio: "",
  introduction: "",
  yearsExperience: "",
  selectedSpecialties: [],
  goalTags: [],
  experienceLevelsServed: [],
  coachingStyle: "",
  serviceBoundaries: "",
  consultationExpectations: "",
  countryCode: "US",
  city: "",
  state: "",
  postalCode: "",
  serviceArea: "",
  serviceRadius: "25",
  serviceModes: [],
  acceptanceStatus: "accepting",
  availabilityWindows: [],
  availabilityDetails: "",
  priceFrom: "",
  priceTo: "",
  pricingBasis: "",
  contactForPricing: false,
  currencyCode: "USD",
  websiteUrl: "",
  websiteLinkText: "",
  instagramUrl: "",
  facebookUrl: "",
  tiktokUrl: "",
  youtubeUrl: "",
  linkedinUrl: "",
  languages: [],
  primaryCategoryStableId: "",
  additionalCategoryStableIds: [],
};

function formatLocalizedServicePricingSummary(service: ServiceDraft | ProfessionalFormState, locale: ReturnType<typeof localeFromPathname>) {
  if (service.contactForPricing) return marketplaceText(locale, "Contact for pricing");
  if (!service.priceFrom.trim()) return marketplaceText(locale, "Pricing not listed");

  const amount = formatServicePricingSummary({ ...service, pricingBasis: "" });
  const basis = PRICING_BASIS_OPTIONS.find((option) => option.value === service.pricingBasis)?.label;
  return basis ? `${amount} · ${marketplaceText(locale, basis)}` : amount;
}

function createEmptyCredentialDraft(): CredentialDraft {
  return {
    id: crypto.randomUUID(), organizationName: "", credentialName: "", credentialType: "",
    credentialNumber: "", issueDate: "", expirationDate: "", supportingDocumentUrl: "",
    supportingReferenceUrl: "", verificationStatus: "unverified", countryCode: "US", jurisdiction: "",
    publicDisplay: true, reviewFeedbackPublic: "",
  };
}

const defaultExpandedSections: Record<ProfessionalSectionId, boolean> = {
  about: true,
  fit: true,
  offer: true,
  work: true,
  pricing: true,
  credentials: true,
  links: true,
};

function createEmptyServiceDraft(): ServiceDraft {
  return {
    id: crypto.randomUUID(), name: "", description: "", serviceMode: "", durationMinutes: "",
    priceFrom: "", priceTo: "", pricingBasis: "session", contactForPricing: false, isActive: true,
    currencyCode: "USD",
    intendedFor: "",
    includedItems: "",
    deliveryCadence: "",
    minimumCommitment: "",
    consultationType: "unspecified",
    additionalCostsNote: "",
  };
}

function buildDistinctValues(values: Array<string | null | undefined>) {
  return [...new Set(values.map((value) => value?.trim()).filter(Boolean) as string[])];
}

function parseStringArray(value: unknown) {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim())) : [];
}

function getJsonString(record: Record<string, unknown> | null, key: string) {
  const value = record?.[key];
  return typeof value === "string" ? value : "";
}

function isPrivateCredentialPath(value: string, ownerId?: string) {
  const normalized = value.trim();
  if (!normalized || /^https?:\/\//i.test(normalized) || normalized.includes("..")) return false;
  return ownerId ? normalized.startsWith(`${ownerId}/`) : normalized.split("/").length >= 3;
}

function isLegacyCredentialUrl(value: string) {
  return /^https?:\/\//i.test(value.trim());
}

function FieldError({ name, errors, translate }: { name: string; errors: FieldErrors; translate?: (value: string) => string }) {
  return errors[name] ? <span className="field-error" role="alert">{translate?.(errors[name]) ?? errors[name]}</span> : null;
}

function dollarsToCents(value: string) {
  if (!value.trim()) return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : null;
}

function ProfessionalSectionHeader({
  id,
  eyebrow,
  title,
  summary,
  complete,
  statusLabel,
  expanded,
  onToggle,
  translate = (value) => value,
}: {
  id: string;
  eyebrow: string;
  title: string;
  summary: string;
  complete: boolean;
  statusLabel?: string;
  expanded: boolean;
  onToggle: () => void;
  translate?: (value: string) => string;
}) {
  return (
    <div className="professional-section-header">
      <div className="professional-section-heading">
        <div className="eyebrow">{eyebrow}</div>
        <h3 id={id} className="section-title section-title-compact">{title}</h3>
        {!expanded ? <p className="professional-section-summary">{summary}</p> : null}
      </div>
      <div className="professional-section-controls">
        <span className={`professional-section-status${complete ? " is-complete" : ""}`}>
          {statusLabel ?? translate(complete ? "Complete" : "Needs attention")}
        </span>
        <button
          type="button"
          className="button button-secondary professional-section-toggle"
          aria-expanded={expanded}
          onClick={onToggle}
        >
          {translate(expanded ? "Collapse" : "Edit")}
        </button>
      </div>
    </div>
  );
}

export function ProfessionalProfileEditor() {
  const { user, isLoading, isConfigured } = useSupabaseSession();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const locale = localeFromPathname(pathname);
  const publicationCopy = getProfessionalPublicationMessages(locale);
  const t = (value: string) => marketplaceText(locale, value);
  const marketplaceCountryOptions = getCountryOptions(locale);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const credentialInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [profileVersion, setProfileVersion] = useState<string | null>(null);
  const [categoryMemberships, setCategoryMemberships] = useState<CategoryMembership[]>([]);
  const [categoryCatalog, setCategoryCatalog] = useState<CategoryCatalog>([]);
  const [propagationDelayed, setPropagationDelayed] = useState(false);
  const [saveConflict, setSaveConflict] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const profileLoadKey = `${user?.id ?? ""}:${reloadVersion}`;
  const userId = user?.id;
  const [profileLoad, setProfileLoad] = useState<{ key: string; failed: boolean } | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [form, setForm] = useState<ProfessionalFormState>(initialFormState);
  const [credentials, setCredentials] = useState<CredentialDraft[]>([createEmptyCredentialDraft()]);
  const [services, setServices] = useState<ServiceDraft[]>([createEmptyServiceDraft()]);
  const [primaryLocationId, setPrimaryLocationId] = useState<string | null>(null);
  const [selectedPhotoFile, setSelectedPhotoFile] = useState<File | null>(null);
  const [removeCurrentPhoto, setRemoveCurrentPhoto] = useState(false);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const saveInFlight = useRef(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackType, setFeedbackType] = useState<"success" | "error">("success");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [focusTarget, setFocusTarget] = useState<{ id: string } | null>(null);
  const validationTargets = useRef<Record<string, { id: string; serviceId?: string; credentialId?: string }>>({});
  const [approvalStatus, setApprovalStatus] = useState("draft");
  const [hasPublishedProfile, setHasPublishedProfile] = useState(false);
  const [websiteReviewStatus, setWebsiteReviewStatus] = useState<string | null>(null);
  const [websiteDetails, setWebsiteDetails] = useState<WebsiteDetailsSnapshot | null>(null);
  const approvedLocation = useRef<{ city: string; area: string } | null>(null);
  const publishedServiceIds = useRef(new Set<string>());
  const [reviewFeedbackPublic, setReviewFeedbackPublic] = useState<string | null>(null);
  const [publicProfileId, setPublicProfileId] = useState<string | null>(null);
  const [profileViewCount, setProfileViewCount] = useState<number | null | undefined>(undefined);
  const [profileSlug, setProfileSlug] = useState("");
  const [isPubliclyListed, setIsPubliclyListed] = useState(false);
  const [statusMessageOverride, setStatusMessageOverride] = useState<string | null>(null);
  const [hasAcceptedProfessionalTerms, setHasAcceptedProfessionalTerms] = useState(false);
  const [expandedSections, setExpandedSections] = useState(defaultExpandedSections);
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [editingCredentialId, setEditingCredentialId] = useState<string | null>(null);
  const [languageDraft, setLanguageDraft] = useState("");
  const [selectedCredentialFiles, setSelectedCredentialFiles] = useState<Record<string, File>>({});
  const [credentialUploadFeedback, setCredentialUploadFeedback] = useState<Record<string, CredentialUploadFeedback>>({});
  const [savedFormSnapshot, setSavedFormSnapshot] = useState("");
  const resetSavedFormSnapshot = useRef(true);
  const onboardingTracked = useRef(false);
  const approvalTracked = useRef(false);
  useEffect(() => {
    if (!focusTarget) return;
    focusProfileField(focusTarget.id, document, window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, [focusTarget]);
  const professionalAnalytics = useMemo(() => {
    const queryAttribution = readProfessionalAcquisitionAttribution(searchParams);
    const metadataAttribution = readProfessionalAcquisitionMetadata(user?.user_metadata?.professional_acquisition);
    return professionalAcquisitionAnalytics(
      Object.keys(queryAttribution).length > 0 ? queryAttribution : metadataAttribution,
    );
  }, [searchParams, user?.user_metadata?.professional_acquisition]);
  const trackProfileStart = useEffectEvent(() => {
    if (onboardingTracked.current) return;
    onboardingTracked.current = true;
    trackEvent("professional_onboarding_started", {
      ...professionalAnalytics,
      source_page: "professional_profile_editor",
    });
  });

  const snapshot = useMemo(() => JSON.stringify({ form, credentials, services, categories: categoryMemberships, removeCurrentPhoto,
    photo: selectedPhotoFile ? [selectedPhotoFile.name, selectedPhotoFile.size, selectedPhotoFile.lastModified] : null,
    documents: Object.entries(selectedCredentialFiles).map(([id, file]) => [id, file.name, file.size, file.lastModified]),
  }), [form, credentials, services, categoryMemberships, removeCurrentPhoto, selectedPhotoFile, selectedCredentialFiles]);
  useEffect(() => {
    if (resetSavedFormSnapshot.current) {
      setSavedFormSnapshot(snapshot);
      resetSavedFormSnapshot.current = false;
      setIsDirty(false);
    } else setIsDirty(snapshot !== savedFormSnapshot);
  }, [snapshot, savedFormSnapshot]);

  const selectedCategoryStableIds = useMemo(
    () => buildDistinctValues([form.primaryCategoryStableId, ...form.additionalCategoryStableIds]),
    [form.additionalCategoryStableIds, form.primaryCategoryStableId],
  );
  const selectedTaxonomyCategories = useMemo(
    () => getMarketplaceTaxonomySelections(selectedCategoryStableIds),
    [selectedCategoryStableIds],
  );
  const selectedCategoryNotes = useMemo(
    () => buildDistinctValues(selectedTaxonomyCategories.map((category) => category.editorNote ?? null)),
    [selectedTaxonomyCategories],
  );
  const regionOptions = getRegionOptions(form.countryCode);
  const regionLabel = getRegionLabel(form.countryCode);
  const distanceUnit = getDistanceUnit(form.countryCode);
  const distanceLabel = distanceUnit === "mi" ? "miles" : "km";
  const offersInPerson = form.serviceModes.includes("in_person") || form.serviceModes.includes("hybrid");
  const completeness = useMemo(() => calculateProfileCompleteness({
    name: form.displayName,
    professionalTitle: form.professionalTitle,
    publicHeadline: form.publicHeadline,
    bestFitSummary: form.bestFitSummary,
    profilePhotoUrl: removeCurrentPhoto ? "" : photoPreviewUrl || form.profilePhotoUrl,
    bio: form.bio,
    goalTags: form.goalTags,
    experienceLevelsServed: form.experienceLevelsServed,
    yearsExperience: form.yearsExperience,
    consultationExpectations: form.consultationExpectations,
    primaryCategory: form.primaryCategoryStableId,
    specialties: form.selectedSpecialties,
    serviceModes: form.serviceModes,
    countryCode: form.countryCode,
    city: form.city,
    state: form.state,
    services,
    profilePriceFrom: form.priceFrom,
    profileContactForPricing: form.contactForPricing,
    availability: form.availabilityWindows,
    acceptanceStatus: form.acceptanceStatus,
  }), [form, photoPreviewUrl, removeCurrentPhoto, services]);
  const bioWordCount = countWords(form.bio);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !userId) return;
    const marketplaceClient = supabase;
    const currentUserId = userId;
    let isMounted = true;

    async function loadProfile() {
      resetSavedFormSnapshot.current = true;
      const appUser = await getMarketplaceAppUserByAuthId(marketplaceClient, currentUserId);
      if (!isMounted) return;
      if (!appUser) throw new Error("Marketplace account not found.");

      const [statusResult, profileResult] = await Promise.all([
        marketplaceClient.from("marketplace_trainer_profile_status_v1")
          .select("marketplace_status,status_message,is_publicly_listed,review_feedback_public,public_slug")
          .eq("user_id", appUser.id).maybeSingle(),
        marketplaceClient.from("trainer_profiles")
          .select("id,updated_at,bio,years_experience,location_city,location_state,country_code,postal_code,primary_specialty,secondary_specialties,marketplace_specialties,marketplace_goal_tags,experience_levels_served,public_headline,best_fit_summary,coaching_style,coaching_approach,service_boundaries,consultation_expectations,modality,verification_status,profile_live,accepting_clients,client_acceptance_status,typical_availability,availability_details,marketplace_price_min_cents,marketplace_price_max_cents,marketplace_pricing_basis,marketplace_currency_code,contact_for_pricing,website_url,social_links,public_slug,public_display_name,professional_title,review_feedback_public,languages")
          .eq("user_id", appUser.id).maybeSingle(),
      ]);
      if (!isMounted) return;
      if (statusResult.error) throw statusResult.error;
      if (profileResult.error) throw profileResult.error;

      const statusData = statusResult.data as TrainerProfileStatusRow | null;
      const profile = profileResult.data as TrainerProfileRow | null;
      const published = profile?.profile_live === true && profile.verification_status === "verified";
      setHasPublishedProfile(published);
      setWebsiteReviewStatus(null);
      setWebsiteDetails(null);
      approvedLocation.current = null;
      publishedServiceIds.current = new Set();
      setApprovalStatus(statusData?.marketplace_status ?? "draft");
      setReviewFeedbackPublic(statusData?.review_feedback_public ?? profile?.review_feedback_public ?? null);
      setStatusMessageOverride(statusData?.status_message ?? null);
      setIsPubliclyListed(Boolean(statusData?.is_publicly_listed));

      if (!profile) {
        trackProfileStart();
        setProfileViewCount(0);
        setForm((current) => ({
          ...current,
          displayName: [appUser.first_name, appUser.last_name].filter(Boolean).join(" "),
          profilePhotoUrl: appUser.profile_photo_url ?? "",
        }));
        return;
      }

      setProfileVersion(profile.updated_at);
      setIsDirty(false);
      setPublicProfileId(profile.id);
      setProfileSlug(statusData?.public_slug ?? profile.public_slug ?? "");

      const viewCountResult = await marketplaceClient
        .from("professional_profile_view_counts")
        .select("view_count")
        .eq("trainer_profile_id", profile.id)
        .maybeSingle();
      if (isMounted) {
        const count = Number(viewCountResult.data?.view_count ?? 0);
        setProfileViewCount(!viewCountResult.error && Number.isSafeInteger(count) && count >= 0 ? count : null);
      }

      const [matchingResult, categoryResult, credentialResult, locationResult, offeringResult, reviewResult, detailsResult] = await Promise.all([
        marketplaceClient.from("provider_matching_profiles")
          .select("delivery_modes,goal_tags,experience_tags,price_min_cents,price_max_cents,availability_summary,currency_code")
          .eq("trainer_profile_id", profile.id).maybeSingle(),
        marketplaceClient.rpc("professional_category_snapshot", { p_trainer_profile_id: profile.id }),
        marketplaceClient.from("certifications")
          .select("id,cert_name,issuing_body,cert_org,cert_id,credential_number,credential_type,issue_date,expiration_date,expiry_date,document_url,supporting_reference_url,verification_status,credential_country_code,credential_jurisdiction,public_display,review_feedback_public")
          .eq("trainer_profile_id", profile.id).eq("is_active", true).order("created_at", { ascending: true }),
        marketplaceClient.from("trainer_locations")
          .select("id,location_name,location_city,location_state,country_code,postal_code,service_radius_miles,service_radius_meters,is_primary")
          .eq("trainer_profile_id", profile.id).order("is_primary", { ascending: false }),
        marketplaceClient.from("trainer_service_offerings")
          .select("id,name,description,service_mode,duration_minutes,price_min_cents,price_max_cents,pricing_basis,currency_code,contact_for_pricing,is_active,intended_for,included_items,delivery_cadence,minimum_commitment,consultation_type,additional_costs_note")
          .eq("trainer_profile_id", profile.id).order("sort_order", { ascending: true }),
        published ? marketplaceClient.rpc("marketplace_current_website_profile_review") : Promise.resolve(null),
        published ? marketplaceClient.rpc("marketplace_current_website_profile_details") : Promise.resolve(null),
      ]);
      if (!isMounted) return;
      for (const result of [matchingResult, categoryResult, credentialResult, locationResult, offeringResult]) {
        if (result.error) throw result.error;
      }

      const matching = matchingResult.data as MatchingProfileRow | null;
      const categorySnapshot = categoryResult.data as CategorySnapshot | null;
      if (!Array.isArray(categorySnapshot?.services)) throw new Error("Invalid professional category snapshot.");
      const memberships = categorySnapshot.services;
      const featuredCategory = memberships.find((entry) => entry.is_primary);
      const rawCategories = memberships.map((entry) => entry.category_slug);
      setCategoryMemberships(memberships);
      const impliedModes = buildDistinctValues(rawCategories.flatMap((identifier) => getMarketplaceLegacyCategoryMapping(identifier)?.impliedServiceModes ?? []));
      const impliedSpecialties = buildDistinctValues(rawCategories.flatMap((identifier) => getMarketplaceLegacyCategoryMapping(identifier)?.impliedSpecialties ?? []));
      const loadedModes = buildDistinctValues([...parseStringArray(matching?.delivery_modes), ...impliedModes]);
      const location = ((locationResult.data ?? []) as TrainerLocationRow[])[0] ?? null;
      const availabilityRecord = matching?.availability_summary && typeof matching.availability_summary === "object"
        ? matching.availability_summary as Record<string, unknown>
        : null;
      if (published && (detailsResult?.error || reviewResult?.error)) throw new Error("Could not load website editing status.");
      const details = (detailsResult?.data ?? null) as WebsiteDetailsSnapshot | null;
      setWebsiteDetails(details);
      const socialLinks = details?.links?.social_links ?? profile.social_links;
      approvedLocation.current = {
        city: location?.location_city ?? profile.location_city ?? "",
        area: location?.location_name ?? "",
      };
      const savedSpecialties = buildDistinctValues(memberships.flatMap((entry) => [entry.primary_specialty, ...entry.secondary_specialties]));
      const loadedSpecialties = savedSpecialties.length > 0
        ? savedSpecialties
        : buildDistinctValues([...parseStringArray(profile.marketplace_specialties), ...impliedSpecialties]);
      const loadedGoals = parseStringArray(profile.marketplace_goal_tags).length > 0
        ? parseStringArray(profile.marketplace_goal_tags)
        : parseStringArray(matching?.goal_tags);
      const loadedExperienceLevels = parseStringArray(profile.experience_levels_served).length > 0
        ? parseStringArray(profile.experience_levels_served)
        : parseStringArray(matching?.experience_tags);
      const countryCode = normalizeCountryCode(details?.country ?? location?.country_code ?? profile.country_code);
      const distanceUnit = getDistanceUnit(countryCode);
      const radius = location?.service_radius_meters != null
        ? metersToDistance(location.service_radius_meters, distanceUnit)
        : location?.service_radius_miles != null
          ? metersToDistance(distanceToMeters(location.service_radius_miles, "mi"), distanceUnit)
          : 25;
      const currencyCode = normalizeCurrencyCode(
        profile.marketplace_currency_code ?? matching?.currency_code,
        getDefaultCurrencyCode(countryCode),
      );

      resetSavedFormSnapshot.current = true;
      setPrimaryLocationId(location?.id ?? null);
      setForm({
        displayName: profile.public_display_name ?? "",
        profilePhotoUrl: details?.photo_url ?? appUser.profile_photo_url ?? "",
        professionalTitle: profile.professional_title ?? "",
        publicHeadline: profile.public_headline ?? "",
        bestFitSummary: profile.best_fit_summary ?? "",
        bio: details?.content?.bio ?? profile.bio ?? "",
        introduction: details?.introduction ?? "",
        yearsExperience: profile.years_experience == null ? "" : String(profile.years_experience),
        selectedSpecialties: loadedSpecialties,
        goalTags: loadedGoals,
        experienceLevelsServed: loadedExperienceLevels,
        coachingStyle: details?.content?.coaching_style ?? profile.coaching_approach ?? profile.coaching_style ?? "",
        serviceBoundaries: profile.service_boundaries ?? "",
        consultationExpectations: profile.consultation_expectations ?? "",
        countryCode,
        city: details?.location?.city ?? approvedLocation.current.city,
        state: normalizeRegionValue(countryCode, details?.region ?? location?.location_state ?? profile.location_state),
        postalCode: location?.postal_code ?? profile.postal_code ?? "",
        serviceArea: details?.location?.service_area ?? approvedLocation.current.area,
        serviceRadius: String(Math.round(radius * 10) / 10),
        serviceModes: loadedModes,
        acceptanceStatus: profile.client_acceptance_status ?? (profile.accepting_clients === false ? "not_accepting" : "accepting"),
        availabilityWindows: parseStringArray(profile.typical_availability).length > 0
          ? parseStringArray(profile.typical_availability)
          : parseStringArray(availabilityRecord?.windows),
        availabilityDetails: details?.content?.availability_details ?? profile.availability_details ?? (typeof availabilityRecord?.details === "string" ? availabilityRecord.details : ""),
        priceFrom: profile.marketplace_price_min_cents != null
          ? String(profile.marketplace_price_min_cents / 100)
          : matching?.price_min_cents != null ? String(matching.price_min_cents / 100) : "",
        priceTo: profile.marketplace_price_max_cents != null
          ? String(profile.marketplace_price_max_cents / 100)
          : matching?.price_max_cents != null ? String(matching.price_max_cents / 100) : "",
        pricingBasis: profile.marketplace_pricing_basis ?? "",
        contactForPricing: Boolean(profile.contact_for_pricing),
        currencyCode,
        websiteUrl: (details?.links ? details.links.website_url : profile.website_url) ?? "",
        websiteLinkText: getJsonString(socialLinks, "website_label"),
        instagramUrl: getJsonString(socialLinks, "instagram"),
        facebookUrl: getJsonString(socialLinks, "facebook"),
        tiktokUrl: getJsonString(socialLinks, "tiktok"),
        youtubeUrl: getJsonString(socialLinks, "youtube"),
        linkedinUrl: getJsonString(socialLinks, "linkedin"),
        languages: parseStringArray(details?.content?.languages ?? profile.languages),
        primaryCategoryStableId: featuredCategory?.category_slug ?? "",
        additionalCategoryStableIds: memberships.filter((entry) => !entry.is_primary).map((entry) => entry.category_slug),
      });

      const loadedCredentials = (credentialResult.data ?? []) as CertificationRow[];
      if (loadedCredentials.length > 0) {
        setCredentials(loadedCredentials.map((credential) => ({
          id: credential.id,
          organizationName: credential.issuing_body ?? credential.cert_org ?? "",
          credentialName: credential.cert_name ?? "",
          credentialType: credential.credential_type ?? "",
          credentialNumber: credential.credential_number ?? credential.cert_id ?? "",
          issueDate: credential.issue_date ?? "",
          expirationDate: credential.expiration_date ?? credential.expiry_date ?? "",
          supportingDocumentUrl: credential.document_url ?? "",
          supportingReferenceUrl: credential.supporting_reference_url ?? "",
          verificationStatus: credential.verification_status ?? "unverified",
          countryCode: normalizeCountryCode(credential.credential_country_code ?? countryCode),
          jurisdiction: credential.credential_jurisdiction ?? "",
          publicDisplay: credential.public_display !== false,
          reviewFeedbackPublic: credential.review_feedback_public ?? "",
        })));
      } else {
        setCredentials([]);
      }

      const loadedOfferings = (offeringResult.data ?? []) as ServiceOfferingRow[];
      if (published) {
        publishedServiceIds.current = new Set(loadedOfferings.map((offering) => offering.id));
        setWebsiteReviewStatus(reviewResult?.data?.status ?? null);
      }
      if (loadedOfferings.length > 0) {
        setServices(loadedOfferings.map((offering) => ({
          id: offering.id,
          name: offering.name,
          description: offering.description ?? "",
          serviceMode: offering.service_mode ?? "",
          durationMinutes: offering.duration_minutes == null ? "" : String(offering.duration_minutes),
          priceFrom: offering.price_min_cents == null ? "" : String(offering.price_min_cents / 100),
          priceTo: offering.price_max_cents == null ? "" : String(offering.price_max_cents / 100),
          pricingBasis: offering.pricing_basis ?? "session",
          contactForPricing: Boolean(offering.contact_for_pricing),
          isActive: offering.is_active !== false,
          currencyCode: normalizeCurrencyCode(offering.currency_code, currencyCode),
          intendedFor: offering.intended_for ?? "",
          includedItems: parseStringArray(offering.included_items).join("\n"),
          deliveryCadence: offering.delivery_cadence ?? "",
          minimumCommitment: offering.minimum_commitment ?? "",
          consultationType: offering.consultation_type ?? "unspecified",
          additionalCostsNote: offering.additional_costs_note ?? "",
        })));
      } else {
        setServices([]);
      }

      const hasAbout = Boolean(
        profile.public_display_name?.trim()
          && profile.professional_title?.trim()
          && profile.bio?.trim()
          && appUser.profile_photo_url,
      );
      const hasOffer = categorySelectionValid(memberships) && loadedOfferings.some((offering) => offering.is_active !== false);
      const hasFit = Boolean(
        profile.public_headline?.trim()
          && profile.best_fit_summary?.trim()
          && loadedGoals.length > 0
          && loadedExperienceLevels.length > 0,
      );
      const hasWork = Boolean(
        loadedModes.length > 0
          && profile.client_acceptance_status
          && (parseStringArray(profile.typical_availability).length > 0 || parseStringArray(availabilityRecord?.windows).length > 0),
      );
      setExpandedSections({
        about: !hasAbout,
        fit: !hasFit,
        offer: !hasOffer,
        work: !hasWork,
        pricing: false,
        credentials: false,
        links: false,
      });
    }

    loadProfile()
      .then(() => { if (isMounted) setProfileLoad({ key: profileLoadKey, failed: false }); })
      .catch(() => { if (isMounted) setProfileLoad({ key: profileLoadKey, failed: true }); });
    return () => { isMounted = false; };
  }, [profileLoadKey, userId]);

  useEffect(() => {
    if (!user || approvalStatus !== "approved" || approvalTracked.current) return;
    const marker = `elevare.professional-profile-approved:${publicProfileId ?? "pending"}`;
    try {
      if (window.sessionStorage.getItem(marker)) return;
      window.sessionStorage.setItem(marker, "1");
    } catch { /* The approval event remains optional if browser storage is unavailable. */ }
    approvalTracked.current = true;
    trackEvent("professional_profile_approved", {
      ...professionalAnalytics,
      source_page: "professional_profile_editor",
    });
  }, [approvalStatus, professionalAnalytics, publicProfileId, user]);

  function toggleArrayField(
    field: "serviceModes" | "availabilityWindows" | "goalTags" | "experienceLevelsServed",
    value: string,
  ) {
    setForm((current) => ({
      ...current,
      [field]: current[field].includes(value)
        ? current[field].filter((entry) => entry !== value)
        : [...current[field], value],
    }));
  }


  function updateService(id: string, updates: Partial<ServiceDraft>) {
    setServices((current) => current.map((service) => service.id === id ? { ...service, ...updates } : service));
    setFieldErrors((current) => {
      if (!current.services) return current;
      const next = { ...current };
      delete next.services;
      return next;
    });
  }

  function moveService(id: string, direction: -1 | 1) {
    setServices((current) => {
      const currentIndex = current.findIndex((service) => service.id === id);
      const nextIndex = currentIndex + direction;
      if (currentIndex < 0 || nextIndex < 0 || nextIndex >= current.length) return current;

      const reordered = [...current];
      [reordered[currentIndex], reordered[nextIndex]] = [reordered[nextIndex], reordered[currentIndex]];
      return reordered;
    });
  }

  function updateCredential(id: string, updates: Partial<CredentialDraft>) {
    setCredentials((current) => current.map((credential) => credential.id === id ? { ...credential, ...updates } : credential));
  }

  function addService() {
    const service = {
      ...createEmptyServiceDraft(),
      currencyCode: normalizeCurrencyCode(form.currencyCode, getDefaultCurrencyCode(form.countryCode)),
    };
    setServices((current) => [...current, service]);
    setEditingServiceId(service.id);
    setFocusTarget({ id: `profile-service-${service.id}-name` });
  }

  function addCredential() {
    const credential = { ...createEmptyCredentialDraft(), countryCode: form.countryCode };
    setCredentials((current) => [...current, credential]);
    setEditingCredentialId(credential.id);
  }

  function addLanguage() {
    const language = languageDraft.trim();
    if (!language || form.languages.some((entry) => entry.toLowerCase() === language.toLowerCase())) return;
    setForm((current) => ({ ...current, languages: [...current.languages, language] }));
    setLanguageDraft("");
  }

  function toggleSection(section: ProfessionalSectionId) {
    setExpandedSections((current) => ({ ...current, [section]: !current[section] }));
  }

  function updateCountry(nextCountryCode: string) {
    setForm((current) => {
      const countryCode = normalizeCountryCode(nextCountryCode);
      const previousDefaultCurrency = getDefaultCurrencyCode(current.countryCode);
      return {
        ...current,
        countryCode,
        state: "",
        serviceRadius: "25",
        currencyCode: current.currencyCode === previousDefaultCurrency
          ? getDefaultCurrencyCode(countryCode)
          : current.currencyCode,
      };
    });
  }

  function focusCompletenessItem(section: ProfessionalSectionId, fieldId: string) {
    const target = profileFieldTarget(fieldId);
    setExpandedSections((current) => ({ ...current, [target?.section ?? section]: true }));
    if (fieldId === "services") {
      const hidden = services.find(service => !service.isActive && service.name.trim());
      if (hidden) {
        setEditingServiceId(hidden.id);
        setFocusTarget({ id: `profile-service-${hidden.id}-visibility` });
        return;
      }
    }
    if (target) setFocusTarget({ id: target.id });
  }

  function goToField(field: string) {
    const target = profileFieldTarget(field);
    if (!target) return;
    if (target.section) setExpandedSections(current => ({ ...current, [target.section]: true }));
    const detail = validationTargets.current[field];
    if (detail?.serviceId) setEditingServiceId(detail.serviceId);
    if (detail?.credentialId) setEditingCredentialId(detail.credentialId);
    setFocusTarget({ id: detail?.id ?? target.id });
  }

  function choosePhoto(file: File | null) {
    if (!file) return;
    if (!file.type.match(/^image\/(jpeg|png|webp)$/)) {
      setFieldErrors((current) => ({ ...current, photo: "Choose a JPG, PNG, or WebP image." }));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setFieldErrors((current) => ({ ...current, photo: "Choose an image smaller than 10 MB." }));
      return;
    }
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setSelectedPhotoFile(file);
    setPhotoPreviewUrl(URL.createObjectURL(file));
    setRemoveCurrentPhoto(false);
    setFieldErrors((current) => ({ ...current, photo: "" }));
  }

  async function chooseCredentialDocument(credentialId: string, file: File | null) {
    if (!file) return;
    const validation = await validateTrustEvidenceFile(file);
    if (!validation.valid) {
      setCredentialUploadFeedback((current) => ({
        ...current,
        [credentialId]: { kind: "error", message: validation.error },
      }));
      return;
    }
    setSelectedCredentialFiles((current) => ({ ...current, [credentialId]: file }));
    setCredentialUploadFeedback((current) => ({
      ...current,
        [credentialId]: { kind: "info", message: "Selected file is ready for private upload when you save." },
    }));
    trackEvent("credential_submission_started", { evidence_type: "document" });
  }

  async function uploadCredentialDocument(credential: CredentialDraft, file: File) {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !user) throw new Error("Sign in again before uploading credential evidence.");
    const extension = CREDENTIAL_DOCUMENT_EXTENSIONS[file.type];
    if (!extension || file.size > CREDENTIAL_DOCUMENT_MAX_BYTES) {
      throw new Error("Credential evidence must be a PDF, JPG, PNG, or WebP file smaller than 8 MB.");
    }

    const storagePath = `${user.id}/${credential.id}/${crypto.randomUUID()}.${extension}`;
    setCredentialUploadFeedback((current) => ({
      ...current,
      [credential.id]: { kind: "info", message: "Uploading supporting document privately..." },
    }));
    const uploadResult = await supabase.storage.from(CREDENTIAL_DOCUMENT_BUCKET).upload(storagePath, file, {
      cacheControl: "3600",
      contentType: file.type,
      upsert: false,
    });
    if (uploadResult.error) throw uploadResult.error;
    return storagePath;
  }

  async function viewCredentialDocument(credential: CredentialDraft) {
    const documentReference = credential.supportingDocumentUrl.trim();
    if (!user || !isPrivateCredentialPath(documentReference, user.id)) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setCredentialUploadFeedback((current) => ({
      ...current,
      [credential.id]: { kind: "info", message: "Creating a temporary private link..." },
    }));
    const signedUrlResult = await supabase.storage
      .from(CREDENTIAL_DOCUMENT_BUCKET)
      .createSignedUrl(documentReference, 300);
    if (signedUrlResult.error) {
      setCredentialUploadFeedback((current) => ({
        ...current,
        [credential.id]: { kind: "error", message: "The private document could not be opened. Try again." },
      }));
      return;
    }

    setCredentialUploadFeedback((current) => ({
      ...current,
      [credential.id]: { kind: "success", message: "Temporary access expires in 5 minutes." },
    }));
    window.open(signedUrlResult.data.signedUrl, "_blank", "noopener,noreferrer");
  }

  function validateForm(isSubmission: boolean) {
    const errors: FieldErrors = {};
    validationTargets.current = {};
    if (!publicProfileId && !categorySelectionValid(categoryMemberships)) errors.specialties = categoryCopy[locale].review;
    const activeServices = services.filter((service) => service.isActive && service.name.trim());
    const urlFields = [
      ["website", form.websiteUrl], ["instagram", form.instagramUrl], ["facebook", form.facebookUrl], ["tiktok", form.tiktokUrl],
      ["youtube", form.youtubeUrl], ["linkedin", form.linkedinUrl],
    ];
    if (!websiteDetails) urlFields.forEach(([key, value]) => { if (!isValidOptionalUrl(value)) errors[key] = "Enter a complete http:// or https:// URL."; });
    if (!websiteDetails && form.websiteLinkText.trim().length > 80) {
      errors.websiteLinkText = "Keep website link text to 80 characters or fewer.";
    }
    if (form.publicHeadline.trim() && form.publicHeadline.trim().length < 10) errors.publicHeadline = "Use at least 10 characters for your headline.";
    if (form.publicHeadline.trim().length > 180) errors.publicHeadline = "Keep your headline to 180 characters or fewer.";
    if (form.bestFitSummary.trim().length > 700) errors.bestFitSummary = "Keep your best-fit summary to 700 characters or fewer.";
    if (form.serviceBoundaries.trim().length > 700) errors.serviceBoundaries = "Keep service boundaries to 700 characters or fewer.";
    if (form.consultationExpectations.trim().length > 1000) errors.consultationExpectations = "Keep consultation expectations to 1,000 characters or fewer.";
    const publicTextFields: Array<[string, string]> = [
      ["professionalTitle", form.professionalTitle],
      ["publicHeadline", form.publicHeadline],
      ["bestFitSummary", form.bestFitSummary],
      ["bio", form.bio],
      ["coachingStyle", form.coachingStyle],
      ["serviceBoundaries", form.serviceBoundaries],
      ["consultationExpectations", form.consultationExpectations],
    ];
    const baseline = hasPublishedProfile && savedFormSnapshot
      ? JSON.parse(savedFormSnapshot) as { form: ProfessionalFormState; services: ServiceDraft[] } : null;
    for (const [field, value] of publicTextFields) {
      // The SQL classifier compares these to the published text. It can stage
      // a sensitive claim alongside routine changes without blocking the form.
      if (baseline && (field === "bio" || field === "coachingStyle" ||
        baseline.form[field as keyof ProfessionalFormState] === value)) continue;
      const contentError = validatePublicProfessionalContent(value);
      if (contentError && !errors[field]) errors[field] = contentError;
    }
    const invalidCredential = credentials.find(credential => !isValidOptionalUrl(credential.supportingReferenceUrl));
    if (invalidCredential) {
      errors.credentials = "Enter a complete http:// or https:// credential reference URL.";
      validationTargets.current.credentials = { id: `profile-reference-${invalidCredential.id}`, credentialId: invalidCredential.id };
    }

    if (form.yearsExperience && (!Number.isFinite(Number(form.yearsExperience)) || Number(form.yearsExperience) < 0)) {
      errors.yearsExperience = "Enter a valid number of years.";
    }
    if (offersInPerson && form.serviceRadius && (!Number.isFinite(Number(form.serviceRadius)) || Number(form.serviceRadius) < 1 || Number(form.serviceRadius) > 500)) {
      errors.location = `Enter a service radius between 1 and 500 ${distanceLabel}.`;
    }
    if (form.priceFrom && dollarsToCents(form.priceFrom) == null) errors.pricing = "Enter a valid starting price.";
    if (form.priceTo && dollarsToCents(form.priceTo) == null) errors.pricing = "Enter a valid maximum price.";
    if (form.priceFrom && form.priceTo && Number(form.priceTo) < Number(form.priceFrom)) errors.pricing = "Maximum price must be at least the starting price.";
    if (!/^[A-Z]{3}$/.test(form.currencyCode.trim().toUpperCase())) errors.pricing = "Enter a three-letter currency code such as USD or CAD.";
    for (const service of activeServices) {
      const reject = (field: keyof ServiceDraft, message: string) => {
        errors.services = message;
        validationTargets.current.services = { id: `profile-service-${service.id}-${field}`, serviceId: service.id };
      };
      if (service.priceFrom && dollarsToCents(service.priceFrom) == null) reject("priceFrom", "Enter valid service pricing.");
      if (service.priceTo && service.priceFrom && Number(service.priceTo) < Number(service.priceFrom)) reject("priceTo", "A service maximum price cannot be lower than its starting price.");
      if (service.durationMinutes && (!Number.isFinite(Number(service.durationMinutes)) || Number(service.durationMinutes) < 5)) reject("durationMinutes", "Service duration must be at least 5 minutes.");
      if (service.intendedFor.trim().length > 500) reject("intendedFor", "Keep each intended-client description to 500 characters or fewer.");
      if (service.deliveryCadence.trim().length > 240 || service.minimumCommitment.trim().length > 240) reject(service.deliveryCadence.trim().length > 240 ? "deliveryCadence" : "minimumCommitment", "Keep service cadence and commitment details to 240 characters or fewer.");
      if (service.additionalCostsNote.trim().length > 400) reject("additionalCostsNote", "Keep additional cost notes to 400 characters or fewer.");
      const textFields = ["name", "description", "intendedFor", "deliveryCadence", "minimumCommitment", "additionalCostsNote"] as const;
      const priorService = baseline?.services.find((item) => item.id === service.id);
      const textError = textFields.filter((field) => priorService?.[field] !== service[field]).map(field => ({ field, message: validatePublicProfessionalContent(service[field]) })).find(error => error.message);
      if (textError?.message) reject(textError.field, textError.message);
    }

    if (isSubmission) {
      if (!form.displayName.trim()) errors.name = "Add your name.";
      if (!form.professionalTitle.trim()) errors.professionalTitle = "Add your professional title.";
      if (!(photoPreviewUrl || (form.profilePhotoUrl && !removeCurrentPhoto))) errors.photo = "Add a profile photo.";
      if (!form.bio.trim()) errors.bio = "Add a bio that helps clients understand your work.";
      if (!form.publicHeadline.trim()) errors.publicHeadline = "Add a short profile headline.";
      if (!form.bestFitSummary.trim()) errors.bestFitSummary = "Describe who you work best with.";
      if (form.goalTags.length === 0) errors.goals = "Choose at least one client goal.";
      if (form.experienceLevelsServed.length === 0) errors.experienceLevels = "Choose at least one experience level you serve.";
      if (!form.primaryCategoryStableId) errors.primaryCategory = "Choose a primary category.";
      else if (!categoryAvailable(form.primaryCategoryStableId)) errors.primaryCategory = scopeCopy[locale].notice;
      if (!categorySelectionValid(categoryMemberships)) errors.specialties = categoryCopy[locale].review;
      if (form.serviceModes.length === 0) errors.serviceModes = "Choose at least one service mode.";
      const needsLocation = form.serviceModes.includes("in_person") || form.serviceModes.includes("hybrid");
      if (needsLocation && !form.city.trim()) {
        errors.location = "Add a city for in-person services.";
        validationTargets.current.location = { id: "profile-city" };
      }
      if (needsLocation && isRegionRequired(form.countryCode) && !form.state.trim()) {
        errors.location = `Add a ${regionLabel.toLowerCase()} for in-person services.`;
        validationTargets.current.location = { id: "profile-region" };
      }
      if (activeServices.length === 0) {
        const hidden = services.find(service => service.name.trim());
        errors.services = hidden ? "Set at least one service to visible." : "Add at least one service.";
        const service = hidden ?? services.find(service => service.isActive) ?? services[0];
        if (service) validationTargets.current.services = {
          id: `profile-service-${service.id}-${hidden ? "visibility" : "name"}`, serviceId: service.id,
        };
      }
      const hasPricingContext = Boolean(form.contactForPricing || form.priceFrom.trim())
        || activeServices.some((service) => Boolean(service.contactForPricing || service.priceFrom.trim()));
      if (activeServices.length > 0 && !hasPricingContext && !errors.services) {
        errors.services = "Add a starting price or choose Contact for pricing.";
        validationTargets.current.services = { id: `profile-service-${activeServices[0].id}-priceFrom`, serviceId: activeServices[0].id };
      }
      if (form.availabilityWindows.length === 0) errors.availability = "Choose at least one typical availability window.";
      if (!form.acceptanceStatus) errors.acceptance = "Choose your new-client status.";
      if (!form.consultationExpectations.trim()) errors.consultationExpectations = "Explain what a client can expect after requesting a consultation.";
      if (!hasAcceptedProfessionalTerms) errors.terms = "Confirm the professional marketplace terms before submitting.";
    }
    return errors;
  }

  function showValidationErrors(errors: FieldErrors) {
    setFieldErrors(errors);
    setFocusTarget({ id: "profile-validation" });
  }

  async function uploadProfilePhoto(): Promise<UploadedProfilePhoto | null> {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !user || !selectedPhotoFile) return null;
    const extension = selectedPhotoFile.name.split(".").pop()?.toLowerCase() ?? "png";
    const filePath = `${user.id}/profile_${crypto.randomUUID()}.${extension}`;
    const uploadResult = await supabase.storage.from("profile-photos").upload(filePath, selectedPhotoFile, { cacheControl: "3600" });
    if (uploadResult.error) throw uploadResult.error;
    const { data } = supabase.storage.from("profile-photos").getPublicUrl(filePath);
    return { publicUrl: data.publicUrl, storagePath: filePath };
  }

  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);

  async function retryPropagation() {
    const result = await saveProfessionalSection({ action: "retry" });
    setPropagationDelayed(result.propagation !== "current");
    setFeedback(result.propagation === "current" ? publicationCopy.propagated : publicationCopy.delayed);
  }

  const locationRemainsInRegion = Boolean(websiteDetails?.country)
    && form.countryCode === normalizeCountryCode(websiteDetails?.country)
    && form.state.trim().toLowerCase() === normalizeRegionValue(form.countryCode, websiteDetails?.region).trim().toLowerCase();

  const editPlan = useMemo(() => planWebsiteEdits(savedFormSnapshot, snapshot, locationRemainsInRegion),
    [savedFormSnapshot, snapshot, locationRemainsInRegion]);

  async function savePublicDetails() {
    const supabase = getSupabaseBrowserClient();
    if (!user || !supabase || !websiteDetails || !profileVersion || saveInFlight.current || saveConflict) return;
    const previous = JSON.parse(savedFormSnapshot) as {
      form: ProfessionalFormState; photo: unknown; removeCurrentPhoto: boolean;
    };
    const linksChanged = websiteLinkFields.some(([, key]) => form[key] !== previous.form[key]);
    const locationChanged = form.city !== previous.form.city || form.serviceArea !== previous.form.serviceArea;
    const localChange = locationChanged && locationRemainsInRegion;
    const changes: Record<string, unknown> = {};
    const errors: FieldErrors = {};
    if (linksChanged) {
      for (const [field, key] of websiteLinkFields) {
        if (key === "websiteLinkText") {
          if (form[key].trim().length > 80) errors[field] = "Keep website link text to 80 characters or fewer.";
        } else if (!isValidOptionalUrl(form[key]) || form[key].trim().length > 2048) {
          errors[field] = "Enter a complete http:// or https:// URL.";
        }
      }
      changes.links = websiteLinks(form);
    }
    if (localChange) {
      if ((previous.form.city.trim() && !form.city.trim()) || [form.city, form.serviceArea].some((text) => text.trim().length > 120 || /[@:/<>]/.test(text))) {
        errors.location = publicationCopy.detailsLocationInvalid;
      }
      changes.location = { country: websiteDetails.country, region: websiteDetails.region, city: form.city.trim(), service_area: form.serviceArea.trim() };
    }
    if (Object.keys(errors).length) {
      showValidationErrors(errors);
      setFeedbackType("error");
      setFeedback(null);
      return;
    }
    const locationNeedsReview = !locationRemainsInRegion && (locationChanged || form.countryCode !== previous.form.countryCode || form.state !== previous.form.state);
    if (!selectedPhotoFile && !Object.keys(changes).length) {
      setFeedback(locationNeedsReview ? publicationCopy.locationReview : publicationCopy.detailsNoChange);
      setFeedbackType(locationNeedsReview ? "error" : "success");
      return;
    }

    saveInFlight.current = true;
    setIsSaving(true);
    setFeedback(null);
    setFieldErrors({});
    let uploaded: UploadedProfilePhoto | null = null;
    let outcomeUnknown = false;
    let committed = false;
    try {
      uploaded = await uploadProfilePhoto();
      if (uploaded) changes.photo_path = uploaded.storagePath;
      outcomeUnknown = true;
      const result = await saveProfessionalSection({ action: "profile_details", version: profileVersion, details: changes });
      if (result.error) {
        const code = result.error.code;
        outcomeUnknown = code === "network";
        if (code === "network" || code === "conflict") setSaveConflict(true);
        if (code === "introduction_review") showValidationErrors({ introduction: publicationCopy.introductionReview });
        setFeedback(code === "conflict" ? publicationCopy.conflict : code === "network" ? publicationCopy.uncertain
          : code === "unauthorized" ? publicationCopy.sessionExpired : code === "introduction_review" ? publicationCopy.introductionReview
          : code === "location_review" ? publicationCopy.locationReview : publicationCopy.detailsFailed);
        setFeedbackType("error");
        return;
      }
      committed = true;
      const saved = result.data as { updated_at: string; photo_url: string | null; replaced_photo_path: string | null };
      setProfileVersion(saved.updated_at);
      const savedFields: Partial<ProfessionalFormState> = {};
      if (linksChanged) for (const [, key] of websiteLinkFields) savedFields[key] = form[key].trim();
      if (localChange) Object.assign(savedFields, { city: form.city.trim(), serviceArea: form.serviceArea.trim() });
      if (uploaded && saved.photo_url) {
        savedFields.profilePhotoUrl = saved.photo_url;
        previous.photo = null;
        previous.removeCurrentPhoto = false;
        setSelectedPhotoFile(null);
        setRemoveCurrentPhoto(false);
        if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
        setPhotoPreviewUrl("");
      }
      previous.form = { ...previous.form, ...savedFields };
      setSavedFormSnapshot(JSON.stringify(previous));
      setForm((current) => {
        const next = { ...current };
        for (const key of Object.keys(savedFields) as Array<keyof typeof savedFields>) {
          if (current[key] === form[key]) Object.assign(next, { [key]: savedFields[key] });
        }
        return next;
      });
      setIsDirty(snapshot !== JSON.stringify(previous));
      setPropagationDelayed(result.propagation === "delayed");
      setFeedback(result.propagation === "delayed" ? publicationCopy.delayed
        : locationNeedsReview ? publicationCopy.detailsSavedLocationReview : publicationCopy.detailsSaved);
      setFeedbackType("success");
      if (saved.replaced_photo_path?.startsWith(`${user.id}/`)) {
        void supabase.storage.from("profile-photos").remove([saved.replaced_photo_path]);
      }
    } catch {
      setFeedback(outcomeUnknown && !committed ? publicationCopy.uncertain : publicationCopy.detailsFailed);
      setFeedbackType("error");
      if (outcomeUnknown && !committed) setSaveConflict(true);
    } finally {
      saveInFlight.current = false;
      setIsSaving(false);
      if (uploaded && !committed && !outcomeUnknown) void supabase.storage.from("profile-photos").remove([uploaded.storagePath]);
    }
  }

  function websiteEdits() {
    const pricing = (source: Pick<ServiceDraft, "priceFrom" | "priceTo" | "pricingBasis" | "contactForPricing">) => ({
      min_cents: source.contactForPricing ? null : dollarsToCents(source.priceFrom),
      max_cents: source.contactForPricing ? null : dollarsToCents(source.priceTo),
      basis: source.contactForPricing ? null : source.pricingBasis || null,
      contact: source.contactForPricing,
    });
    const price = pricing(form);
    const currency = normalizeCurrencyCode(form.currencyCode, getDefaultCurrencyCode(form.countryCode));
    const servicePrices = services.filter((service) => publishedServiceIds.current.has(service.id)
      && editPlan.changedServiceIds.includes(service.id)).map((service) => {
      const currentPrice = pricing(service);
      return { id: service.id, price_min_cents: currentPrice.min_cents, price_max_cents: currentPrice.max_cents,
        pricing_basis: currentPrice.basis, contact_for_pricing: currentPrice.contact, currency_code: currency };
    });
    return {
      content: editPlan.content,
      ...(editPlan.hasPricingOrAvailability ? { routine: { ...price, currency, status: form.acceptanceStatus,
        availability: form.availabilityWindows, services: servicePrices } } : {}),
      ...(hasAcceptedProfessionalTerms ? { attestationVersion: PROFESSIONAL_ATTESTATION_VERSION } : {}),
    };
  }

  function editFailure(code: string) {
    if (code === "website_review_attestation_required") {
      showValidationErrors({ terms: publicationCopy.reviewTerms });
      return publicationCopy.reviewTerms;
    }
    if (code === "website_content_blocked") return publicationCopy.blocked;
    if (code === "invalid_website_content") return publicationCopy.invalidContent;
    if (code === "website_review_already_pending") return publicationCopy.pendingMaterial;
    if (code === "conflict") return publicationCopy.conflict;
    if (code === "network") return publicationCopy.uncertain;
    if (code === "unauthorized") return publicationCopy.sessionExpired;
    return publicationCopy.failed;
  }

  function finishWebsiteSave(saved: WebsiteEditResult, delayed: boolean) {
    setProfileVersion(saved.updated_at);
    setPropagationDelayed(delayed);
    if (saved.review_requested) {
      setWebsiteReviewStatus("pending");
      setHasAcceptedProfessionalTerms(false);
    }
    const message = saved.review_requested
      ? saved.published ? publicationCopy.mixedSaved : publicationCopy.reviewQueued
      : saved.published ? publicationCopy.routineSaved : publicationCopy.noChanges;
    setFeedback(delayed ? [saved.review_requested && publicationCopy.reviewQueued, publicationCopy.delayed].filter(Boolean).join(" ") : message);
    setFeedbackType("success");
  }

  async function saveRoutineChanges() {
    if (!user || !profileVersion || saveInFlight.current || saveConflict || approvalStatus === "suspended") return;
    const previous = JSON.parse(savedFormSnapshot) as { form: ProfessionalFormState; services: ServiceDraft[] };
    const invalidPrice = (fields: typeof previous.form | ServiceDraft) => !fields.contactForPricing &&
      ((fields.priceFrom && dollarsToCents(fields.priceFrom) == null) || (fields.priceTo && dollarsToCents(fields.priceTo) == null));
    if (editPlan.hasPricingOrAvailability && (invalidPrice(form) || services.some((row) =>
      editPlan.changedServiceIds.includes(row.id) && invalidPrice(row)))) {
      setFeedback(publicationCopy.routineFailed);
      setFeedbackType("error");
      return;
    }
    saveInFlight.current = true;
    setIsSaving(true);
    setFeedback(null);
    setFieldErrors({});
    try {
      const result = await saveProfessionalSection({ action: "website_edits", version: profileVersion, edits: websiteEdits() });
      if (result.error) {
        if (["conflict", "network"].includes(result.error.code)) setSaveConflict(true);
        setFeedback(editFailure(result.error.code));
        setFeedbackType("error");
        return;
      }
      const copyPricing = (fields: Pick<ServiceDraft, "priceFrom" | "priceTo" | "pricingBasis" | "currencyCode" | "contactForPricing">) => ({
        priceFrom: fields.priceFrom, priceTo: fields.priceTo, pricingBasis: fields.pricingBasis,
        currencyCode: fields.currencyCode, contactForPricing: fields.contactForPricing,
      });
      previous.form = { ...previous.form, ...copyPricing(form), acceptanceStatus: form.acceptanceStatus,
        availabilityWindows: form.availabilityWindows, availabilityDetails: form.availabilityDetails,
        bio: form.bio, coachingStyle: form.coachingStyle, languages: form.languages, introduction: form.introduction };
      previous.services = previous.services.map((savedService) => {
        const editedService = services.find((entry) => entry.id === savedService.id && publishedServiceIds.current.has(entry.id));
        return editedService ? { ...savedService, ...copyPricing(editedService) } : savedService;
      });
      setSavedFormSnapshot(JSON.stringify(previous));
      finishWebsiteSave(result.data as WebsiteEditResult, result.propagation === "delayed");
    } finally {
      saveInFlight.current = false;
      setIsSaving(false);
    }
  }

  async function handleSave(nextStatus: "draft" | "pending_review") {
    if (!user || saveInFlight.current || saveConflict) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setFeedback("Marketplace auth is not configured yet.");
      setFeedbackType("error");
      return;
    }
    if (approvalStatus === "suspended") {
      setFeedback("This profile is suspended and cannot be edited until Elevare completes a review.");
      setFeedbackType("error");
      return;
    }

    if (
      nextStatus === "pending_review"
      && !hasCompatibleVerifiedCredential(form.professionalTitle, credentials)
    ) {
      showValidationErrors({ professionalTitle: REGULATED_TITLE_REVIEW_MESSAGE });
      setExpandedSections((current) => ({ ...current, about: true, credentials: true }));
      setFeedback(REGULATED_TITLE_REVIEW_MESSAGE);
      setFeedbackType("error");
      return;
    }

    const errors = validateForm(nextStatus === "pending_review");
    if (Object.keys(errors).length > 0) {
      showValidationErrors(errors);
      setFeedback("Review the highlighted fields, then try again.");
      setFeedbackType("error");
      return;
    }

    saveInFlight.current = true;
    setIsSaving(true);
    setFeedback(null);
    setFieldErrors({});
    let uploadedPhoto: UploadedProfilePhoto | null = null;
    let previousPhotoStoragePath: string | null = null;
    const newlyUploadedCredentialPaths: string[] = [];
    let credentialRecordsSaved = false;
    let committed = false;
    let mutationMayHaveCommitted = false;
    try {
      const appUser = await getMarketplaceAppUserByAuthId(supabase, user.id);
      if (!appUser) throw new Error("We could not find your marketplace account.");
      previousPhotoStoragePath = appUser.profile_photo_storage_path;
      const photoUpload = websiteDetails ? null : await uploadProfilePhoto();
      uploadedPhoto = photoUpload;
      const profilePhotoUrl = photoUpload?.publicUrl ?? (removeCurrentPhoto ? null : form.profilePhotoUrl || null);
      const profilePhotoStoragePath = photoUpload?.storagePath ?? (removeCurrentPhoto ? null : appUser.profile_photo_storage_path);

      const photoPayload = !websiteDetails && (photoUpload || removeCurrentPhoto) ? {
        profile_photo_url: profilePhotoUrl, profile_photo_storage_path: profilePhotoStoragePath,
      } : null;


      const countryCode = normalizeCountryCode(form.countryCode);
      const currencyCode = normalizeCurrencyCode(form.currencyCode, getDefaultCurrencyCode(countryCode));
      const savedSnapshot = JSON.parse(savedFormSnapshot) as { form: ProfessionalFormState; photo: unknown; removeCurrentPhoto: boolean };
      const publishLocationSeparately = Boolean(websiteDetails && locationRemainsInRegion);
      const reviewedCity = (publishLocationSeparately ? approvedLocation.current?.city : form.city)?.trim() || null;
      const reviewedArea = (publishLocationSeparately ? approvedLocation.current?.area : form.serviceArea)?.trim() || null;
      const profilePayload = {
        public_display_name: form.displayName.trim() || null,
        professional_title: form.professionalTitle.trim() || null,
        public_headline: form.publicHeadline.trim() || null,
        best_fit_summary: form.bestFitSummary.trim() || null,
        bio: form.bio.trim() || null,
        years_experience: form.yearsExperience ? Number(form.yearsExperience) : null,
        marketplace_goal_tags: form.goalTags,
        experience_levels_served: form.experienceLevelsServed,
        coaching_approach: form.coachingStyle.trim() || null,
        service_boundaries: form.serviceBoundaries.trim() || null,
        consultation_expectations: form.consultationExpectations.trim() || null,
        ...(!publishLocationSeparately ? {
          location_city: reviewedCity,
          location_state: form.state || null,
          country_code: countryCode,
          postal_code: form.postalCode.trim() || null,
        } : {}),

        modality: deriveTrainerModality(form.serviceModes, form.serviceModes.includes("online") || form.serviceModes.includes("hybrid")),
        accepting_clients: form.acceptanceStatus !== "not_accepting",
        client_acceptance_status: form.acceptanceStatus,
        typical_availability: form.availabilityWindows,
        availability_details: form.availabilityDetails.trim() || null,
        marketplace_price_min_cents: form.contactForPricing ? null : dollarsToCents(form.priceFrom),
        marketplace_price_max_cents: form.contactForPricing ? null : dollarsToCents(form.priceTo),
        marketplace_pricing_basis: form.contactForPricing ? null : form.pricingBasis || null,
        marketplace_currency_code: currencyCode,
        contact_for_pricing: form.contactForPricing,
        ...(!websiteDetails ? websiteLinks(form) : {}),
        languages: form.languages,
      };
      const categoryPayload = categoryMemberships.map((membership) => ({
        service_category_id: membership.service_category_id,
        is_primary: membership.is_primary,
        ...(!publicProfileId || hasPublishedProfile ? { primary_specialty: membership.primary_specialty,
          secondary_specialties: membership.secondary_specialties } : {}),
      }));
      let locationPayload: Record<string, unknown> | null = null;
      const hasLocation = offersInPerson || Boolean(reviewedCity || form.state || reviewedArea || form.postalCode.trim());
      if (hasLocation && (!publishLocationSeparately || form.serviceRadius !== savedSnapshot.form.serviceRadius)) {
        const serviceRadiusMeters = offersInPerson && form.serviceRadius
          ? distanceToMeters(Number(form.serviceRadius), getDistanceUnit(countryCode))
          : null;
        locationPayload = {
          ...(primaryLocationId ? { id: primaryLocationId } : {}),
          location_name: reviewedArea,
          location_city: reviewedCity,
          location_state: form.state || null,
          country_code: countryCode,
          postal_code: form.postalCode.trim() || null,
          service_radius_meters: serviceRadiusMeters,
          service_radius_miles: serviceRadiusMeters == null ? null : Math.round(metersToMiles(serviceRadiusMeters)),
          is_primary: true,
        };
      }

      const activeServices = services.filter((service) => service.name.trim());
      const servicePayload = activeServices.map((service, index) => ({
          id: service.id,
          name: service.name.trim(),
          description: service.description.trim() || null,
          service_mode: service.serviceMode || null,
          duration_minutes: service.durationMinutes ? Number(service.durationMinutes) : null,
          price_min_cents: service.contactForPricing ? null : dollarsToCents(service.priceFrom),
          price_max_cents: service.contactForPricing ? null : dollarsToCents(service.priceTo),
          pricing_basis: service.contactForPricing ? null : service.pricingBasis || null,
          currency_code: currencyCode,
          contact_for_pricing: service.contactForPricing,
          is_active: service.isActive,
          sort_order: index,
          intended_for: service.intendedFor.trim() || null,
          included_items: buildDistinctValues(service.includedItems.split(/\r?\n/)),
          delivery_cadence: service.deliveryCadence.trim() || null,
          minimum_commitment: service.minimumCommitment.trim() || null,
          consultation_type: service.consultationType,
          additional_costs_note: service.additionalCostsNote.trim() || null,
        }));
      const activeCredentials = credentials.filter((credential) => credential.organizationName.trim() && credential.credentialName.trim());
      const savedCredentialDocumentPaths = new Map<string, string>();
      const replacedCredentialDocumentPaths: string[] = [];
      const credentialRows: Array<Record<string, unknown>> = [];
      if (activeCredentials.length > 0) {
        for (const credential of activeCredentials) {
          let documentReference = credential.supportingDocumentUrl.trim();
          const selectedFile = selectedCredentialFiles[credential.id];
          if (selectedFile) {
            try {
              const uploadedPath = await uploadCredentialDocument(credential, selectedFile);
              newlyUploadedCredentialPaths.push(uploadedPath);
              savedCredentialDocumentPaths.set(credential.id, uploadedPath);
              if (isPrivateCredentialPath(documentReference, user.id) && documentReference !== uploadedPath) {
                replacedCredentialDocumentPaths.push(documentReference);
              }
              documentReference = uploadedPath;
            } catch (error) {
              setCredentialUploadFeedback((current) => ({
                ...current,
                [credential.id]: {
                  kind: "error",
                  message: "The private document upload failed.",
                },
              }));
              throw error;
            }
          }

          credentialRows.push({
            id: credential.id,
            cert_name: credential.credentialName.trim(),
            issuing_body: credential.organizationName.trim(),
            cert_org: credential.organizationName.trim(),
            credential_type: credential.credentialType.trim() || null,
            credential_number: credential.credentialNumber.trim() || null,
            cert_id: credential.credentialNumber.trim() || null,
            issue_date: credential.issueDate || null,
            expiration_date: credential.expirationDate || null,
            expiry_date: credential.expirationDate || null,
            document_url: documentReference || null,
            supporting_reference_url: credential.supportingReferenceUrl.trim() || null,
            credential_country_code: normalizeCountryCode(credential.countryCode, countryCode),
            credential_jurisdiction: credential.jurisdiction.trim() || null,
            public_display: credential.publicDisplay,
            is_active: true,
          });
        }

      }
      if (nextStatus === "pending_review" && !hasPublishedProfile) {
        const localeUpdate = await supabase.auth.updateUser({ data: { professional_signup_locale: locale } });
        if (localeUpdate.error) throw localeUpdate.error;
      }
      mutationMayHaveCommitted = true;
      const proposal = { profile: profilePayload, photo: photoPayload, categories: categoryPayload,
        location: locationPayload, services: servicePayload, credentials: credentialRows,
        submit: nextStatus === "pending_review", attestationVersion: PROFESSIONAL_ATTESTATION_VERSION, country: countryCode };
      const result = await saveProfessionalSection(hasPublishedProfile
        ? { action: "website_edits", version: profileVersion, edits: { ...websiteEdits(), proposal } }
        : { action: "profile", version: profileVersion, profile: proposal });
      if (result.error) {
        mutationMayHaveCommitted = result.error.code === "network";
        if (result.error.code === "conflict" || result.error.code === "network") setSaveConflict(true);
        throw new Error(result.error.code);
      }
      committed = true;
      resetSavedFormSnapshot.current = true;
      credentialRecordsSaved = true;
      if (hasPublishedProfile) {
        const reviewedSnapshot = JSON.parse(snapshot);
        if (websiteDetails) {
          for (const [, key] of websiteLinkFields) {
            reviewedSnapshot.form[key] = savedSnapshot.form[key];
          }
          if (publishLocationSeparately) {
            reviewedSnapshot.form.city = savedSnapshot.form.city;
            reviewedSnapshot.form.serviceArea = savedSnapshot.form.serviceArea;
          }
          reviewedSnapshot.form.profilePhotoUrl = savedSnapshot.form.profilePhotoUrl;
          reviewedSnapshot.photo = savedSnapshot.photo;
          reviewedSnapshot.removeCurrentPhoto = savedSnapshot.removeCurrentPhoto;
        }
        setSavedFormSnapshot(JSON.stringify(reviewedSnapshot));
        resetSavedFormSnapshot.current = false;
        finishWebsiteSave(result.data as WebsiteEditResult, result.propagation === "delayed");
        setIsDirty(snapshot !== JSON.stringify(reviewedSnapshot));
        return;
      }
      const saved = result.data as { profile: TrainerProfileRow; status: TrainerProfileStatusRow; locationId: string | null; credentials: CertificationRow[] };
      const profileId = saved.profile.id;
      const savedSlug = saved.profile.public_slug ?? profileSlug;
      setProfileVersion(saved.profile.updated_at);
      setPublicProfileId(profileId);
      setProfileSlug(savedSlug);
      setPrimaryLocationId(saved.locationId);
      setForm((current) => ({ ...current, profilePhotoUrl: profilePhotoUrl ?? "",
        bio: saved.profile.bio ?? "", publicHeadline: saved.profile.public_headline ?? "",
        bestFitSummary: saved.profile.best_fit_summary ?? "",
        acceptanceStatus: saved.profile.client_acceptance_status ?? "accepting",
        displayName: saved.profile.public_display_name ?? "", professionalTitle: saved.profile.professional_title ?? "",
        yearsExperience: saved.profile.years_experience == null ? "" : String(saved.profile.years_experience),
        selectedSpecialties: form.selectedSpecialties,
        goalTags: parseStringArray(saved.profile.marketplace_goal_tags),
        experienceLevelsServed: parseStringArray(saved.profile.experience_levels_served),
        coachingStyle: saved.profile.coaching_approach ?? saved.profile.coaching_style ?? "",
        serviceBoundaries: saved.profile.service_boundaries ?? "",
        consultationExpectations: saved.profile.consultation_expectations ?? "",
        countryCode: saved.profile.country_code ?? countryCode,
        city: saved.profile.location_city ?? "", state: saved.profile.location_state ?? "",
        postalCode: saved.profile.postal_code ?? "",
        availabilityWindows: parseStringArray(saved.profile.typical_availability),
        availabilityDetails: saved.profile.availability_details ?? "",
        priceFrom: saved.profile.marketplace_price_min_cents == null ? "" : String(saved.profile.marketplace_price_min_cents / 100),
        priceTo: saved.profile.marketplace_price_max_cents == null ? "" : String(saved.profile.marketplace_price_max_cents / 100),
        pricingBasis: saved.profile.marketplace_pricing_basis ?? "",
        contactForPricing: Boolean(saved.profile.contact_for_pricing),
        currencyCode: saved.profile.marketplace_currency_code ?? currencyCode,
        websiteUrl: saved.profile.website_url ?? "",
        websiteLinkText: getJsonString(saved.profile.social_links, "website_label"),
        instagramUrl: getJsonString(saved.profile.social_links, "instagram"),
        facebookUrl: getJsonString(saved.profile.social_links, "facebook"),
        tiktokUrl: getJsonString(saved.profile.social_links, "tiktok"),
        youtubeUrl: getJsonString(saved.profile.social_links, "youtube"),
        linkedinUrl: getJsonString(saved.profile.social_links, "linkedin"),
        languages: parseStringArray(saved.profile.languages),
      }));
      setCredentials((current) => current.map((credential) => {
        const confirmed = saved.credentials.find((row) => row.id === credential.id);
        return confirmed ? { ...credential, verificationStatus: confirmed.verification_status ?? "pending",
          supportingDocumentUrl: savedCredentialDocumentPaths.get(credential.id) ?? credential.supportingDocumentUrl } : credential;
      }));
      setSelectedCredentialFiles({});
      setSaveConflict(false);
      setIsDirty(false);
      setPropagationDelayed(result.propagation === "delayed");
      const statusResult = { data: saved.status };
      if (statusResult.data) {
        const status = statusResult.data as TrainerProfileStatusRow;
        setApprovalStatus(status.marketplace_status);
        setStatusMessageOverride(status.status_message);
        setIsPubliclyListed(Boolean(status.is_publicly_listed));
        setReviewFeedbackPublic(status.review_feedback_public);
        setProfileSlug(status.public_slug ?? savedSlug);
      } else if (nextStatus === "pending_review") {
        setApprovalStatus("pending_review");
      }

      setSelectedPhotoFile(null);
      setRemoveCurrentPhoto(false);
      setHasAcceptedProfessionalTerms(false);
      setEditingServiceId(null);
      setEditingCredentialId(null);
      setFeedback(nextStatus === "pending_review"
        ? "Profile submitted. Your profile is under review and will not appear in Elevare search until it is approved."
        : publicationCopy.pending);
      if (result.propagation === "delayed") setFeedback(publicationCopy.delayed);
      setFeedbackType("success");
      trackEvent(nextStatus === "pending_review" ? "professional_profile_submitted" : "professional_profile_draft_saved", {
        has_services: activeServices.length > 0,
        accepting_status: form.acceptanceStatus,
        ...professionalAnalytics,
      });
      if (!publicProfileId) trackEvent("professional_profile_created", { source_page: "professional_profile_editor", ...professionalAnalytics });

      if (
        previousPhotoStoragePath
        && previousPhotoStoragePath.startsWith(`${user.id}/`)
        && previousPhotoStoragePath !== uploadedPhoto?.storagePath
        && (uploadedPhoto || removeCurrentPhoto)
      ) {
        const cleanupResult = await supabase.storage.from("profile-photos").remove([previousPhotoStoragePath]);
        if (cleanupResult.error) {
          console.warn("The profile was saved, but the replaced photo could not be removed.");
        }
      }
    } catch (error) {
      if (!committed && !mutationMayHaveCommitted && uploadedPhoto?.storagePath) {
        await supabase.storage.from("profile-photos").remove([uploadedPhoto.storagePath]);
      }
      if (!committed && !mutationMayHaveCommitted && !credentialRecordsSaved && newlyUploadedCredentialPaths.length > 0) {
        const cleanupResult = await supabase.storage.from(CREDENTIAL_DOCUMENT_BUCKET).remove(newlyUploadedCredentialPaths);
        if (cleanupResult.error) console.warn("An incomplete credential upload could not be cleaned up.");
      }
      console.warn("Professional profile save failed.", { category: "save_or_conflict" });
      setFeedback(committed ? publicationCopy.delayed : editFailure(error instanceof Error ? error.message : "save_failed"));
      setFeedbackType("error");
    } finally {
      saveInFlight.current = false;
      setIsSaving(false);
    }
  }

  if (!isConfigured) return <article className="callout"><span className="meta-pill">{t("Configuration needed")}</span><h2>{t("Marketplace access is not configured yet.")}</h2><p>{t("Profile access is temporarily unavailable. Please try again later.")}</p></article>;
  if (isLoading || (userId && profileLoad?.key !== profileLoadKey)) return <article className="callout"><span className="meta-pill">{t("Loading")}</span><h2>{t("Loading your profile.")}</h2><p>{t("One moment while we check your marketplace account.")}</p></article>;
  if (!user) return <article className="callout"><span className="meta-pill">{t("Professional profile")}</span><h2>{t("Sign in to create your professional profile.")}</h2><div className="button-row"><Link className="button button-primary" href={`/sign-in/?intent=professional&redirect=${encodeURIComponent(localizePathname("/account/professional-profile/", locale))}`}>{t("Sign in")}</Link></div></article>;
  if (profileLoad?.failed) return <article className="callout"><h2>{t("We could not load your profile.")}</h2><button type="button" className="button button-secondary" onClick={() => setReloadVersion(value => value + 1)}>{publicationCopy.reload}</button></article>;

  const approvalLabel = localizeApprovalStatus(approvalStatus, locale);
  const statusMessage = statusMessageOverride ?? getProfessionalStatusMessage(approvalStatus, reviewFeedbackPublic);
  const previewPhoto = removeCurrentPhoto ? "" : photoPreviewUrl || form.profilePhotoUrl;
  const activePreviewServices = services.filter((service) => service.isActive && service.name.trim());
  const selectedPrimaryCategoryRecord = selectedTaxonomyCategories.find(category => category.stableId === form.primaryCategoryStableId);
  const selectedCategory = categoryCatalog.find(category => category.slug === form.primaryCategoryStableId);
  const selectedPrimaryCategory = (selectedPrimaryCategoryRecord && getMarketplaceCategoryCopy(selectedPrimaryCategoryRecord.publicSlug, locale)?.label)
    ?? selectedCategory?.name ?? selectedPrimaryCategoryRecord?.label ?? t("No primary category selected");
  const specialtyLabel = (id: string) => {
    const labels = categoryCatalog.flatMap(category => category.options).find(option => option.id === id)?.labels;
    return labels?.[locale.split('-')[0]] ?? labels?.en ?? localizeMarketplaceSpecialty(id, locale);
  };
  const selectedModeLabels = SERVICE_MODE_OPTIONS
    .filter((option) => form.serviceModes.includes(option.value))
    .map((option) => localizeServiceMode(option.value, locale));
  const selectedAcceptanceLabel = ACCEPTANCE_OPTIONS.find((option) => option.value === form.acceptanceStatus)?.label;
  const completeSectionIds = new Set(
    completeness.items.filter((item) => item.complete).map((item) => item.section),
  );
  const incompleteSectionIds = new Set(
    completeness.items.filter((item) => !item.complete).map((item) => item.section),
  );
  const sectionIsComplete = (section: ProfessionalSectionId) => (
    completeSectionIds.has(section) && !incompleteSectionIds.has(section)
  );
  const listedLinkCount = [form.websiteUrl, form.instagramUrl, form.facebookUrl, form.tiktokUrl, form.youtubeUrl, form.linkedinUrl]
    .filter((value) => value.trim()).length;

  return (
    <section className="section professional-profile-builder" onChangeCapture={() => setIsDirty(true)}>
      <fieldset disabled={isSaving} style={{ display: "contents" }} aria-label={t("Professional profile")}>
      <article className="panel professional-builder-intro">
        <div className="section-head tool-form-head">
          <div className="eyebrow">{t("Professional profile")}</div>
          <h2 className="section-title">{t("Let's build your professional profile.")}</h2>
          <p className="section-copy">{scopeCopy[locale].notice}</p>
          <p className="section-copy">{scopeCopy[locale].boundaries}</p>
        </div>
        <div className="marketplace-status-row">
          <span className="status-chip">{t("Status")}: {approvalLabel}</span>
          {isPubliclyListed && profileSlug ? <Link className="hero-text-link" href={localizePathname(buildProfessionalPath(profileSlug), locale)}>{t("View live profile")}</Link> : null}
        </div>
        <div className="form-note">{t(statusMessage)}</div>
        {publicProfileId ? (
          <div className="professional-profile-view-stat" aria-label={t("Recorded profile page views")}>
            <div>
              <span className="stat-label">{t("Recorded profile page views")}</span>
              <strong className={!profileViewCount ? "profile-view-empty" : undefined}>{profileViewCount === undefined ? t("Loading views...") : profileViewCount === null ? t("Views unavailable") : profileViewCount === 0 ? t("No recorded views yet") : new Intl.NumberFormat(locale).format(profileViewCount)}</strong>
            </div>
            <p>{t(isPubliclyListed
              ? "Page visits, not unique people. Repeat visits may count. Some visits aren't included because of visitors' privacy choices."
              : "Views will begin counting once your profile is live.")}</p>
          </div>
        ) : null}
      </article>

      <article className="panel profile-form-section" aria-labelledby="about-you-heading">
        <ProfessionalSectionHeader
          id="about-you-heading"
          eyebrow={t("About you")}
          title={t("Introduce yourself clearly.")}
          summary={`${form.displayName || t("Add your name")} · ${form.professionalTitle || t("Add your professional title")}`}
          complete={sectionIsComplete("about")}
          expanded={expandedSections.about}
          onToggle={() => toggleSection("about")}
          translate={t}
        />
        {expandedSections.about ? (
          <div className="tool-form-grid marketplace-editor-grid professional-section-body">
            <label id="profile-field-name" className="field"><span className="field-label">{t("Name")} <span aria-hidden="true">*</span></span><input value={form.displayName} onChange={(event) => setForm((current) => ({ ...current, displayName: event.target.value }))} placeholder="Jane Smith" /><FieldError name="name" errors={fieldErrors} translate={t} /></label>
            <label id="profile-field-professionalTitle" className="field"><span className="field-label">{t("Professional title")} <span aria-hidden="true">*</span></span><span className="field-help">{t("Personal Trainer, Competition Prep Coach, Registered Dietitian, Life Coach...")}</span><input value={form.professionalTitle} onChange={(event) => setForm((current) => ({ ...current, professionalTitle: event.target.value }))} placeholder={t("Competition Prep Coach")} /><FieldError name="professionalTitle" errors={fieldErrors} translate={t} /></label>
            <label id="profile-field-yearsExperience" className="field"><span className="field-label">{t("Years of experience")}</span><input type="number" min="0" value={form.yearsExperience} onChange={(event) => setForm((current) => ({ ...current, yearsExperience: event.target.value }))} placeholder="8" /><FieldError name="yearsExperience" errors={fieldErrors} translate={t} /></label>
            <div id="profile-field-photo" className="field field-full"><span className="field-label">{t("Profile photo")} <span aria-hidden="true">*</span></span><div className="profile-photo-uploader">{previewPhoto ? <img src={previewPhoto} alt={t("Profile preview")} /> : <div className="profile-photo-placeholder">{t("Add a clear photo")}</div>}<div className="profile-photo-actions"><input ref={photoInputRef} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" disabled={isSaving} onChange={(event) => choosePhoto(event.target.files?.[0] ?? null)} /><button type="button" className="button button-secondary" disabled={isSaving} onClick={() => photoInputRef.current?.click()}>{previewPhoto ? t("Change photo") : t("Upload photo")}</button>{previewPhoto && (!websiteDetails || selectedPhotoFile) ? <button type="button" disabled={isSaving} className="hero-text-link" onClick={() => { if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl); setPhotoPreviewUrl(""); setSelectedPhotoFile(null); setRemoveCurrentPhoto(!websiteDetails); if (photoInputRef.current) photoInputRef.current.value = ""; }}>{t(websiteDetails ? "Cancel" : "Remove")}</button> : null}<span className="field-help">{t("JPG, PNG or WebP. A clear square photo works best.")}</span></div></div><FieldError name="photo" errors={fieldErrors} translate={t} /></div>
            {websiteDetails ? (
              <label id="profile-field-introduction" className="field field-full">
                <span className="field-label">{publicationCopy.introductionLabel}</span>
                <span className="field-help">{publicationCopy.introductionHelp}</span>
                <textarea rows={3} maxLength={280} value={form.introduction} onChange={(event) => setForm((current) => ({ ...current, introduction: event.target.value }))} />
                <FieldError name="introduction" errors={fieldErrors} translate={t} />
              </label>
            ) : null}
            <label id="profile-field-bio" className="field field-full"><span className="field-label">{websiteDetails ? publicationCopy.reviewedBio : t("Bio")} <span aria-hidden="true">*</span></span><span className="field-help">{hasPublishedProfile ? publicationCopy.routineHelp : t("Tell clients who you help, what you specialize in, and what it is like to work with you. Recommended: 100-500 words.")}</span><textarea rows={7} maxLength={hasPublishedProfile ? 4000 : undefined} value={form.bio} onChange={(event) => setForm((current) => ({ ...current, bio: event.target.value }))} placeholder={t("Describe your clients, approach, and the experience you create.")} /><span className="field-help">{bioWordCount} {t("words")}</span><FieldError name="bio" errors={fieldErrors} translate={t} /></label>
          </div>
        ) : null}
      </article>

      <article className="panel profile-form-section" aria-labelledby="fit-heading">
        <ProfessionalSectionHeader
          id="fit-heading"
          eyebrow={t("Client fit")}
          title={t("Help clients decide whether you fit their goals.")}
          summary={form.publicHeadline || t("Add a clear headline and client fit details")}
          complete={sectionIsComplete("fit")}
          expanded={expandedSections.fit}
          onToggle={() => toggleSection("fit")}
          translate={t}
        />
        {expandedSections.fit ? <div className="professional-section-body">
          <div className="tool-form-grid marketplace-editor-grid">
            <label id="profile-field-publicHeadline" className="field field-full"><span className="field-label">{t("Profile headline")} <span aria-hidden="true">*</span></span><span className="field-help">{t("Summarize the outcome or support you provide without making guarantees.")}</span><input maxLength={180} value={form.publicHeadline} onChange={(event) => setForm((current) => ({ ...current, publicHeadline: event.target.value }))} placeholder={t("Strength coaching for busy adults who want a clear, sustainable plan")} /><FieldError name="publicHeadline" errors={fieldErrors} translate={t} /></label>
            <label id="profile-field-bestFitSummary" className="field field-full"><span className="field-label">{t("Who I work best with")} <span aria-hidden="true">*</span></span><textarea maxLength={700} rows={4} value={form.bestFitSummary} onChange={(event) => setForm((current) => ({ ...current, bestFitSummary: event.target.value }))} placeholder={t("Describe the clients, goals, and working relationship that are the best fit for your services.")} /><FieldError name="bestFitSummary" errors={fieldErrors} translate={t} /></label>
          </div>
          <div id="profile-field-goals" className="profile-subsection"><span className="field-label">{t("Client goals")} <span aria-hidden="true">*</span></span><span className="field-help">{t("Choose the goals your services are designed to support.")}</span><div className="toggle-row">{PROFESSIONAL_GOAL_OPTIONS.map((option) => <button key={option.value} type="button" aria-pressed={form.goalTags.includes(option.value)} className={`toggle-chip${form.goalTags.includes(option.value) ? " is-active" : ""}`} onClick={() => toggleArrayField("goalTags", option.value)}>{t(option.label)}</button>)}</div><FieldError name="goals" errors={fieldErrors} translate={t} /></div>
          <div id="profile-field-experienceLevels" className="profile-subsection"><span className="field-label">{t("Experience levels served")} <span aria-hidden="true">*</span></span><div className="toggle-row">{PROFESSIONAL_EXPERIENCE_LEVEL_OPTIONS.map((option) => <button key={option.value} type="button" aria-pressed={form.experienceLevelsServed.includes(option.value)} className={`toggle-chip${form.experienceLevelsServed.includes(option.value) ? " is-active" : ""}`} onClick={() => toggleArrayField("experienceLevelsServed", option.value)}>{t(option.label)}</button>)}</div><FieldError name="experienceLevels" errors={fieldErrors} translate={t} /></div>
          <div className="tool-form-grid marketplace-editor-grid">
            <label id="profile-field-coachingStyle" className="field field-full"><span className="field-label">{t("Approach and coaching style")} <span className="field-optional">{t("Optional")}</span></span><textarea rows={4} value={form.coachingStyle} onChange={(event) => setForm((current) => ({ ...current, coachingStyle: event.target.value }))} placeholder={t("Explain how you communicate, structure accountability, and adapt your work to the client.")} /><FieldError name="coachingStyle" errors={fieldErrors} translate={t} /></label>
            <label id="profile-field-serviceBoundaries" className="field field-full"><span className="field-label">{t("Service boundaries")} <span className="field-optional">{t("Optional")}</span></span><span className="field-help">{t("Clarify what you do not provide, such as medical care or services outside your qualifications.")}</span><textarea maxLength={700} rows={3} value={form.serviceBoundaries} onChange={(event) => setForm((current) => ({ ...current, serviceBoundaries: event.target.value }))} /><FieldError name="serviceBoundaries" errors={fieldErrors} translate={t} /></label>
          </div>
        </div> : null}
      </article>

      <article className="panel profile-form-section" aria-labelledby="offer-heading">
        <ProfessionalSectionHeader
          id="offer-heading"
          eyebrow={t("What you offer")}
          title={t("Help the right clients find you.")}
          summary={`${selectedPrimaryCategory} · ${form.selectedSpecialties.length} ${t(form.selectedSpecialties.length === 1 ? "specialty" : "specialties")} · ${activePreviewServices.length} ${t(activePreviewServices.length === 1 ? "service" : "services")}`}
          complete={sectionIsComplete("offer")}
          expanded={expandedSections.offer}
          onToggle={() => toggleSection("offer")}
          translate={t}
        />
        {expandedSections.offer ? <div className="professional-section-body">
          <div id="profile-field-specialties"><CategorySpecialties profileId={publicProfileId || null} locale={locale} stageChanges={hasPublishedProfile} initialServices={categoryMemberships} onCatalog={setCategoryCatalog} onChange={memberships => {
            // Opening this section echoes the loaded rows. Keep the saved
            // specialty mapping intact until the professional edits them.
            if (hasPublishedProfile && memberships === categoryMemberships) return;
            setCategoryMemberships(memberships);
            const featured = memberships.find(row => row.is_primary);
            setForm(current => ({ ...current, primaryCategoryStableId: featured?.category_slug ?? '',
              additionalCategoryStableIds: memberships.filter(row => !row.is_primary).map(row => row.category_slug),
              selectedSpecialties: memberships.flatMap(row => [row.primary_specialty, ...row.secondary_specialties].filter((value): value is string => !!value)),
            }));
          }} /></div>
          <FieldError name="primaryCategory" errors={fieldErrors} translate={t} />
          <FieldError name="specialties" errors={fieldErrors} translate={t} />
          {selectedCategoryNotes.map((note) => <div key={note} className="form-note">{t(note)}</div>)}
          <div id="profile-field-services" className="profile-subsection">
            <span className="field-label">{t("Services")} <span aria-hidden="true">*</span></span>
            <span className="field-help">{t("Visible services count toward profile completion. Enter a starting price or choose Contact for pricing.")}</span>
            <span className="field-help">{t("After choosing Done, save or submit your profile to keep the service.")}</span>
            <span className="field-help">{t("Approved app offerings appear on your public profile. Manage them in the Elevare app.")}</span>
            <div className="editor-stack">{services.map((service, index) => {
              const isEditing = editingServiceId === service.id || !service.name.trim();
              const modeLabel = service.serviceMode ? localizeServiceMode(service.serviceMode, locale) : t("Flexible");
              return isEditing ? <div key={service.id} className="nested-editor-card">
                <div className="nested-editor-head"><strong>{service.name.trim() || `${t("Service")} ${index + 1}`}</strong><button type="button" className="hero-text-link" onClick={() => { setServices((current) => current.filter((entry) => entry.id !== service.id)); setEditingServiceId(null); }}>{t("Remove")}</button></div>
                <div className="tool-form-grid marketplace-editor-grid">
                  <label id={`profile-service-${service.id}-name`} className="field"><span className="field-label">{t("Service name")}</span><input value={service.name} onChange={(event) => updateService(service.id, { name: event.target.value })} placeholder={t("60-Minute Personal Training")} /></label>
                  <label className="field"><span className="field-label">{t("Service mode")}</span><select value={service.serviceMode} onChange={(event) => updateService(service.id, { serviceMode: event.target.value })}><option value="">{t("Flexible")}</option>{SERVICE_MODE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{localizeServiceMode(option.value, locale)}</option>)}</select></label>
                  <label id={`profile-service-${service.id}-description`} className="field field-full"><span className="field-label">{t("Description")}</span><textarea rows={3} value={service.description} onChange={(event) => updateService(service.id, { description: event.target.value })} placeholder={t("What is included and who is this service best for?")} /></label>
                  <label id={`profile-service-${service.id}-intendedFor`} className="field field-full"><span className="field-label">{t("Intended for")} <span className="field-optional">{t("Optional")}</span></span><textarea maxLength={500} rows={3} value={service.intendedFor} onChange={(event) => updateService(service.id, { intendedFor: event.target.value })} placeholder={t("Who is most likely to benefit from this specific service?")} /></label>
                  <label className="field field-full"><span className="field-label">{t("What is included")} <span className="field-optional">{t("Optional")}</span></span><span className="field-help">{t("Add one item per line, up to 12 items.")}</span><textarea rows={4} value={service.includedItems} onChange={(event) => updateService(service.id, { includedItems: event.target.value })} placeholder={t("Initial assessment\nPersonalized plan\nWeekly check-in")} /></label>
                  <label id={`profile-service-${service.id}-durationMinutes`} className="field"><span className="field-label">{t("Duration in minutes")} <span className="field-optional">{t("Optional")}</span></span><input type="number" min="5" value={service.durationMinutes} onChange={(event) => updateService(service.id, { durationMinutes: event.target.value })} placeholder="60" /></label>
                  <label id={`profile-service-${service.id}-deliveryCadence`} className="field"><span className="field-label">{t("Delivery cadence")} <span className="field-optional">{t("Optional")}</span></span><input maxLength={240} value={service.deliveryCadence} onChange={(event) => updateService(service.id, { deliveryCadence: event.target.value })} placeholder={t("Weekly check-in with messaging support")} /></label>
                  <label id={`profile-service-${service.id}-minimumCommitment`} className="field"><span className="field-label">{t("Minimum commitment")} <span className="field-optional">{t("Optional")}</span></span><input maxLength={240} value={service.minimumCommitment} onChange={(event) => updateService(service.id, { minimumCommitment: event.target.value })} placeholder={t("Month to month or 12-week minimum")} /></label>
                  <label className="field"><span className="field-label">{t("Consultation")}</span><select value={service.consultationType} onChange={(event) => updateService(service.id, { consultationType: event.target.value })}>{CONSULTATION_TYPE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{t(option.label)}</option>)}</select></label>
                  <label className="field"><span className="field-label">{t("Pricing basis")}</span><select value={service.pricingBasis} disabled={service.contactForPricing} onChange={(event) => updateService(service.id, { pricingBasis: event.target.value })}>{PRICING_BASIS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{t(option.label)}</option>)}</select></label>
                  <label id={`profile-service-${service.id}-priceFrom`} className="field"><span className="field-label">{t("Starting price")}</span><input type="number" min="0" step="1" disabled={service.contactForPricing} value={service.priceFrom} onChange={(event) => updateService(service.id, { priceFrom: event.target.value })} placeholder="75" /></label>
                  <label id={`profile-service-${service.id}-priceTo`} className="field"><span className="field-label">{t("Optional maximum")}</span><input type="number" min="0" step="1" disabled={service.contactForPricing} value={service.priceTo} onChange={(event) => updateService(service.id, { priceTo: event.target.value })} placeholder="120" /></label>
                  <label id={`profile-service-${service.id}-additionalCostsNote`} className="field field-full"><span className="field-label">{t("Additional costs or requirements")} <span className="field-optional">{t("Optional")}</span></span><textarea maxLength={400} rows={2} value={service.additionalCostsNote} onChange={(event) => updateService(service.id, { additionalCostsNote: event.target.value })} placeholder={t("Note any separate facility fees, equipment needs, or other requirements.")} /></label>
                </div>
                <label className="checkbox-row"><input type="checkbox" checked={service.contactForPricing} onChange={(event) => updateService(service.id, { contactForPricing: event.target.checked })} /><span>{t("Contact for pricing")}</span></label>
                <label id={`profile-service-${service.id}-visibility`} className="checkbox-row"><input type="checkbox" checked={service.isActive} onChange={(event) => updateService(service.id, { isActive: event.target.checked })} /><span>{t("Show this service on my profile")}</span></label>
                <div className="compact-card-actions"><button type="button" className="button button-secondary" disabled={!service.name.trim()} onClick={() => setEditingServiceId(null)}>{t("Done")}</button></div>
              </div> : <div key={service.id} className="professional-compact-card"><div><div className="professional-compact-card-title"><strong>{service.name}</strong><span className={`professional-section-status${service.isActive ? " is-complete" : ""}`}>{t(service.isActive ? "Visible" : "Hidden")}</span></div><p>{modeLabel}{service.durationMinutes ? ` · ${service.durationMinutes} min` : ""} · {formatLocalizedServicePricingSummary(service, locale)}</p></div><div className="compact-card-actions"><button type="button" className="button button-secondary" onClick={() => moveService(service.id, -1)} disabled={index === 0} aria-label={`${t("Move up")}: ${service.name}`}>{t("Move up")}</button><button type="button" className="button button-secondary" onClick={() => moveService(service.id, 1)} disabled={index === services.length - 1} aria-label={`${t("Move down")}: ${service.name}`}>{t("Move down")}</button><button type="button" className="button button-secondary" onClick={() => setEditingServiceId(service.id)}>{t("Edit")}</button><button type="button" className="hero-text-link" onClick={() => setServices((current) => current.filter((entry) => entry.id !== service.id))}>{t("Remove")}</button></div></div>;
            })}<button type="button" className="button button-secondary" onClick={addService}>{t("+ Add service")}</button></div>
            <FieldError name="services" errors={fieldErrors} translate={t} />
          </div>
        </div> : null}
      </article>

      <article className="panel profile-form-section" aria-labelledby="work-heading">
        <ProfessionalSectionHeader
          id="work-heading"
          eyebrow={t("How you work")}
          title={t("Set expectations before clients contact you.")}
          summary={`${selectedModeLabels.join(", ") || t("Add a service mode")} · ${t("Accepting clients")}: ${selectedAcceptanceLabel ? t(selectedAcceptanceLabel) : t("Not set")}`}
          complete={sectionIsComplete("work")}
          expanded={expandedSections.work}
          onToggle={() => toggleSection("work")}
          translate={t}
        />
        {expandedSections.work ? <div className="professional-section-body">
          <div id="profile-field-serviceModes" className="profile-subsection"><span className="field-label">{t("Service mode")} <span aria-hidden="true">*</span></span><div className="toggle-row">{SERVICE_MODE_OPTIONS.map((option) => <button key={option.value} type="button" aria-pressed={form.serviceModes.includes(option.value)} className={`toggle-chip${form.serviceModes.includes(option.value) ? " is-active" : ""}`} onClick={() => toggleArrayField("serviceModes", option.value)}>{localizeServiceMode(option.value, locale)}</button>)}</div><FieldError name="serviceModes" errors={fieldErrors} translate={t} /></div>
          <div id="profile-field-location" className="tool-form-grid marketplace-editor-grid">
            <label className="field"><span className="field-label">{t("Country")}</span><select autoComplete="country" value={form.countryCode} onChange={(event) => updateCountry(event.target.value)}>{marketplaceCountryOptions.map((country) => <option key={country.code} value={country.code}>{country.label}</option>)}</select></label>
            <label id="profile-city" className="field"><span className="field-label">{t("City")}</span><input autoComplete="address-level2" value={form.city} onChange={(event) => setForm((current) => ({ ...current, city: event.target.value }))} placeholder={form.countryCode === "US" ? "Miami" : t("City")} /></label>
            <label id="profile-region" className="field"><span className="field-label">{t(regionLabel)}{!isRegionRequired(form.countryCode) ? <span className="field-optional"> {t("Optional")}</span> : null}</span>{regionOptions.length > 0 ? <select autoComplete="address-level1" value={form.state} onChange={(event) => setForm((current) => ({ ...current, state: event.target.value }))}><option value="">{t("Select")} {t(regionLabel).toLocaleLowerCase(locale)}</option>{form.state && !regionOptions.some(([code]) => code === form.state) ? <option value={form.state}>{form.state}</option> : null}{regionOptions.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select> : <input autoComplete="address-level1" value={form.state} onChange={(event) => setForm((current) => ({ ...current, state: event.target.value }))} placeholder={form.countryCode === "GB" ? "Greater London" : t(regionLabel)} />}</label>
            {offersInPerson ? <label className="field"><span className="field-label">{t("Service radius")}</span><span className="field-help">{t("Enter the distance you normally travel in")} {distanceLabel}.</span><input type="number" min="1" max="500" list="service-radius-options" value={form.serviceRadius} onChange={(event) => setForm((current) => ({ ...current, serviceRadius: event.target.value }))} /><datalist id="service-radius-options">{[5, 10, 25, 50].map((distance) => <option key={distance} value={distance} />)}</datalist></label> : null}
            {offersInPerson ? <label className="field field-full"><span className="field-label">{t("Service area description")} <span className="field-optional">{t("Optional")}</span></span><input value={form.serviceArea} onChange={(event) => setForm((current) => ({ ...current, serviceArea: event.target.value }))} placeholder={form.countryCode === "GB" ? "Central London" : "Brickell, Downtown Miami, and Edgewater"} /></label> : null}
            <FieldError name="location" errors={fieldErrors} translate={t} />
          </div>
          <div id="profile-field-acceptance" className="profile-subsection"><span className="field-label">{t("Are you accepting new clients?")} <span aria-hidden="true">*</span></span><div className="toggle-row">{ACCEPTANCE_OPTIONS.map((option) => <button key={option.value} type="button" aria-pressed={form.acceptanceStatus === option.value} className={`toggle-chip${form.acceptanceStatus === option.value ? " is-active" : ""}`} onClick={() => setForm((current) => ({ ...current, acceptanceStatus: option.value }))}>{t(option.label)}</button>)}</div><FieldError name="acceptance" errors={fieldErrors} translate={t} /></div>
          <div id="profile-field-availability" className="profile-subsection"><span className="field-label">{t("Typical availability")} <span aria-hidden="true">*</span></span><div className="toggle-row">{AVAILABILITY_OPTIONS.map((option) => <button key={option.value} type="button" aria-pressed={form.availabilityWindows.includes(option.value)} className={`toggle-chip${form.availabilityWindows.includes(option.value) ? " is-active" : ""}`} onClick={() => toggleArrayField("availabilityWindows", option.value)}>{t(option.label)}</button>)}</div><FieldError name="availability" errors={fieldErrors} translate={t} /></div>
          <label className="field field-full"><span className="field-label">{t("Additional availability details")} <span className="field-optional">{t("Optional")}</span></span><textarea rows={3} value={form.availabilityDetails} onChange={(event) => setForm((current) => ({ ...current, availabilityDetails: event.target.value }))} placeholder={t("Evenings after 5 PM, online check-ins on Sundays...")} /></label>
          <label id="profile-field-consultationExpectations" className="field field-full"><span className="field-label">{t("What happens after a consultation request?")} <span aria-hidden="true">*</span></span><span className="field-help">{t("Set a realistic response and next-step expectation. Elevare does not book or process payment for this service.")}</span><textarea maxLength={1000} rows={4} value={form.consultationExpectations} onChange={(event) => setForm((current) => ({ ...current, consultationExpectations: event.target.value }))} placeholder={t("For example: I review each request within two business days, then reply to confirm fit and discuss next steps.")} /><FieldError name="consultationExpectations" errors={fieldErrors} translate={t} /></label>
          <div className="profile-subsection"><span className="field-label">{t("Languages")} <span className="field-optional">{t("Optional")}</span></span><span className="field-help">{t("Add the languages you use when working with clients.")}</span>{form.languages.length > 0 ? <div className="professional-selection-tags">{form.languages.map((language) => <button key={language} type="button" className="selection-tag" onClick={() => setForm((current) => ({ ...current, languages: current.languages.filter((entry) => entry !== language) }))} aria-label={`${t("Remove")} ${t(language)}`}>{t(language)}<span aria-hidden="true">×</span></button>)}</div> : null}<div className="professional-inline-add"><input list="professional-language-options" value={languageDraft} onChange={(event) => setLanguageDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addLanguage(); } }} placeholder={t("English")} aria-label={t("Language")} /><datalist id="professional-language-options">{PROFESSIONAL_LANGUAGE_SUGGESTIONS.map((language) => <option key={language} value={language} label={t(language)} />)}</datalist><button type="button" className="button button-secondary" disabled={!languageDraft.trim()} onClick={addLanguage}>{t("+ Add language")}</button></div></div>
        </div> : null}
      </article>

      <article id="profile-field-pricing" className="panel profile-form-section" aria-labelledby="pricing-heading">
        <ProfessionalSectionHeader
          id="pricing-heading"
          eyebrow={t("General pricing")}
          title={t("Add optional profile-wide pricing context.")}
          summary={form.contactForPricing ? t("Contact for pricing") : form.priceFrom ? formatLocalizedServicePricingSummary(form, locale) : t("Service prices are used by default")}
          complete
          statusLabel={t("Optional")}
          expanded={expandedSections.pricing}
          onToggle={() => toggleSection("pricing")}
          translate={t}
        />
        {expandedSections.pricing ? <div className="professional-section-body">
          <p className="field-help">{t("Optional. Use this only when a general range adds helpful context beyond the prices listed on individual services.")}</p>
          <label className="checkbox-row"><input type="checkbox" checked={form.contactForPricing} onChange={(event) => setForm((current) => ({ ...current, contactForPricing: event.target.checked }))} /><span>{t("Use contact for pricing as general context")}</span></label>
          <div className="tool-form-grid marketplace-editor-grid">
            <label className="field"><span className="field-label">{t("Currency")}</span><input list="marketplace-currency-options" maxLength={3} value={form.currencyCode} onChange={(event) => setForm((current) => ({ ...current, currencyCode: event.target.value.toUpperCase() }))} /><datalist id="marketplace-currency-options">{COMMON_CURRENCY_CODES.map((code) => <option key={code} value={code} />)}</datalist></label>
            <label className="field"><span className="field-label">{t("Starting price")}</span><input type="number" min="0" step="1" disabled={form.contactForPricing} value={form.priceFrom} onChange={(event) => setForm((current) => ({ ...current, priceFrom: event.target.value }))} placeholder="75" /></label>
            <label className="field"><span className="field-label">{t("Pricing basis")}</span><select disabled={form.contactForPricing} value={form.pricingBasis} onChange={(event) => setForm((current) => ({ ...current, pricingBasis: event.target.value }))}><option value="">{t("Select a basis")}</option>{PRICING_BASIS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{t(option.label)}</option>)}</select></label>
            <label className="field"><span className="field-label">{t("Optional maximum price")}</span><input type="number" min="0" step="1" disabled={form.contactForPricing} value={form.priceTo} onChange={(event) => setForm((current) => ({ ...current, priceTo: event.target.value }))} placeholder="120" /></label>
          </div>
          <FieldError name="pricing" errors={fieldErrors} translate={t} />
        </div> : null}
      </article>

      <article id="profile-field-credentials" className="panel profile-form-section" aria-labelledby="credentials-heading">
        <ProfessionalSectionHeader
          id="credentials-heading"
          eyebrow={t("Credentials")}
          title={t("Add qualifications clients should know about.")}
          summary={credentials.length > 0 ? `${credentials.length} ${t(credentials.length === 1 ? "credential added" : "credentials added")}` : t("No credentials added")}
          complete
          statusLabel={t("Optional")}
          expanded={expandedSections.credentials}
          onToggle={() => toggleSection("credentials")}
          translate={t}
        />
        {expandedSections.credentials ? <div className="professional-section-body">
          <p className="section-copy section-copy-compact">{t("Optional. Elevare reviews credentials separately. Only Elevare can change verification status. Country and jurisdiction provide review context and do not imply that a credential is valid everywhere.")}</p>
          <p className="form-note"><Link href={localizePathname("/trust-safety/", locale)}>{t("Learn how Elevare trust checks work")}</Link></p>
          <div className="editor-stack">{credentials.map((credential, index) => {
            const isEditing = editingCredentialId === credential.id || !credential.credentialName.trim() || !credential.organizationName.trim();
            const rawVerificationLabel = formatCredentialVerificationStatus(credential.verificationStatus, credential.expirationDate);
            const verificationLabel = t(rawVerificationLabel);
            const documentReference = credential.supportingDocumentUrl.trim();
            const hasPrivateDocument = Boolean(user && isPrivateCredentialPath(documentReference, user.id));
            const hasLegacyDocument = isLegacyCredentialUrl(documentReference);
            const uploadFeedback = credentialUploadFeedback[credential.id];
            return isEditing ? <div key={credential.id} className="nested-editor-card">
              <div className="nested-editor-head"><strong>{credential.credentialName.trim() || `${t("Credential")} ${index + 1}`}</strong><button type="button" className="hero-text-link" onClick={() => { setCredentials((current) => current.filter((entry) => entry.id !== credential.id)); setEditingCredentialId(null); }}>{t("Remove")}</button></div>
              <div className="tool-form-grid marketplace-editor-grid">
                <label className="field"><span className="field-label">{t("Credential name")}</span><input value={credential.credentialName} onChange={(event) => updateCredential(credential.id, { credentialName: event.target.value })} placeholder={t("Certified Personal Trainer")} /></label>
                <label className="field"><span className="field-label">{t("Issuing organization")}</span><input value={credential.organizationName} onChange={(event) => updateCredential(credential.id, { organizationName: event.target.value })} placeholder={t("Issuing organization")} /></label>
                <label className="field"><span className="field-label">{t("Credential type")}</span><input value={credential.credentialType} onChange={(event) => updateCredential(credential.id, { credentialType: event.target.value })} placeholder={t("Certification, license, degree")} /></label>
                <label className="field"><span className="field-label">{t("Credential number")}</span><input value={credential.credentialNumber} onChange={(event) => updateCredential(credential.id, { credentialNumber: event.target.value })} placeholder={t("Optional")} /></label>
                <label className="field"><span className="field-label">{t("Credential country")}</span><select value={credential.countryCode} onChange={(event) => updateCredential(credential.id, { countryCode: event.target.value })}>{marketplaceCountryOptions.map((country) => <option key={country.code} value={country.code}>{country.label}</option>)}</select></label>
                <label className="field"><span className="field-label">{t("Credential jurisdiction")} <span className="field-optional">{t("Optional")}</span></span><input value={credential.jurisdiction} onChange={(event) => updateCredential(credential.id, { jurisdiction: event.target.value })} placeholder={t("Florida, Ontario, England...")} /></label>
                <label className="field"><span className="field-label">{t("Issue date")}</span><input type="date" value={credential.issueDate} onChange={(event) => updateCredential(credential.id, { issueDate: event.target.value })} /></label>
                <label className="field"><span className="field-label">{t("Expiration date")}</span><input type="date" value={credential.expirationDate} onChange={(event) => updateCredential(credential.id, { expirationDate: event.target.value })} /></label>
                <div className="field field-full">
                  <span className="field-label">{t("Supporting document")} <span className="field-optional">{t("Optional")}</span></span>
                  <input
                    ref={(element) => { credentialInputRefs.current[credential.id] = element; }}
                    className="sr-only"
                    type="file"
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    onChange={(event) => void chooseCredentialDocument(credential.id, event.target.files?.[0] ?? null)}
                  />
                  <div className="button-row">
                    <button type="button" className="button button-secondary" onClick={() => credentialInputRefs.current[credential.id]?.click()}>
                      {t(hasPrivateDocument || hasLegacyDocument ? "Replace document" : "Select document")}
                    </button>
                    {hasPrivateDocument ? <button type="button" className="hero-text-link" onClick={() => void viewCredentialDocument(credential)}>{t("View private document")}</button> : null}
                    {selectedCredentialFiles[credential.id] ? <button type="button" className="hero-text-link" onClick={() => {
                      setSelectedCredentialFiles((current) => { const next = { ...current }; delete next[credential.id]; return next; });
                      setCredentialUploadFeedback((current) => { const next = { ...current }; delete next[credential.id]; return next; });
                      if (credentialInputRefs.current[credential.id]) credentialInputRefs.current[credential.id]!.value = "";
                    }}>{t("Clear selection")}</button> : null}
                  </div>
                  {hasPrivateDocument ? <span className="field-help">{t("A private document is on file. Temporary owner access expires after 5 minutes.")}</span> : null}
                  {hasLegacyDocument ? <span className="field-help">{t("An existing external evidence link is retained for review. Replacing it stores the new file in Elevare's private credential bucket.")}</span> : null}
                  {!hasPrivateDocument && !hasLegacyDocument ? <span className="field-help">{t("PDF, JPG, PNG, or WebP up to 8 MB. The file is private and is uploaded when you save your profile.")}</span> : null}
                  {uploadFeedback ? <span className={uploadFeedback.kind === "error" ? "field-error" : "field-help"} role={uploadFeedback.kind === "error" ? "alert" : "status"}>{t(uploadFeedback.message)}</span> : null}
                </div>
                <label id={`profile-reference-${credential.id}`} className="field field-full"><span className="field-label">{t("Supporting reference URL")}</span><input type="url" value={credential.supportingReferenceUrl} onChange={(event) => updateCredential(credential.id, { supportingReferenceUrl: event.target.value })} placeholder={t("Optional public verification link")} /><span className="field-help">{t("This may help reviewers confirm the credential, but it does not make the credential verified.")}</span><FieldError name="credentials" errors={fieldErrors} translate={t} /></label>
                <label className="check-row field-full">
                  <input type="checkbox" checked={credential.publicDisplay} onChange={(event) => updateCredential(credential.id, { publicDisplay: event.target.checked })} />
                  <span>{t("Show this credential on my public profile")}</span>
                </label>
                {credential.reviewFeedbackPublic ? (
                  <div className="form-note field-full" role="status">
                    <strong>{t("Review feedback")}:</strong> {credential.reviewFeedbackPublic}
                  </div>
                ) : null}
              </div>
              <div className="compact-card-actions"><button type="button" className="button button-secondary" disabled={!credential.credentialName.trim() || !credential.organizationName.trim()} onClick={() => setEditingCredentialId(null)}>{t("Done")}</button></div>
            </div> : <div key={credential.id} className="professional-compact-card"><div><div className="professional-compact-card-title"><strong>{credential.credentialName}</strong><span className={`professional-section-status${rawVerificationLabel === "Verified" ? " is-complete" : ""}`}>{verificationLabel}</span></div><p>{credential.organizationName} · {getCountryDisplayName(credential.countryCode, locale)}{credential.expirationDate ? ` · ${t("Expires")} ${credential.expirationDate}` : ""}{hasPrivateDocument ? ` · ${t("Private evidence on file")}` : hasLegacyDocument ? ` · ${t("External evidence retained")}` : ""}{!credential.publicDisplay ? ` · ${t("Hidden from public profile")}` : ""}</p>{credential.reviewFeedbackPublic ? <p className="form-note"><strong>{t("Review feedback")}:</strong> {credential.reviewFeedbackPublic}</p> : null}</div><div className="compact-card-actions"><button type="button" className="button button-secondary" onClick={() => setEditingCredentialId(credential.id)}>{t("Edit")}</button><button type="button" className="hero-text-link" onClick={() => setCredentials((current) => current.filter((entry) => entry.id !== credential.id))}>{t("Remove")}</button></div></div>;
          })}<button type="button" className="button button-secondary" onClick={addCredential}>{t("+ Add credential")}</button></div>
        </div> : null}
      </article>

      {publicProfileId ? <ProfessionalTrustStatus /> : null}

      <article className="panel profile-form-section" aria-labelledby="links-heading">
        <ProfessionalSectionHeader
          id="links-heading"
          eyebrow={t("Links")}
          title={t("Make it easy to learn more about your work.")}
          summary={listedLinkCount > 0 ? `${listedLinkCount} ${t(listedLinkCount === 1 ? "link added" : "links added")}` : t("No links added")}
          complete
          statusLabel={t("Optional")}
          expanded={expandedSections.links}
          onToggle={() => toggleSection("links")}
          translate={t}
        />
        {expandedSections.links ? (
          <div className="professional-section-body">
            <p className="section-copy section-copy-compact">{t("Optional. Use complete URLs beginning with https://.")}</p>
            <div className="tool-form-grid marketplace-editor-grid">
              <label id="profile-field-website" className="field">
                <span className="field-label">{t("Website URL")}</span>
                <input
                  type="url"
                  value={form.websiteUrl}
                  onChange={(event) => setForm((current) => ({ ...current, websiteUrl: event.target.value }))}
                  placeholder="https://example.com"
                />
                <FieldError name="website" errors={fieldErrors} translate={t} />
              </label>
              <label id="profile-field-websiteLinkText" className="field">
                <span className="field-label">{t("Website link text (optional)")}</span>
                <span className="field-help">{t("Leave blank to show the website URL.")}</span>
                <input
                  type="text"
                  maxLength={80}
                  value={form.websiteLinkText}
                  onChange={(event) => setForm((current) => ({ ...current, websiteLinkText: event.target.value }))}
                  placeholder={t("Visit my website")}
                />
                <FieldError name="websiteLinkText" errors={fieldErrors} translate={t} />
              </label>
              {[
                ["instagram", "Instagram", "instagramUrl"],
                ["facebook", "Facebook", "facebookUrl"],
                ["tiktok", "TikTok", "tiktokUrl"],
                ["youtube", "YouTube", "youtubeUrl"],
                ["linkedin", "LinkedIn", "linkedinUrl"],
              ].map(([key, label, field]) => (
                <label id={`profile-field-${key}`} key={key} className="field">
                  <span className="field-label">{label}</span>
                  <input
                    type="url"
                    value={form[field as keyof ProfessionalFormState] as string}
                    onChange={(event) => setForm((current) => ({ ...current, [field]: event.target.value }))}
                    placeholder={`https://${key}.com/...`}
                  />
                  <FieldError name={key} errors={fieldErrors} translate={t} />
                </label>
              ))}
            </div>
          </div>
        ) : null}
      </article>

      <article className="panel profile-form-section" aria-labelledby="submit-heading">
        <div className="section-head section-head-compact"><div className="eyebrow">{t("Preview and submit")}</div><h3 id="submit-heading" className="section-title section-title-compact">{hasPublishedProfile ? publicationCopy.editHeading : t("Review your profile before it goes to Elevare.")}</h3></div>
        <div className="profile-completeness"><div className="profile-completeness-head"><strong>{t("Profile")} {completeness.percent}% {t("complete")}</strong><span>{completeness.missing.length === 0 ? t("Ready to submit") : `${completeness.missing.length} ${t(completeness.missing.length === 1 ? "item left" : "items left")}`}</span></div><div className="profile-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={completeness.percent}><span style={{ width: `${completeness.percent}%` }} /></div>{completeness.missing.length > 0 ? <div className="profile-completeness-actions"><span className="field-help">{t("Complete these profile basics:")}</span>{completeness.items.filter((item) => !item.complete).map((item) => <button key={item.id} type="button" className="profile-completeness-item" onClick={() => focusCompletenessItem(item.section, item.id)}>{t(item.label)}<span aria-hidden="true">→</span></button>)}</div> : <p className="field-help">{t("Your profile has the information needed for review. Optional sections can still help clients understand your work.")}</p>}</div>
        <button type="button" className="button button-secondary" onClick={() => setIsPreviewing((current) => !current)}>{t(isPreviewing ? "Hide profile preview" : "Preview public profile")}</button>
        {isPreviewing ? <div className="professional-private-preview"><span className="meta-pill">{t("Private preview")}</span><div className="professional-preview-grid">{previewPhoto ? <img src={previewPhoto} alt={t("Private profile preview")} /> : <div className="profile-photo-placeholder">{t("Photo preview")}</div>}<div><h3>{form.displayName || t("Your name")}</h3><p className="professional-title-copy">{form.professionalTitle || t("Your professional title")}</p><p>{form.bio || t("Your bio will appear here.")}</p><div className="tag-row">{form.selectedSpecialties.slice(0, 6).map((specialty) => <span key={specialty} className="tag-chip">{specialtyLabel(specialty)}</span>)}</div></div></div>{activePreviewServices.length > 0 ? <div className="grid-3">{activePreviewServices.map((service) => <div key={service.id} className="nested-editor-card"><strong>{service.name}</strong><p>{service.description || t("Service details")}</p></div>)}</div> : null}</div> : null}
        {hasPublishedProfile ? <p className="field-help">{publicationCopy.termsHint}</p> : null}
        <label id="profile-field-terms" className="checkbox-row professional-attestation"><input type="checkbox" checked={hasAcceptedProfessionalTerms} onChange={(event) => setHasAcceptedProfessionalTerms(event.target.checked)} /><span>{t(PROFESSIONAL_ATTESTATION_TEXT)} {t("I understand that marketplace approval does not establish legal authorization in every jurisdiction. I agree to the")} <a href={localizePathname("/terms-of-service/", locale)}>{t("Terms of Service")}</a> {t("and acknowledge the")} <a href={localizePathname("/privacy-policy/", locale)}>{t("Privacy Policy")}</a>.</span></label><FieldError name="terms" errors={fieldErrors} translate={t} />
        {hasPublishedProfile ? <p className="field-help">{publicationCopy.routineHelp}</p> : null}
        {websiteDetails ? <p className="field-help">{publicationCopy.detailsHelp}</p> : null}
        {websiteReviewStatus === "pending" && !feedback?.includes(publicationCopy.reviewQueued) && feedback !== publicationCopy.mixedSaved
          ? <p role="status">{publicationCopy.existingReview}</p> : null}
        {websiteReviewStatus === "rejected" ? <p role="status">{publicationCopy.reviewRejected}</p> : null}
        <div className="form-actions"><div className="button-row">
          {hasPublishedProfile ? <>
            {editPlan.hasMaterial && websiteReviewStatus !== "pending" ? (
              <button type="button" className="button button-primary" onClick={() => handleSave("pending_review")} disabled={isSaving || saveConflict}>
                {editPlan.hasRoutine ? publicationCopy.mixedAction : t("Submit updates for review")}
              </button>
            ) : null}
            {editPlan.hasRoutine || (!editPlan.hasMaterial && !editPlan.hasDetails) ? (
              <button type="button" className={editPlan.hasMaterial ? "button button-secondary" : "button button-primary"}
                onClick={saveRoutineChanges} disabled={isSaving || saveConflict || !editPlan.hasRoutine}>
                {editPlan.hasMaterial ? publicationCopy.saveSeparate : publicationCopy.saveRoutine}
              </button>
            ) : null}
            {websiteDetails && editPlan.hasDetails ? <button type="button" className="button button-secondary" onClick={savePublicDetails} disabled={isSaving || saveConflict}>{publicationCopy.saveDetails}</button> : null}
            {editPlan.hasMaterial && websiteReviewStatus === "pending" ? <p>{publicationCopy.pendingMaterial}</p> : null}
          </> : <>
            <button type="button" className="button button-secondary" onClick={() => handleSave("draft")} disabled={isSaving || saveConflict}>{t(isSaving ? "Saving..." : "Save draft")}</button>
            <button type="button" className="button button-primary" onClick={() => handleSave("pending_review")} disabled={isSaving || saveConflict}>{t(isSaving ? "Submitting..." : "Submit for review")}</button>
          </>}
        </div><p role="status" aria-live="polite">{isSaving ? publicationCopy.saving : null}</p>
      {propagationDelayed ? <button type="button" className="button button-secondary" onClick={() => void retryPropagation()}>{publicationCopy.retry}</button> : null}
      {saveConflict ? <button type="button" className="button button-secondary" onClick={() => { setSaveConflict(false); setReloadVersion((value) => value + 1); }}>{publicationCopy.reload}</button> : null}
{feedback ? <div className={`form-feedback ${feedbackType === "error" ? "is-error" : "is-success"}`} role="status">{t(feedback)}</div> : null}
        {Object.values(fieldErrors).some(Boolean) ? <div id="profile-validation" tabIndex={-1} className="profile-completeness" aria-labelledby="profile-validation-heading">
          <strong id="profile-validation-heading">{publicationCopy.reviewFields}</strong>
          <ul className="profile-completeness-actions">
            {Object.entries(fieldErrors).filter(([, message]) => message).map(([field, message]) => <li key={field}>
              {profileFieldTarget(field) ? <button type="button" className="profile-completeness-item" onClick={() => goToField(field)}>
                {t(message)}<span>{publicationCopy.goToField}</span>
              </button> : t(message)}
            </li>)}
          </ul>
        </div> : null}</div>
      </article>
      </fieldset>
    </section>
  );
}
