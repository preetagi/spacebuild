#!/usr/bin/env bash
set -euo pipefail

PROJECT_ID="project-a0b33490-bcce-4ead-9ac"
REGION="asia-southeast1"
POOL_ID="github-actions"
PROVIDER_ID="github"
SERVICE_ACCOUNT_ID="github-deployer"
DRY_RUN=false

usage() {
  cat <<'EOF'
Usage: scripts/setup-gcp-wif.sh [--dry-run] [--help]

Provisions GitHub Actions Workload Identity Federation in project
project-a0b33490-bcce-4ead-9ac (asia-southeast1). Set GITHUB_REPOSITORY
to owner/repository before running. Optional GCP_RUN_SERVICE_ACCOUNT selects
the Cloud Run runtime service account granted roles/iam.serviceAccountUser.
EOF
}

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    --help|-h) usage; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; usage >&2; exit 2 ;;
  esac
done

if [[ -z "${GITHUB_REPOSITORY:-}" || "$GITHUB_REPOSITORY" != */* ]]; then
  echo 'GITHUB_REPOSITORY must be set to owner/repository.' >&2
  exit 2
fi

RUN_SERVICE_ACCOUNT="${GCP_RUN_SERVICE_ACCOUNT:-${SERVICE_ACCOUNT_ID}@${PROJECT_ID}.iam.gserviceaccount.com}"
run() {
  if [[ "$DRY_RUN" == true ]]; then printf 'DRY RUN:'; printf ' %q' "$@"; printf '\n'; else "$@"; fi
}
if [[ "$DRY_RUN" == false ]] && ! command -v gcloud >/dev/null 2>&1; then
  echo 'gcloud CLI is required.' >&2
  exit 1
fi

run gcloud config set project "$PROJECT_ID"
run gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com run.googleapis.com sqladmin.googleapis.com artifactregistry.googleapis.com --project "$PROJECT_ID"
if [[ "$DRY_RUN" == true ]]; then
  run gcloud iam service-accounts create "$SERVICE_ACCOUNT_ID" --project "$PROJECT_ID"
  run gcloud iam workload-identity-pools create "$POOL_ID" --location=global --display-name="GitHub Actions" --project "$PROJECT_ID"
  run gcloud iam workload-identity-pools providers create-oidc "$PROVIDER_ID" --location=global --workload-identity-pool="$POOL_ID" --issuer-uri=https://token.actions.githubusercontent.com --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" --attribute-condition="assertion.repository == '${GITHUB_REPOSITORY}'" --project "$PROJECT_ID"
  PROJECT_NUMBER=PROJECT_NUMBER
else
  if ! gcloud iam service-accounts describe "${SERVICE_ACCOUNT_ID}@${PROJECT_ID}.iam.gserviceaccount.com" --project "$PROJECT_ID" >/dev/null 2>&1; then
    run gcloud iam service-accounts create "$SERVICE_ACCOUNT_ID" --display-name="GitHub Actions deployer" --project "$PROJECT_ID"
  fi
  if ! gcloud iam workload-identity-pools describe "$POOL_ID" --location=global --project "$PROJECT_ID" >/dev/null 2>&1; then
    run gcloud iam workload-identity-pools create "$POOL_ID" --location=global --display-name="GitHub Actions" --project "$PROJECT_ID"
  fi
  if ! gcloud iam workload-identity-pools providers describe "$PROVIDER_ID" --workload-identity-pool="$POOL_ID" --location=global --project "$PROJECT_ID" >/dev/null 2>&1; then
    run gcloud iam workload-identity-pools providers create-oidc "$PROVIDER_ID" --location=global --workload-identity-pool="$POOL_ID" --display-name="GitHub OIDC" --issuer-uri=https://token.actions.githubusercontent.com --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" --attribute-condition="assertion.repository == '${GITHUB_REPOSITORY}'" --project "$PROJECT_ID"
  fi
  PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
fi

DEPLOYER="${SERVICE_ACCOUNT_ID}@${PROJECT_ID}.iam.gserviceaccount.com"
for role in roles/run.admin roles/cloudsql.client roles/artifactregistry.writer; do
  run gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:${DEPLOYER}" --role="$role" --quiet
done
run gcloud iam service-accounts add-iam-policy-binding "$RUN_SERVICE_ACCOUNT" --member="serviceAccount:${DEPLOYER}" --role=roles/iam.serviceAccountUser --project "$PROJECT_ID" --quiet
run gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER" --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL_ID}/attribute.repository/${GITHUB_REPOSITORY}" --role=roles/iam.workloadIdentityUser --project "$PROJECT_ID" --quiet
echo "WIF ready for ${GITHUB_REPOSITORY} in ${PROJECT_ID} (${REGION})."
