#!/usr/bin/env bash
set -euo pipefail

STAGE="dev"
REGION="${AWS_REGION:-eu-central-1}"
OVERWRITE=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --stage)
      STAGE="$2"
      shift 2
      ;;
    --region)
      REGION="$2"
      shift 2
      ;;
    --overwrite)
      OVERWRITE=true
      shift
      ;;
    *)
      echo "Usage: $0 [--stage dev|prod] [--region eu-central-1] [--overwrite]" >&2
      exit 1
      ;;
  esac
done

PREFIX="/new-serverless-stack/${STAGE}"
AUTH_PARAM="${PREFIX}/better-auth-secret"
ORIGIN_PARAM="${PREFIX}/origin-verify-secret"

seed_param() {
  local name="$1"
  local value="$2"

  if ! $OVERWRITE && aws ssm get-parameter --name "$name" --region "$REGION" >/dev/null 2>&1; then
    echo "SSM parameter already exists (skipping, use --overwrite to rotate): $name"
    return 0
  fi

  local args=(
    ssm put-parameter
    --name "$name"
    --type SecureString
    --tier Standard
    --value "$value"
    --region "$REGION"
  )
  if $OVERWRITE; then
    args+=(--overwrite)
  fi

  aws "${args[@]}" >/dev/null
  echo "Seeded SSM SecureString (Standard tier): $name"
}

AUTH_SECRET="$(openssl rand -base64 32)"
ORIGIN_SECRET="$(openssl rand -hex 32)"

seed_param "$AUTH_PARAM" "$AUTH_SECRET"
seed_param "$ORIGIN_PARAM" "$ORIGIN_SECRET"
echo "Done seeding SSM parameters for stage=${STAGE} in region=${REGION}."
