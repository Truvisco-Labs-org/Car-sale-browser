# Car Sale Browser

A local web app to fetch car inventory from dealerships near you and filter for the car you want.

- Enter a ZIP code and a distance to search around you.
- Filter by make, model, body style, fuel, condition (new, used, certified), year, price and max mileage.
- Sort by newest listing, price or mileage. Results link to the dealer's own listing page and CARFAX.

## Run it

Needs Node.js 18 or newer. No packages to install.

```sh
cp .env.example .env      # optional: add your Auto.dev API key here
npm start                 # or: node server.mjs
```

Open <http://127.0.0.1:3000>.

## Live data vs demo data

The server reads `AUTO_DEV_KEY` from `.env`.

- **Key set:** the server searches live U.S. dealer inventory through the Auto.dev Vehicle Listings API.
- **No key:** the app runs on built-in sample listings so you can try the UX. These are not real cars.

Get a free Auto.dev key (1,000 calls a month, no card): <https://www.auto.dev/signin?redirectUrl=%2Fonboarding>

Each search uses 1 API call. The server caches each search for 10 minutes, so repeated filters and page views do not spend more calls. Each page shows up to 20 cars (the Free plan limit).

## Files

- `server.mjs` — local server: serves `public/` and proxies `/api/inventory` to Auto.dev (or demo data).
- `public/index.html` — page layout.
- `public/styles.css` — styles.
- `public/app.js` — filters, search, results, pagination, URL state.
- `.env.example` — environment settings.

## API routes

- `GET /api/inventory?zip=33132&radius=50&make=Toyota&model=Camry&condition=used&priceMax=30000&milesMax=60000&sort=price_asc&page=1` — search listings.
- `GET /api/status` — returns `{ "mode": "live" }` or `{ "mode": "demo" }`.
