# Import the approved example catalog

MongoDB Atlas is the production database. The application already uses Mongoose,
embedded menus and multi-document transactions. Keep development/test MongoDB on
loopback; do not replace those isolated connections with Atlas.

The reset command `npm run seed` is local/test only. Never use it on production.
`npm run catalog:import` is a separate, insert-only importer for the approved
website snapshot. It does not create accounts, change passwords, import fake
reviews, delete records or overwrite existing stalls/menus. Existing names and
IDs are preserved. Stable ObjectIds and a transaction make retries/concurrent
imports safe. Fictional ratings start at zero. New examples start closed until
their vendor configures real pickup details and opens them.

## Before the production import

1. Restore Atlas and Render access and inspect the existing database. Identify
   the authoritative database before copying anything. A local demo backup is
   not evidence that a previous hosted database was preserved.
2. Back up the authoritative database with `mongodump --archive --gzip`, and
   restore it to an isolated temporary database to verify data and indexes.
   Keep the backup private. Never pass secrets in shell history or commit them.
3. Configure `MONGODB_URI` and `MONGODB_DATABASE` in private `.env.production` and
   Render. Keep production secrets out of `.env.local` and `.env.test`.
4. Select an existing approved vendor account. The importer requires its real
   ObjectId and never provisions a shared-password vendor/admin account.
5. Confirm that the generated images are public HTTPS assets on the canonical
   site. Do not point stored media at an expiring deployment or localhost.

From the backend checkout, build and inspect a dry run:

```powershell
npm run build
npm run catalog:import -- --production --catalog '../web/src/preview/catalog.json' --vendor-id '<existing-vendor-objectid>' --media-origin 'https://e-hatid-ochre.vercel.app' --expected-target 'cluster0.oxagbcf.mongodb.net/rider_app'
```

Use the actual configured database name in `--expected-target`. The CLI checks
that it matches the configured host/database before connecting. The snapshot
path refers to the sibling web checkout; it is an input file, not a runtime
dependency of the deployed backend.

After reviewing the dry run, add `--apply --backup-file '<verified-private-backup.archive.gz>'
--receipt-dir '<private-backup-directory>'`. The backup must already exist and be
verified against this same target. The CLI records its checksum and the planned
inserted IDs before the transaction. It streams the archive checksum rather than
loading a large backup into memory. Retain the receipt for reconciliation if the
connection/process stops after commit; reruns preserve existing records.

## Go live

Preserve all existing hosted users, orders and relationships during any cluster
move. Do not upload local shared-password demo accounts as production accounts.
Only remove stale connection configuration after the new connection and backups
are verified. There is no second database engine to uninstall from this backend.

Verify `/api/health/ready`, catalog reads, account flows, vendor ownership,
checkout quotes and the geo service. Vendors must confirm pickup details before
opening imported examples. Then set Vercel production `VITE_PREVIEW_MODE=false`
and redeploy. Keep the standalone sample preview available separately.

Local verification: `npm test` and `npm run test:catalog-local`. The latter uses
only a newly created, randomly named loopback database and checks preservation,
approved ownership, idempotency and concurrent imports. It deletes only that
temporary database after the check.
