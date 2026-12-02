# Jharkhand Bihar Scale

The JBS storefront has 48 starter models across 12 weighing-equipment categories. Customers can filter by use and capacity, request a quote, or order a priced scale with cash on delivery. Each starter model has a locally hosted generated product image that staff can replace.

## Run the shop on your Mac

Use Node.js 22.13 or newer. From the JBS folder, run `npm start` and open [the shop](http://127.0.0.1:3000). Run `npm test` to exercise checkout retries, fulfilment, reviews and concurrent browsing in a separate temporary database.

Development mode saves products, enquiries, orders and reviews in `.data/jbs.sqlite` when the server secret is empty. The preview listens on loopback and opens the staff dashboard without a login. Use sample delivery details here. Preview products include estimated prices for testing the cart.

## Connect the live store to Supabase

1. Open the intended Supabase project's SQL editor and run [db/setup.sql](db/setup.sql). This sets up products, staff, enquiries, orders, reviews and the transactional COD checkout function. Enable the project's Data API for the public schema.
2. In the server's private `.env` or your hosting provider's secret settings, set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY` from that same project. Only the first two settings are public. Keep the secret on the server. The example in [.env.example](.env.example) lists the supported settings.
3. Create a staff account in Supabase Auth. Add its user ID to the staff table from the SQL editor with `insert into public.staff (user_id) values ('USER_UUID') on conflict do nothing;`.
4. Restart the server. With all three settings supplied, the app uses Supabase for shared records. Missing starter products are inserted as drafts. Existing records are preserved. SQLite preview data stays on the Mac.
5. In the staff dashboard, set the actual selling price, mark it confirmed and publish each model available for COD. Published estimate and quote-only items accept enquiries. Customers pay the displayed rupee total on delivery. The current checkout adds no separate shipping charge. Staff should account for delivery costs when confirming the price.

## Orders and reviews

A guest cart stays in the shopper's browser. At checkout the server validates the products and current prices and saves an order with an unguessable reference. Retrying the same checkout after a lost response returns the same order. The shopper can use **Track your order** to see the receipt and fulfilment status.

The staff dashboard shows delivery details and lets staff advance an order through confirmation, dispatch and delivery. After delivery, the buyer can open a purchased product and use the private reference to leave one rating and written review per product per order. Other shoppers see the public display name, review and product rating. Delivery details and order references stay private.

## Hosting and traffic

Use `NODE_ENV=production` on each Node instance and point every instance to the same Supabase project. Production startup requires complete database settings. Set `HOST` and `PORT` for the hosting platform. Put the instances behind an HTTPS load balancer that preserves the request Host header. Use a CDN for product images and the public catalogue. The catalogue can be cached for five seconds and product images carry ETags. Private receipts, checkout and staff responses carry `no-store`.

For a reverse proxy, configure it to overwrite `X-Real-IP` with the actual client IP and allow only the proxy to reach the origin. Set `TRUSTED_PROXY_IPS` to the comma-separated socket IP addresses of those proxies. The app's request limits are per instance. Apply shared write limits at the edge for multi-instance deployments.

The test suite checks a short local burst of 500 catalogue and photo requests with 100 in flight. Measure sustained browsing and checkout on staging with the intended database size, instance count and traffic target before choosing production capacity.
