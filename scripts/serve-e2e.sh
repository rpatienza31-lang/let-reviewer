#!/usr/bin/env bash
# Stop any running Next server on :3000, build, and start the production server in the background.
set -euo pipefail
cd "$(dirname "$0")/.."
pkill -f next-server 2>/dev/null || true
for _ in $(seq 20); do curl -s -o /dev/null http://localhost:3000/ || break; sleep 0.5; done
npx next build > /var/tmp/build.log 2>&1 || { tail -30 /var/tmp/build.log; exit 1; }
# Payments go to the local mock (e2e/mock-paymongo.cjs), never to PayMongo or Resend.
export PAYMONGO_SECRET_KEY=sk_test_mock PAYMONGO_WEBHOOK_SECRET=whsk_test_mock PAYMONGO_API_BASE=http://localhost:4010
export RESEND_API_KEY=re_mock RECEIPT_FROM_EMAIL="LET Reviewer <receipts@example.com>" RESEND_API_BASE=http://localhost:4010
export PAYMENT_ALERT_EMAIL=owner@example.com
nohup npx next start -p 3000 > /var/tmp/next.log 2>&1 &
for _ in $(seq 40); do curl -s -o /dev/null http://localhost:3000/ && break; sleep 0.5; done
grep -q EADDRINUSE /var/tmp/next.log && { echo "port 3000 busy"; exit 1; }
echo "serving on :3000"
