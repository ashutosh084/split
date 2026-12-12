# Minimal Installable PWA (Tier 1) Specification

> **Status**: Spec — Ready for Implementation  
> **Date**: 2026-10-14  
> **Scope**: Frontend Only (`frontend/public/`, `frontend/src/app/layout.tsx`)  
> **Target**: Standalone App Installation on Mobile (iOS / Android) and Desktop (Windows / macOS / ChromeOS)  

---

## Table of Contents

1. [Overview & Objectives](#1-overview--objectives)
2. [Design Decisions & Rationale](#2-design-decisions--rationale)
3. [Browser Installability Criteria](#3-browser-installability-criteria)
4. [Web App Manifest Specification](#4-web-app-manifest-specification)
5. [Pass-Through Service Worker Architecture](#5-pass-through-service-worker-architecture)
6. [Tactical App Icons & Visual Assets](#6-tactical-app-icons--visual-assets)
7. [iOS / Safari WebKit Integration](#7-ios--safari-webkit-integration)
8. [Frontend Code Implementation](#8-frontend-code-implementation)
9. [Test & Verification Plan](#9-test--verification-plan)
10. [Files Changed Summary](#10-files-changed-summary)

---

## 1. Overview & Objectives

This specification defines the minimal changes required to transform **Split** into an **installable Progressive Web App (PWA)** without introducing complex caching, offline queues, or external dependencies.

### Primary Goals
* **Browser Installability**: Enable "Install App" prompts in Chromium browsers (Chrome, Edge, Android, Brave, Samsung Internet).
* **Home Screen Support**: Enable native-like "Add to Home Screen" on iOS Safari with custom icon, splash screen, and standalone window mode.
* **Desktop App Window**: Allow running Split as a standalone desktop application on Windows, macOS, and Linux without the browser URL bar, tabs, or bookmarks bar.
* **Zero Caching Risk**: Avoid aggressive caching or client-side Service Worker proxies that could introduce stale JavaScript chunks, cache invalidation bugs, or session desync.
* **Zero Backend Changes**: 100% frontend static export compatible. No changes to Cloudflare Workers or D1 database.

---

## 2. Design Decisions & Rationale

### 2.1 Why Tier 1 Only (No Offline Mutation Queue)
A full offline expense queue (Tier 3) requires IndexedDB outboxes, conflict resolution, background sync handlers, and optimistic balance adjustments. For Split's current operational phase, users interact with the app when connected to the internet. Tier 1 gives the user 90% of native app benefits (launcher icon, splash screen, fullscreen standalone window, safe-area immersion) with 10% of the complexity and **zero maintenance burden**.

### 2.2 Why a Pass-Through Service Worker
Chromium-based browsers enforce strict PWA installability requirements:
1. Valid Web App Manifest.
2. HTTPS delivery.
3. **A registered Service Worker containing a `fetch` event handler.**

However, using third-party Service Worker generators (like `next-pwa` or complex Workbox setups) with Next.js 14 `output: 'export'` often leads to:
* Stale JavaScript chunk caches after new deployments (e.g., chunk 404 errors when HTML refers to newly hashed chunk names).
* Hydration cache mismatches.
* Intercepted API calls dropping auth credentials or cookies.

**Decision**: Implement a clean, native **pass-through Service Worker** (`public/sw.js`). It registers a `fetch` handler to satisfy browser installation criteria, immediately activates via `skipWaiting()` and `clients.claim()`, but passes all HTTP requests straight to the network:
```javascript
self.addEventListener('fetch', (event) => {
  event.respondWith(fetch(event.request));
});
```
This guarantees **instant installability** while ensuring the application always loads fresh assets and connects directly to the Cloudflare Worker API.

### 2.3 Tactical Terminal Design Fidelity
The icons, splash screen, and status bar adhere strictly to the Split design system:
* Background Color: Dark terminal `#070b07`
* Accent Color: Neon tactical green `#00ff88`
* Monochrome icon typography: `[ S ]` or `[ SPLIT ]` in monospace

---

## 3. Browser Installability Criteria

For browsers to recognize Split as installable and display the install prompt:

| Browser / OS | Requirement | How It Is Satisfied |
| :--- | :--- | :--- |
| **Chrome / Edge (Android & Desktop)** | HTTPS, manifest with `name`, `icons` (≥ 192px), `start_url`, `display: standalone`, and an active Service Worker with `fetch` listener. | `manifest.webmanifest`, `public/icons/`, and `public/sw.js`. |
| **Safari (iOS / iPadOS)** | Manifest with `name`, `icons`, and iOS-specific `<meta>` tags (`apple-mobile-web-app-capable`, `apple-touch-icon`). | Apple meta tags in `layout.tsx` + `apple-touch-icon.png`. |
| **Firefox (Android)** | Manifest with `name`, `icons`, and `display: standalone`. | Manifest satisfies all requirements. |

---

## 4. Web App Manifest Specification

File path: [`frontend/public/manifest.webmanifest`](file:///D:/projects/split_ws/frontend/public/manifest.webmanifest)

```json
{
  "$schema": "https://json.schemastore.org/web-manifest-combined.json",
  "name": "Split — Expense Manager",
  "short_name": "Split",
  "description": "Tactical expense manager for tracking shared expenses, balances, and group splits.",
  "start_url": "/",
  "id": "/",
  "display": "standalone",
  "orientation": "portrait-primary",
  "background_color": "#070b07",
  "theme_color": "#070b07",
  "categories": ["finance", "utilities", "productivity"],
  "icons": [
    {
      "src": "/icons/icon-192.png",
      "sizes": "192x192",
      "type": "image/png",
      "purpose": "any"
    },
    {
      "src": "/icons/icon-512.png",
      "sizes": "512x512",
      "type": "image/png",
      "purpose": "any"
    },
    {
      "src": "/icons/icon-maskable-512.png",
      "sizes": "512x512",
      "type": "image/png",
      "purpose": "maskable"
    }
  ]
}
```

---

## 5. Pass-Through Service Worker Architecture

File path: [`frontend/public/sw.js`](file:///D:/projects/split_ws/frontend/public/sw.js)

```javascript
// Split — Minimal Pass-Through Service Worker (PWA Installability)
const SW_VERSION = 'v1.0.0';

self.addEventListener('install', (event) => {
  // Activate immediately without waiting for existing clients to close
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  // Claim active clients immediately
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  // Direct pass-through to network to ensure fresh data and zero stale chunk issues
  event.respondWith(fetch(event.request));
});
```

---

## 6. Tactical App Icons & Visual Assets

All icons will be generated and stored in `frontend/public/icons/`:

| File | Resolution | Format | Purpose |
| :--- | :---: | :---: | :--- |
| `icon-192.png` | 192 × 192 | PNG | Android launcher icon, Chrome install modal |
| `icon-512.png` | 512 × 512 | PNG | High-DPI screens, desktop splash screen, PWA store preview |
| `icon-maskable-512.png` | 512 × 512 | PNG | Android adaptive icon with 10% safe margin |
| `apple-touch-icon.png` | 180 × 180 | PNG | iOS Safari home screen bookmark |

### Icon Design Concept
* **Canvas**: Rounded square with `#070b07` deep dark background.
* **Border**: Tactical 2px `#1c3320` border.
* **Graphic**: Sharp bracketed logo `[ S ]` in high-contrast `#00ff88` terminal monospace, with a subtle sub-label `SPLIT`.

---

## 7. iOS / Safari WebKit Integration

iOS Safari requires explicit meta tags in the document `<head>` to support full standalone mode.

In [`frontend/src/app/layout.tsx`](file:///D:/projects/split_ws/frontend/src/app/layout.tsx):

```tsx
export const metadata: Metadata = {
  title: "Split — Expense Manager",
  description: "Split expenses with friends, effortlessly.",
  manifest: "/manifest.webmanifest",
  themeColor: "#070b07",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Split",
  },
  icons: {
    icon: "/favicon.ico",
    apple: "/icons/apple-touch-icon.png",
  },
};
```

And in the viewport configuration:
```tsx
export const viewport: Viewport = {
  themeColor: "#070b07",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover", // Supports iPhone display notch and home indicator bar
};
```

---

## 8. Frontend Code Implementation

### 8.1 Service Worker Registration
In [`frontend/src/app/layout.tsx`](file:///D:/projects/split_ws/frontend/src/app/layout.tsx), add a small inline script or client hook to register the Service Worker:

```tsx
// Inside RootLayout or a dedicated client component (e.g., PwaRegister.tsx):
if (typeof window !== "undefined" && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((err) => {
      console.warn("[PWA] Service Worker registration failed:", err);
    });
  });
}
```

---

## 9. Test & Verification Plan

| # | Test Case | Target Device / Browser | Expected Result |
| :- | :--- | :--- | :--- |
| 1 | **Manifest Validation** | Chrome DevTools (Application > Manifest) | Manifest loads without warnings; identity, colors, and icons recognized. |
| 2 | **Service Worker Active** | Chrome DevTools (Application > Service Workers) | `/sw.js` shows `Status: activated and running`. |
| 3 | **Chromium Desktop Install Prompt** | Chrome / Edge on desktop | Install icon (`⊕`) appears in the browser omnibox; clicking installs a standalone window. |
| 4 | **Android Install Banner** | Chrome on Android | "Add Split to Home screen" or "Install App" prompt appears; app installs to home screen. |
| 5 | **iOS Safari Home Screen** | Safari on iPhone | "Share" → "Add to Home Screen" uses `apple-touch-icon.png`; launching opens in fullscreen without browser bars. |
| 6 | **Zero Stale Cache / Regression** | All browsers | Login, Google OAuth, creating expenses, and bill scanning continue to work directly with the Cloudflare Worker API. |

---

## 10. Files Changed Summary

| File | Action | Description |
| :--- | :--- | :--- |
| `frontend/public/manifest.webmanifest` | **New** | Web App Manifest with app metadata, standalone display mode, and icon paths (~25 lines). |
| `frontend/public/sw.js` | **New** | Pass-through Service Worker satisfying browser installability (~15 lines). |
| `frontend/public/icons/icon-192.png` | **New** | 192×192 tactical PNG icon. |
| `frontend/public/icons/icon-512.png` | **New** | 512×512 tactical PNG icon. |
| `frontend/public/icons/icon-maskable-512.png` | **New** | 512×512 maskable tactical PNG icon. |
| `frontend/public/icons/apple-touch-icon.png` | **New** | 180×180 Apple touch icon. |
| `frontend/src/app/layout.tsx` | **Modified** | Add manifest link, theme color, iOS viewport fit, and SW registration (+15 lines). |

**Total New Code**: ~40 lines across 2 files + 4 image assets.  
**Total Modified Code**: ~15 lines in 1 file.  
**Backend Changes**: **None**.  
**Database Changes**: **None**.
