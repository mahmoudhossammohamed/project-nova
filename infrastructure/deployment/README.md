# Deployment assets

Everything here supports [`docker-compose.prod.yml`](../../docker-compose.prod.yml). The walkthrough lives in
[`docs/DEPLOYMENT.md`](../../docs/DEPLOYMENT.md).

| File                            | Purpose                                                                          |
| ------------------------------- | -------------------------------------------------------------------------------- |
| `Caddyfile`                     | TLS reverse proxy: API (+WebSocket), admin, security headers, body-size limit    |
| `backup-postgres.sh`            | `pg_dump -Fc` + checksum + retention + optional off-site hook                    |
| `restore-postgres.sh`           | Restore a dump into a database (guards against accidental overwrite)             |
| `restore-drill.sh`              | Restore the newest dump into a scratch database, verify it, drop it              |
| `lib.sh`                        | Shared helpers (compose mode vs direct libpq mode)                               |
| `object-storage/s3-*.json`      | Lifecycle, CORS, IAM and bucket policy examples (replace the `REPLACE_*` values) |
| `object-storage/CDN.md`         | CloudFront / Cloudflare model for media delivery, HLS cache headers              |
| `../monitoring/`                | Prometheus scrape config, alert rules, Grafana dashboard                         |
| `../monitoring/LOG_SHIPPING.md` | Structured log collection                                                        |

Apply the S3 documents with the AWS CLI:

```bash
aws s3api put-bucket-lifecycle-configuration --bucket "$BUCKET" --lifecycle-configuration file://object-storage/s3-lifecycle.json
aws s3api put-bucket-cors --bucket "$BUCKET" --cors-configuration file://object-storage/s3-cors.json
aws s3api put-bucket-policy --bucket "$BUCKET" --policy file://object-storage/s3-bucket-policy.json
aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=false,RestrictPublicBuckets=false
```

These JSON files were validated as JSON only; they were not applied to a real AWS account in this repository.
