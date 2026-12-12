# Technical Specification: Bill & Receipt Upload with AI Parsing (Gemini Free Tier)

## 1. Executive Summary & Flow

This document details the end-to-end technical implementation for adding bill and receipt scanning to the **Split** web application. 

### User Flow
1. **Entry Point**: In a group's detail view (`GroupDetailView.tsx`), clicking the **"ADD EXPENSE"** split dropdown reveals a new option: `[ 📷 UPLOAD / SCAN BILL ]`.
2. **Browser Permissions & Capture Interface**:
   - The web app requests browser camera permissions (`getUserMedia`).
   - If granted, a live viewfinder modal opens with a tactical HUD shutter button.
   - Users can alternatively select an existing image from their device's recent gallery / photo library via a file picker button (`<input type="file" accept="image/*">`).
3. **Client-Side Image Compression & Optimization**:
   - Both captured camera frames and selected gallery images are automatically resized to max **1920x1080** and compressed to JPEG (**quality: 0.8–0.85**) on an offscreen HTML5 `<canvas>` before upload (~300KB–800KB instead of 10MB–20MB).
4. **AI Extraction via Gemini Free Tier**:
   - The compressed image is uploaded to the backend (`POST /api/expenses/scan-bill`).
   - The Cloudflare Worker calls the **Gemini 1.5 Flash API (Free Tier)** using **Native JSON Schema Enforcement (`responseSchema`)**.
   - Extracts:
     - `amount` *(number, required)*: Total bill amount.
     - `name` *(string, required)*: Merchant / vendor / expense title.
     - `description` *(string, optional)*: Itemized breakdown of menu/line items.
5. **Pre-populated Expense Form**:
   - The returned data pre-populates `CreateExpenseForm` with the group members pre-selected.
   - The user reviews the details, makes any manual adjustments to splits or items, and submits the expense.

---

## 2. Frontend Implementation & Web Camera / Gallery Capture

Since Split is a Next.js web application running in browser environments (desktop and mobile browsers), camera and gallery access rely on modern Web APIs with graceful permission fallbacks and client-side compression.

### 2.1 Edge Case Handling: Client-Side Image Compression

Modern phone cameras take 12MP to 48MP photos (8MB to 20MB). Uploading raw high-res images directly causes high network latency and risks exceeding Cloudflare Worker memory/payload limits.

#### Utility: `compressImage(fileOrBlob: Blob | File): Promise<Blob>`
```typescript
// frontend/src/lib/imageUtils.ts

export async function compressImage(
  input: Blob | File,
  maxWidth = 1920,
  maxHeight = 1080,
  quality = 0.82
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(input);

    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;

      // Maintain aspect ratio while bounding within maxWidth x maxHeight
      if (width > maxWidth || height > maxHeight) {
        const ratio = Math.min(maxWidth / width, maxHeight / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");

      if (!ctx) {
        resolve(input); // Fallback to raw if canvas context unavailable
        return;
      }

      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
          } else {
            resolve(input);
          }
        },
        "image/jpeg",
        quality
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to load image for compression."));
    };

    img.src = url;
  });
}
```

---

### 2.2 Component: `BillCaptureModal.tsx` (With Permission Fallback)

Located at `frontend/src/components/BillCaptureModal.tsx`:

```tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Image as ImageIcon, X, AlertCircle } from "lucide-react";
import { compressImage } from "@/lib/imageUtils";

interface Props {
  open: boolean;
  onClose: () => void;
  onImageCaptured: (imageBlob: Blob) => void;
}

export function BillCaptureModal({ open, onClose, onImageCaptured }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [hasCameraPermission, setHasCameraPermission] = useState<boolean | null>(null);
  const [cameraError, setCameraError] = useState<string>("");
  const [isInitializing, setIsInitializing] = useState<boolean>(true);
  const [isCompressing, setIsCompressing] = useState<boolean>(false);

  // Initialize camera stream
  const startCamera = async () => {
    setIsInitializing(true);
    setCameraError("");
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error("Camera API not supported on this browser/device.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" }, // Prefer back camera on phones
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setHasCameraPermission(true);
    } catch (err) {
      setHasCameraPermission(false);
      setCameraError(
        err instanceof Error
          ? err.message
          : "Camera permission denied or camera hardware unavailable."
      );
    } finally {
      setIsInitializing(false);
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    if (open) {
      startCamera();
    } else {
      stopCamera();
    }
    return () => stopCamera();
  }, [open]);

  // Capture frame from video stream to canvas + compress
  const handleCapturePhoto = async () => {
    if (!videoRef.current) return;
    setIsCompressing(true);
    const video = videoRef.current;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setIsCompressing(false);
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    
    canvas.toBlob(
      async (blob) => {
        if (blob) {
          const compressed = await compressImage(blob, 1920, 1080, 0.82);
          stopCamera();
          setIsCompressing(false);
          onImageCaptured(compressed);
        } else {
          setIsCompressing(false);
        }
      },
      "image/jpeg",
      0.9
    );
  };

  // Select file from gallery / file picker + compress
  const handleGallerySelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setIsCompressing(true);
      try {
        const compressed = await compressImage(file, 1920, 1080, 0.82);
        stopCamera();
        onImageCaptured(compressed);
      } catch {
        // Fallback to original file
        stopCamera();
        onImageCaptured(file);
      } finally {
        setIsCompressing(false);
      }
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="card-tactical w-full max-w-lg border border-tac-border-active bg-tac-bg p-4 flex flex-col gap-4">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-tac-border pb-3">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-tac-accent" />
            <span className="font-mono text-xs uppercase tracking-[0.2em] text-tac-accent">
              [ SCAN BILL / RECEIPT ]
            </span>
          </div>
          <button
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="text-tac-muted hover:text-tac-accent transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Viewfinder or Fallback View */}
        <div className="relative aspect-[3/4] w-full overflow-hidden border border-tac-border bg-black flex items-center justify-center">
          {hasCameraPermission ? (
            <>
              <video
                ref={videoRef}
                playsInline
                muted
                className="h-full w-full object-cover"
              />
              {/* Tactical Viewfinder Overlay HUD */}
              <div className="pointer-events-none absolute inset-4 border border-tac-accent/30 flex flex-col justify-between p-2">
                <div className="flex justify-between text-[10px] text-tac-accent/70 font-mono">
                  <span>+ CORNER_TL</span>
                  <span>+ CORNER_TR</span>
                </div>
                <div className="text-center text-[10px] text-tac-accent/50 font-mono tracking-widest">
                  ALIGN RECEIPT INSIDE FRAME
                </div>
                <div className="flex justify-between text-[10px] text-tac-accent/70 font-mono">
                  <span>+ CORNER_BL</span>
                  <span>+ CORNER_BR</span>
                </div>
              </div>
            </>
          ) : (
            /* Edge Case: Graceful Permission Rejection & Camera-less UI */
            <div className="p-6 text-center space-y-4 font-mono">
              <AlertCircle className="h-8 w-8 text-amber-400 mx-auto" />
              <div className="space-y-1">
                <p className="text-xs text-tac-primary font-bold">
                  {isInitializing ? "INITIALIZING OPTICAL SENSORS..." : "CAMERA ACCESS UNAVAILABLE"}
                </p>
                <p className="text-[11px] text-tac-muted">
                  {cameraError || "Permission was denied or device lacks camera."}
                </p>
              </div>
              <p className="text-[10px] text-tac-dim">
                YOU CAN STILL SELECT A RECEIPT IMAGE DIRECTLY FROM YOUR DEVICE GALLERY BELOW.
              </p>
              {!isInitializing && (
                <button
                  type="button"
                  onClick={startCamera}
                  className="btn-tactical-ghost text-[11px] mx-auto"
                >
                  [ ↺ RETRY CAMERA ]
                </button>
              )}
            </div>
          )}

          {isCompressing && (
            <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-2">
              <div className="spinner-tactical-sm" />
              <span className="text-[10px] font-mono text-tac-accent uppercase tracking-widest">
                OPTIMIZING IMAGE...
              </span>
            </div>
          )}
        </div>

        {/* Action Controls */}
        <div className="grid grid-cols-2 gap-3 pt-2">
          {/* Gallery Button - Always accessible regardless of camera permission */}
          <div>
            <input
              type="file"
              ref={fileInputRef}
              accept="image/*"
              className="hidden"
              onChange={handleGallerySelect}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn-tactical-ghost w-full text-[11px] flex items-center justify-center gap-2"
            >
              <ImageIcon className="h-4 w-4" />
              [ GALLERY ]
            </button>
          </div>

          {/* Capture Button */}
          <button
            type="button"
            disabled={!hasCameraPermission || isCompressing}
            onClick={handleCapturePhoto}
            className="btn-tactical-primary text-[11px] flex items-center justify-center gap-2"
          >
            <Camera className="h-4 w-4" />
            [ CAPTURE ]
          </button>
        </div>
      </div>
    </div>
  );
}
```

---

## 3. Backend AI Extraction Architecture (Gemini Free Tier)

### 3.1 Endpoint Contract: `POST /api/expenses/scan-bill`

- **Authentication**: JWT cookie required (`authRequired`).
- **Request Format**: `multipart/form-data` with field `bill_image` (Blob/File, max 5 MB).
- **Response Format**: `200 OK`
  ```json
  {
    "name": "Olive Garden Italian Kitchen",
    "amount": 2450.50,
    "description": "2x Fettuccine Alfredo, 1x Lasagna, 2x Lemonade"
  }
  ```

### 3.2 Native JSON Schema Enforcement (`generationConfig.responseSchema`)

```json
{
  "responseMimeType": "application/json",
  "responseSchema": {
    "type": "OBJECT",
    "properties": {
      "name": {
        "type": "STRING",
        "description": "The name of the restaurant, store, merchant, or service provider from the bill/receipt."
      },
      "amount": {
        "type": "NUMBER",
        "description": "The grand total / final payable amount indicated on the bill."
      },
      "description": {
        "type": "STRING",
        "description": "Optional summary of itemized menu items, purchased goods, and notes found on the receipt."
      }
    },
    "required": ["name", "amount"]
  }
}
```

### 3.3 Backend Route Implementation (`backend/src/routes/expenses.ts`)

```typescript
import { Hono } from "hono";
import { authRequired } from "../middleware/auth";
import type { Bindings, Variables } from "../types";

export const scanBillRoute = new Hono<{ Bindings: Bindings; Variables: Variables }>();

scanBillRoute.post("/scan-bill", authRequired, async (c) => {
  const apiKey = c.env.GEMINI_API_KEY;
  if (!apiKey) {
    return c.json({ error: "Gemini API key is not configured on the server." }, 500);
  }

  const formData = await c.req.formData();
  const file = formData.get("bill_image");

  if (!file || !(file instanceof File)) {
    return c.json({ error: "No bill image provided in request." }, 400);
  }

  // Convert image ArrayBuffer to Base64 on edge
  const arrayBuffer = await file.arrayBuffer();
  const base64Image = btoa(
    new Uint8Array(arrayBuffer).reduce(
      (data, byte) => data + String.fromCharCode(byte),
      ""
    )
  );

  const mimeType = file.type || "image/jpeg";

  // Gemini REST API URL (Free Tier)
  const geminiEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;

  const payload = {
    contents: [
      {
        parts: [
          {
            text: "Extract the merchant/restaurant name, the exact grand total bill amount, and an itemized description/summary of items from this receipt image. Strictly adhere to the requested JSON schema.",
          },
          {
            inlineData: {
              mimeType: mimeType,
              data: base64Image,
            },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          name: {
            type: "STRING",
            description: "Merchant/restaurant/vendor name.",
          },
          amount: {
            type: "NUMBER",
            description: "Grand total monetary amount on receipt.",
          },
          description: {
            type: "STRING",
            description: "Itemized summary of items or dishes from the bill.",
          },
        },
        required: ["name", "amount"],
      },
    },
  };

  const response = await fetch(geminiEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errText = await response.text();
    return c.json({ error: `Gemini API error: ${errText}` }, 502);
  }

  const result: any = await response.json();
  const rawJsonText = result?.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!rawJsonText) {
    return c.json({ error: "Failed to extract structured text from receipt." }, 422);
  }

  try {
    const extractedData = JSON.parse(rawJsonText);
    return c.json({
      name: extractedData.name || "Scanned Expense",
      amount: Number(extractedData.amount) || 0,
      description: extractedData.description || "",
    });
  } catch {
    return c.json({ error: "Failed to parse structured JSON response from AI." }, 500);
  }
});
```

---

## 4. Frontend Integration & State Flow

1. In `frontend/src/lib/api.ts`, add `scanBillImage(imageBlob: Blob)`.
2. When the user clicks `[ 📷 SCAN BILL / RECEIPT ]`, `BillCaptureModal` opens.
3. Once captured/selected, the image is compressed and passed to `scanBillImage()`.
4. While processing, `GroupDetailView` displays a tactical scanning status.
5. On success, `CreateExpenseForm` opens with `initialValues={{ name, amount, description }}` and group members pre-selected.

---

## 5. How to Obtain & Configure Gemini API Credentials (Free Tier)

### Step 1: Obtain Free API Key
1. Visit the [Google AI Studio API Key Console](https://aistudio.google.com/app/apikey).
2. Sign in with your Google Account.
3. Click **"Create API key"**.
4. Copy the generated API Key string (`AIzaSy...`).

### Step 2: Local Development Setup
1. In `backend/.dev.vars`:
   ```env
   JWT_SECRET="ec84cea356361e82c91bdbdaf2d423803bb502cc1d6a673ec5d6abb14d1202e6"
   GEMINI_API_KEY="AIzaSyYourGeneratedGeminiApiKeyHere"
   ```
2. In `backend/src/types.ts`:
   ```typescript
   export type Bindings = {
     DB: D1Database;
     JWT_SECRET: string;
     CORS_ORIGIN: string;
     GEMINI_API_KEY: string;
   };
   ```

### Step 3: Production Setup (Cloudflare Workers)
*(Requires user confirmation before running)*
```bash
cd backend
npx wrangler secret put GEMINI_API_KEY
```
