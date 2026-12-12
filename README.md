# AniStream — Premium Anime Streaming

A modern, ultra-smooth anime streaming web application inspired by high-end video streaming interfaces. Built with React 19, TypeScript, Tailwind CSS, real-time AniKotoAPI catalog integration, and crowd-verified AniSkip intro/outro timing.

Fully optimized for static hosting on **GitHub Pages**.

---

## 🌟 Key Features

### 1. Smart Player Toolbar
Located directly under the video player:
- **Auto Skip Intro**: Checks verified opening intervals from the AniSkip database using MAL IDs. Never guesses timestamps. Displays an informative alert when intro timing is not available.
- **Auto Skip Outro**: Automatically detects and manages ending credits using verified timestamps.
- **Auto Next**: Displays a 5-second countdown with a "Cancel" and "Play Now" action before transitioning to the next episode.
- **Non-Reloading Light Mode**: Seamlessly switches the viewing room appearance between charcoal dark and soft light without reloading the player iframe or interrupting playback.

### 2. Player & Mirror Server System
- Uses native embed players supplied by valid streaming APIs.
- Supports **Server 2 (MegaPlay Primary)**, **Server 1 (Mirror)**, and **Server 3 (Backup)**.
- **Auto Server Mode**: Detects stream stalls and auto-fails over to alternate mirrors without reload loops.
- **SUB & DUB Selector**: Toggle between Japanese audio with subtitles and English dubbing where available.

### 3. AniKotoAPI Catalog
- **Home**: Spotlight Featured banner, Trending Now, Top Rated & Popular, Recently Updated, and Latest Episodes.
- **Explore**: Instant search across titles and synonyms, genre filtering tabs, and sorting options (Score, Title, Episode count).
- **Anime Detail**: Complete synopsis, studio/source info, airing status, rating, and interactive episode selector.
- **Bookmarks**: Stored in `localStorage` with episode watch progress and instant resume.

---

## 🚀 Publishing to GitHub Pages

AniStream uses relative asset paths (`./`) and hash-based routing (`#/explore`, `#/watch/9027/1`). This means your app will work out of the box on any GitHub Pages subfolder (e.g. `https://<username>.github.io/<repo-name>/`) without 404 refresh errors.

### Mobile-Friendly Publishing Steps (Using GitHub Mobile or Mobile Browser):

1. **Push your repository to GitHub**:
   Ensure all files are committed to your default branch (e.g., `main`).

2. **Enable GitHub Pages**:
   - Open your repository on GitHub.
   - Tap **Settings** (gear icon) → **Pages** (under Code and automation).
   - Under **Build and deployment**:
     - Select **Source**: `GitHub Actions`.

3. **Deploy via GitHub Action**:
   Create a file at `.github/workflows/deploy.yml` with the following contents:

```yaml
name: Deploy to GitHub Pages

on:
  push:
    branches: [ main ]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: "pages"
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout
        uses: actions/checkout@v4

      - name: Setup Node
        uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm

      - name: Install dependencies
        run: npm ci

      - name: Build with relative base path
        run: npm run build
        env:
          VITE_BASE_PATH: ./${{ github.event.repository.name }}/

      - name: Upload artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: ./dist

  deploy:
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    needs: build
    steps:
      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
```

### Local Build & Preview:
```bash
# Install dependencies
npm install

# Run development server
npm run dev

# Build for GitHub Pages
npm run build

# Preview production build locally
npm run preview
```

---

## 🛡️ Upstream API, CORS Architecture & Backend Proxy

### The Browser CORS Limitation
The upstream **AniKotoAPI** (`https://anikotoapi.site`) is hosted behind Cloudflare. While its REST endpoints return valid JSON, the upstream web server **does not include CORS headers** (`Access-Control-Allow-Origin: *`).

As explicitly noted in AniKotoAPI's official documentation:
> *"Intended Use: Designed for backend/server-side applications (to cache or store data before serving it to front-end users). Calling this from every visitor's browser can hit 429 quickly."*

When a web browser (on `localhost`, AI Studio preview, or GitHub Pages) attempts to call `fetch('https://anikotoapi.site/recent-anime')` directly, modern browser security blocks the response with a `TypeError: Failed to fetch`.

### Solutions Implemented in AniStream:

1. **Development & Node Environment**:
   - The Vite dev server is configured with a built-in reverse proxy at `/api/anikoto` (`vite.config.ts`), which relays requests to `https://anikotoapi.site` server-side where CORS does not apply.
   
2. **Static GitHub Pages Deployment**:
   - Because GitHub Pages is purely static and cannot run a Node server process, AniStream includes an in-app **API & CORS Diagnostics** modal (accessible via the error card or footer link).
   - Users can configure their own free backend endpoint (e.g., a Cloudflare Worker or Vercel serverless function) in the UI, and AniStream persists this locally.

#### Free Cloudflare Worker Proxy (1-Minute Setup):
If deploying frontend-only to GitHub Pages without a Node server:
1. Log in to [Cloudflare Dashboard](https://dash.cloudflare.com) → **Workers & Pages** → **Create application**.
2. Paste the following script:
```javascript
export default {
  async fetch(request) {
    const url = new URL(request.url);
    const targetUrl = 'https://anikotoapi.site' + url.pathname + url.search;
    
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': '*',
        },
      });
    }

    const response = await fetch(targetUrl, {
      headers: { 'Accept': 'application/json' },
    });
    
    const newHeaders = new Headers(response.headers);
    newHeaders.set('Access-Control-Allow-Origin', '*');
    newHeaders.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: newHeaders,
    });
  }
};
```
3. Deploy and paste your Worker URL (e.g. `https://my-proxy.workers.dev`) into AniStream's **API Diagnostics** dialog.

