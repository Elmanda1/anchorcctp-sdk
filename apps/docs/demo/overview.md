# Demo overview

For wallet integrators: a working reference you can copy.

`apps/demo` pairs a Freighter connected deposit UI with Vercel server functions. It covers the full lifecycle including trustline missing, attestation timeout, and replay states. It never publishes to npm.

Run the portal, event server, and docs site together:

```bash
npm run dev:demo
```

The portal serves on port 5173, the event server on port 3001, and this docs site on port 5174. The portal navbar links to `/docs/` in production and to `http://localhost:5174/docs/` in development.

Use the demo to confirm UX copy, error display, and balance refresh behavior, then implement the same `receive()` calls in your app. See [Freighter](./freighter) for wallet wiring and [Vercel API](./vercel-api) for routes.

Next: [Freighter](./freighter) if you sign in the browser.
