# Namaste Skate

Namaste Skate is a browser-based skateboarding game set on real Bengaluru streets. It combines Mappls World maps, place search and route directions with a Three.js skating scene. Choose a preset course or search for a route, ride in 3D, and try to beat your best time. A 2D map view and game settings are also available.

## Requirements

- Node.js 20 or newer (npm is included)
- A Mappls World **publishable** API key (`mpk_...`) for map, search and routing features

Do not put a secret Mappls key (`msk_...`) in this frontend app. Browser applications cannot keep secret keys private; the app rejects secret keys.

## Run locally

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (usually `http://localhost:5173`). The app can prompt for a publishable key in its setup dialog. A key entered there is stored in browser local storage.

To load the key from a local environment file instead, copy `.env.example` to `.env.local` and set the values:

```dotenv
VITE_MAPPLS_API_KEY=mpk_your_publishable_key
VITE_MAPPLS_API_BASE=https://api.mappls.world
```

Restart the dev server after changing environment values. Vite exposes `VITE_` variables to browser code, so only use a publishable key. Keep `.env.local` private and never commit it.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server. |
| `npm run build` | Type-check and create the production build in `dist/`. |
| `npm run preview` | Serve the production build locally for a preview. |
| `npm test` | Run the Vitest test suite once. |

## Gameplay

- Pick one of the built-in Bengaluru routes or use place search to set a route.
- Skate the route in the 3D view; switch to the 2D map when you want a conventional map view.
- Use the on-screen controls and settings to adjust the skating experience. The interface includes route progress, race timing, sound controls and saved best scores.
- Allow browser audio when prompted if you want sound effects.

## Project layout

```text
src/
  App.tsx                 Main game and application state
  components/             Map, skating scene and dialogs
  lib/                    Mappls integration, track and sound helpers
  types/                  Shared application types
public/
  models/                 3D game assets
  sfx/                    Sound effects
```

## Deployment

Build with `npm run build` and deploy the generated `dist/` directory to a static hosting provider. Configure `VITE_MAPPLS_API_KEY` and (if needed) `VITE_MAPPLS_API_BASE` in that provider's build environment, then rebuild. Use a publishable key with the appropriate Mappls World permissions and restrict it to your deployed origins in the Mappls World Console where available.

## Troubleshooting

- **401 or authorization errors:** check that the key is a valid publishable `mpk_...` key and that it has access to the required Mappls World APIs.
- **No route or search results:** check the API key, network connection and configured API base URL.
- **No sound:** check the browser's site audio permissions and interact with the page first; browsers may defer audio until a user gesture.

