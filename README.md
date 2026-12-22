# AI Sales Agent Africa

A multi-tenant platform that gives a business its own AI customer service and sales agent on its website, WhatsApp, Messenger, Instagram, Telegram and email. The agent answers from information the business has approved, captures leads, drafts orders and quotations, and hands over to staff.

Design, database, API and roadmap: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Run it locally

You need Node 22+ and PostgreSQL 15+ with the [pgvector](https://github.com/pgvector/pgvector) extension. The database user must be allowed to create the extension and a role.

```bash
npm install
cp .env.example .env        # fill in the "Required" block
npm run db:migrate          # tables, row-level security, search indexes
npm run db:seed             # plans, prices and AI models
npm run dev                 # http://localhost:3000
```

Without an AI key, set `AI_OFFLINE_MODE=true` and `RUN_WORKER_IN_PROCESS=true`. Replies then come from a small rule-based stand-in, which is enough to try every screen. It is never used when a real provider is configured.

| Command | What it does |
|---|---|
| `npm run db:demo` | Adds one workspace labelled as a demo, with sample data, and prints its sign-in |
| `npm run admin:grant -- you@example.com` | Makes a registered user a platform administrator (`/admin`) |
| `npm run worker` | Runs background jobs as a separate process |
| `npm test` | Unit and integration tests (needs `TEST_DATABASE_URL`, migrated) |
| `npm run build && npm run test:e2e` | Browser tests against a production build (needs an empty `E2E_DATABASE_URL`) |

Use `npm run db:migrate`, not `prisma migrate dev`: the search column and security policies are raw SQL, and `migrate dev` would report them as drift. Create new migrations with `prisma migrate diff`.

## Go live

### Settings

Every variable is explained in [.env.example](.env.example).

| Needed for | Variables |
|---|---|
| Starting at all | `DATABASE_URL`, `APP_URL`, `AUTH_SECRET`, `APP_ENCRYPTION_KEY` |
| Email verification, password resets, invitations | `SMTP_URL`, `MAIL_FROM` |
| AI replies | at least one of `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` |
| Search by meaning | `OPENAI_API_KEY` or `GEMINI_API_KEY` (otherwise keyword search only) |
| Google sign-in | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`; redirect URI `<APP_URL>/api/auth/callback/google` |
| Uploads on more than one server | `STORAGE_DRIVER=s3` and the `S3_*` values |
| Charging customers | keys for Stripe, Paystack or Flutterwave |

Keep a copy of `APP_ENCRYPTION_KEY` somewhere safe. Channel credentials cannot be decrypted without it.

### One server, with Docker

```bash
cp .env.example .env        # fill in, and add POSTGRES_PASSWORD=...
docker compose up -d --build
docker compose exec web npm run admin:grant -- you@example.com
```

This starts PostgreSQL, applies migrations, and runs the web server on `127.0.0.1:3000` plus a worker. Put a TLS proxy in front. It must set `X-Real-IP` to the visitor's address, because rate limits depend on it:

```nginx
location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-Proto $scheme;
  client_max_body_size 40m;
}
```

### Vercel

Use a hosted PostgreSQL with pgvector, set `STORAGE_DRIVER=s3` and `CRON_SECRET`, and run `npm run db:migrate && npm run db:seed` against the database. `vercel.json` runs background jobs every minute, which needs a plan that allows per-minute cron. Vercel also limits request size to a few megabytes, so large document uploads need the Docker route.

### Before the first paying customer

1. In **Admin → Plans & pricing**, set local prices. Only US dollar prices are created for you.
2. In **Admin → AI & integrations**, check model names and prices against your provider accounts. Cost reports use these numbers.
3. On the same page, set the monthly AI cost limit per business. It starts at no limit.
4. Publish terms and a privacy policy that fit the countries you serve. They are not included.
5. Set up database backups (see the architecture document) and try a restore.

## Connect channels

Businesses connect their own accounts under **Channels**, which shows the exact webhook address to use.

- **Website**: one script tag from the agent's page.
- **WhatsApp, Messenger, Instagram**: create an app at developers.facebook.com, then set `META_APP_SECRET` and a `META_VERIFY_TOKEN` you choose. Webhook: `<APP_URL>/api/webhooks/meta`. Only Meta's official API is used. More than 24 hours after a customer's last message, WhatsApp accepts approved templates only.
- **Telegram**: paste the token from @BotFather. The webhook is registered for you.
- **Email**: replies go out over SMTP. Incoming mail needs a small relay from your mail provider that posts signed JSON; the format is in the architecture document.

## Payments

A provider appears at checkout only when its keys are set and it supports the invoice currency.

| Provider | Webhook | Renews automatically |
|---|---|---|
| Stripe | `/api/webhooks/payments/stripe` | Yes, saved card |
| Paystack | `/api/webhooks/payments/paystack` | Yes, reusable cards |
| Flutterwave (including mobile money) | `/api/webhooks/payments/flutterwave` | No, customers pay each invoice |

Your provider account decides which countries, currencies and mobile networks actually work.
