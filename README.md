# -first-web
Tourism company site and admin tools.

## Cloudflare deployment

The static site and Worker are served from `public/`; D1 stores tours, inquiries, and reviews, and R2 stores uploaded tour photos. The Worker handles `/admin/*`, `/login`, and `/api/*` on `nileandsea.site`.

1. Add `nileandsea.site` to a Cloudflare account and update the domain's nameservers at its registrar to the Cloudflare nameservers. After activation, make sure the root DNS record is proxied (orange cloud); the account must have an active zone before the Worker route can be deployed.
2. Install Node.js, then run `npx wrangler login`.
3. Create the database with `npx wrangler d1 create nile-sea-journeys` and replace the placeholder `database_id` in `wrangler.toml` with the returned ID.
4. Create the image bucket with `npx wrangler r2 bucket create nile-and-sea-journeys-photos`.
5. Apply the schema and deploy:

   ```sh
   npx wrangler d1 migrations apply nile-sea-journeys --remote
   npx wrangler secret put ADMIN_PASS
   npx wrangler deploy
   ```

Use a unique admin password of at least 12 characters. `ADMIN_USER` defaults to `admin`. The Wrangler route sends the full domain to Cloudflare, where Worker static assets serve the site while the D1/R2-backed endpoints handle updates. This is intended to stay within Cloudflare's free quotas; check the current limits and billing settings in your account. Keep the GitHub repository as the source for future deployments.

The admin pages are `/admin` (inquiries) and `/admin/tours` (tour editor). Unauthenticated visitors are redirected to `/login?returnUrl=/admin`; login uses an HTTP-only, same-origin cookie. Public API endpoints remain on `/api/*`.
