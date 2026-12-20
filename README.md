# -first-web
tourism company

## Deploy with Render

Create a Render Blueprint from this repository and branch `main`, then set `ADMIN_PASS` to a unique password of at least 12 characters. The Blueprint uses a Starter web service and a persistent disk for tour content, inquiries, and uploaded images.

After the web service is live, add `nileandsea.site` as a custom domain in its Render settings and update the domain's DNS records to the values Render provides. Keep GitHub Pages serving the site until Render is live and the DNS change has propagated.

The admin pages are available at `/admin` (inquiries) and `/admin/tours` (tour editor). Unauthenticated visitors are sent to `/login?returnUrl=/admin`; a same-origin, HTTP-only cookie keeps the admin session. Both pages require the configured `ADMIN_USER` and `ADMIN_PASS`.
