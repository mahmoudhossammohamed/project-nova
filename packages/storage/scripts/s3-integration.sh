#!/usr/bin/env bash
# Runs the optional S3 integration test against a real S3-compatible server (SeaweedFS/MinIO/…).
# Required: NOVA_S3_TEST_ENDPOINT, NOVA_S3_TEST_ACCESS_KEY, NOVA_S3_TEST_SECRET_KEY
# Optional: NOVA_S3_TEST_REGION (default us-east-1). A unique bucket is created and removed per run.
set -euo pipefail
: "${NOVA_S3_TEST_ENDPOINT:?set NOVA_S3_TEST_ENDPOINT, e.g. http://localhost:59101}"
: "${NOVA_S3_TEST_ACCESS_KEY:?set NOVA_S3_TEST_ACCESS_KEY}"
: "${NOVA_S3_TEST_SECRET_KEY:?set NOVA_S3_TEST_SECRET_KEY}"
cd "$(dirname "$0")/.."
npx tsc -p tsconfig.json
exec node --test dist/__tests__/s3.integration.test.js
