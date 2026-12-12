# Technical Specification: Voice Expense Input via Web Speech API & Gemini AI

> **Status: IMPLEMENTED** (Production Ready)

## 1. Executive Summary & Flow

This document details the end-to-end technical specification for enabling **Voice-to-Expense** creation in the **Split** expense manager application. It leverages the browser's native **Web Speech API** for Speech-to-Text (STT) transcription and Google's **Gemini Flash API** with **Native JSON Schema Enforcement** to resolve natural language into structured expense records.

### 1.1 The User Flow

```mermaid
flowchart TD
    A["User taps [ 🎙️ VOICE EXPENSE ]<br/>(Group View or Activity Tab)"] --> B["Tactical Voice HUD Modal Opens<br/>Language: [ EN-IN ] or [ HI-IN ]"]
    B --> C["User speaks natural sentence<br/>(English, Hindi, or Hinglish)"]
    C --> D["Web Speech API (STT)<br/>transcribes speech to text in real-time"]
    D --> E["User taps [ PROCESS ] or Auto-Stop<br/>Transcript + Context sent to Backend"]
    E --> F["POST /api/expenses/parse-voice<br/>Cloudflare Worker + Gemini AI"]
    F --> G{"AI Successfully<br/>Resolved Details?"}
    G -- "YES" --> H["Pre-fill & open CreateExpenseForm<br/>(Amount, Title, Splits, Payer, Tags)"]
    H --> I["User reviews / edits & confirms<br/>[ SUBMIT EXPENSE ]"]
    G -- "NO / UNINTELLIGIBLE" --> J["Show Tactical HUD Alert:<br/>[ VOICE PARSE FAILED ]: UNABLE TO RESOLVE DETAILS.<br/>PLEASE ENTER MANUALLY."]
```

1. **Trigger / Entry Point**:
   - Inside a Group (`GroupDetailView.tsx`): in the `[ + EXPENSE ]` action menu alongside `[ 📷 SCAN BILL ]` and `[ SINGLE EXPENSE ]`.
   - On the Standalone Dashboard (`app/page.tsx` Activity tab): in an action bar alongside `[ + CREATE EXPENSE ]`.
2. **Tactical Voice Capture Modal (`VoiceExpenseModal.tsx`)**:
   - Requests microphone permission (`navigator.mediaDevices.getUserMedia` / `webkitSpeechRecognition`).
   - Displays a tactical HUD with audio waveform / pulsing radar animation, language selector toggle (`[ EN-IN | HI ]`), live transcript preview, and manual `[ RECORD / STOP ]` controls.
3. **Speech-to-Text Transcription**:
   - The browser transcribes audio locally/via speech engine into text in real time.
4. **Context Packaging & AI Extraction**:
   - The frontend sends the transcribed string along with situational context to `POST /api/expenses/parse-voice`:
     - **Standalone Context**: Current user info + all accepted friends (`id`, `name`, `username`).
     - **Group Context**: Current user info + group metadata + all group members (`id`, `name`, `username`).
   - The Cloudflare Worker prompts **Gemini Flash (Free Tier)** using **Structured JSON Output (`responseSchema`)** to extract:
     - `name`: Merchant / expense title.
     - `amount`: Grand total numeric amount.
     - `description`: Optional contextual details or notes.
     - `payerId`: ID of who paid (defaults to `currentUserId` unless voice specifies another candidate).
     - `participantIds`: List of user IDs involved in the split (or `"ALL"`).
     - `tags`: Inferred categorization tags (e.g., `"food"`, `"travel"`).
5. **Pre-filled Expense Form**:
   - If extraction succeeds: Closes the voice modal and opens `CreateExpenseForm`, pre-filling title, amount, description, tags, payer, and pre-selecting the splits/participants.
   - If extraction fails or data is incomplete: Closes the voice modal and displays a tactical HUD alert:
     `[ VOICE PARSE FAILED ]: UNABLE TO RESOLVE EXPENSE DETAILS. PLEASE ENTER MANUALLY.` (matching the receipt scan failure format).

---

## 2. Terminology & Technology Analysis: TTS vs STT

### 2.1 Clarification on Web Speech API
- **STT (Speech-to-Text)** via `SpeechRecognition` / `webkitSpeechRecognition`:
  - Captures microphone audio and converts vocal utterances into text strings.
  - **This is the core engine required for Voice Expense Input.**
- **TTS (Text-to-Speech)** via `window.speechSynthesis`:
  - Synthesizes spoken audio from text strings.
  - Can optionally be used for hands-free audio confirmation (e.g., speaking back: *"Added 500 rupees for dinner with Rahul and Priya"*).

### 2.2 Browser Support Matrix for Web Speech API (STT)

| Browser / Platform | Support Status | Implementation Prefix | Indian Languages Support (`en-IN`, `hi-IN`) |
| :--- | :--- | :--- | :--- |
| **Google Chrome (Desktop/Android)** | Full Native Support | `window.webkitSpeechRecognition` | Excellent (Google Speech Cloud Engine) |
| **Microsoft Edge (Chromium)** | Full Native Support | `window.webkitSpeechRecognition` | Excellent (Azure Speech Engine) |
| **Safari (iOS 14.5+ & macOS 11.3+)** | Supported | `webkitSpeechRecognition` / `SpeechRecognition` | Good (depends on iOS dictation language settings) |
| **Brave / Opera / Chromium Android** | Full Support | `window.webkitSpeechRecognition` | Excellent |
| **Mozilla Firefox** | Disabled by default | Behind `media.webspeech.recognition.enable` flag | Limited |

> [!IMPORTANT]
> **No Audio Fallback Architecture**: The system exclusively relies on the client browser's native Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`). If accessed from an unsupported browser (such as Mozilla Firefox where the flag is disabled by default), the application will **not** attempt server-side audio capture. Instead, it directly informs the user via a tactical HUD alert that voice recognition is not supported on that browser and prompts manual entry.

### 2.3 Deep Dive: Web Speech API (Client STT) vs. Gemini Multimodal Audio (Free Tier Analysis)

Since voice input has a significantly higher daily usage frequency than receipt photo scanning, choosing between **Client-Side Web Speech STT** and **Server-Side Gemini Multimodal Audio** has critical implications on rate limits, latency, cost, and user experience.

| Evaluation Metric | Option A: Web Speech API (Client STT) + Gemini Text | Option B: Direct Gemini Multimodal Audio | Assessment & Trade-off |
| :--- | :--- | :--- | :--- |
| **Gemini Free Tier Quotas (15 RPM / 1,500 RPD)** | **1 API request** consuming ~350 tokens (prompt + text transcript + context candidates). | **1 API request** consuming audio tokens (~30 tokens/second of audio + prompt). Both share the same 15 RPM / 1,500 RPD limit. | **Option A** (Conserves TPM token budget by 5x–10x; minimizes 429 rate limit risk). |
| **Cloudflare Worker Edge Limits** | Tiny JSON payload (<1 KB). Negligible Worker CPU time and memory consumption. | Heavy base64 audio payload (50KB–250KB). Higher memory footprint and I/O buffer overhead in Workers. | **Option A** (Extremely lightweight at the edge). |
| **Perceived End-to-End Latency** | **Fast (<1.2s)**. User sees live streaming transcription as they speak. Gemini text processing takes ~400–800ms. | **Slow (3.0s–5.5s)**. Blind recording followed by audio upload, audio spectrogram tokenization, and multimodal inference. | **Option A** (Significantly superior UX and responsiveness). |
| **Real-time User Feedback** | **Yes**: User sees transcribed text in real time, catching misrecognitions immediately before sending to AI. | **No**: Blind waveform only; user cannot inspect what was heard until the full AI response completes. | **Option A** |
| **Hinglish & Accent Resilience** | **Good to Moderate**: `en-IN` handles Indian English well; `hi-IN` handles standard Hindi. Rapid code-switching can sometimes misspell mixed slang. | **Superior**: Gemini's raw audio foundation model natively decodes code-switching, pronunciation nuances, and background noise. | **Option B** |
| **Browser Compatibility** | Chrome, Edge, Safari (iOS 14.5+). Firefox requires manual flag activation. | 100% universal across all browsers via standard `MediaRecorder` API. | **Option B** |
| **Graceful Degradation on Rate Limits (429)** | **Resilient**: If Gemini rate limits or fails, the transcribed text is already visible on screen and pre-fills into the description field. | **Destructive**: If Gemini fails, the user gets an error and loses their input entirely. | **Option A** |
| **Long-Term Scaling & Cost** | Text tokens: **$0.075 / 1M tokens** (~$0.00003 per expense). Practically free at scale. | Audio tokens: **$0.70 – $2.00 / 1M tokens** (~10x to 25x more expensive than text). | **Option A** |

**Architecture Decision (Strict Option 1 — No Fallback)**:
- **Selected Engine**: **Option A (Web Speech API Client STT + Gemini Text-Only)**. Chosen to protect the Gemini Free Tier TPM/RPM limits, maintain sub-second response times, and provide instant visual transcript validation.
- **Handling of Unsupported Browsers (Firefox)**: **Zero server-side audio fallback**. If the browser lacks `webkitSpeechRecognition` or `SpeechRecognition`, Split immediately displays an explicit tactical disclaimer:  
  `[ BROWSER UNSUPPORTED ]: VOICE RECOGNITION IS NOT SUPPORTED ON THIS BROWSER (FIREFOX). PLEASE USE CHROME, EDGE, OR SAFARI, OR ENTER DETAILS MANUALLY.`

---

## 3. Multilingual & Hinglish Resolution

### 3.1 Supported Languages
1. **English (India) — `en-IN`**:
   - Examples:
     - *"Split 1500 for dinner at Social with Rahul and Amit"*
     - *"Add 250 for auto ride, split equally among all"*
     - *"Coffee 180"*
2. **Hindi / Hinglish — `hi-IN`**:
   - Examples:
     - *"Social mein dinner ka 1500 add karo Rahul aur Amit ke saath"*
     - *"Dhaba pe 800 rupaye sab me divide kar do"*
     - *"Chai aur samosa 120 rupaye"*
     - *"Rahul ne 600 rupaye pay kiye movie tickets ke liye"*

### 3.2 Code-Switching & Dialect Normalization
Gemini natively handles:
- **Numeral Words**: `"paanch sau"` -> `500`, `"dedh hazaar"` -> `1500`, `"forty five"` -> `45`.
- **Currency terms**: `"rupees"`, `"rs"`, `"bucks"`, `"rupaye"`, `"taka"`, `"inr"`.
- **Devanagari vs Romanized Hindi**: If Chrome outputs Devanagari (e.g. `"डिनर के 600 रुपये राहुल के साथ"`) or Roman script (`"dinner ke 600 rupaye rahul ke saath"`), Gemini parses both with identical accuracy.

---

## 4. Contextual Disambiguation & Participant Resolution Rules

### 4.1 Resolution Matrix

| Condition in Voice Utterance | Participant Selection Behavior | Example |
| :--- | :--- | :--- |
| **Specific Names Mentioned** | Fuzzy match candidate names against context list. Include current user + matched candidates. | *"Dinner with Rahul and Priya"* -> `[Current User, Rahul, Priya]` |
| **Explicit "All" / Collective Mention** | Select ALL candidates in the provided context. | *"Dinner 1200 split between all"* / *"sab log"* / *"sabme divide"* -> All context members |
| **No Names Mentioned (Default)** | **Default to ALL** candidates in the provided context. | *"Coffee 180"* / *"Groceries 850"* -> All context members |
| **Payer Override Mentioned** | Attribute `payerId` to the matched candidate instead of current user. | *"Rahul paid 1200 for pizza"* -> `payerId: rahul_id`, splits include current user & Rahul |
| **Unmatched Name Mentioned** | Fallback to ALL, add unrecognized name to `description` for manual user assignment. | *"Split with Vikram"* (Vikram not a friend) -> Participants = All, Note in description: *"Split mention: Vikram (unmatched)"* |

### 4.2 Minimum Required Fields
The Gemini prompt enforces that at least:
1. `name`: Non-empty merchant or title (e.g., "Dinner", "Coffee", "Cab").
2. `amount`: Positive number > 0.
3. `participantIds`: Non-empty array or `"ALL"`.

If `amount` is missing (e.g. user just said *"Went to dinner with Rahul"* without mentioning money), Gemini returns `isComplete: false`, triggering the standard error modal requesting manual entry.

---

## 5. Backend Architecture & API Design

### 5.1 Endpoint Specification

- **Method**: `POST`
- **Path**: `/api/expenses/parse-voice`
- **Auth**: Protected via `authRequired` middleware (JWT HTTP-only cookie).
- **Execution Environment**: Cloudflare Workers (V8 isolate).
- **External Dependency**: Google Gemini API via `x-goog-api-key: c.env.GEMINI_API_KEY`.

#### Request Schema (`zValidator("json", parseVoiceSchema)`)
```typescript
export const candidateUserSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  username: z.string().optional().nullable(),
});

export const parseVoiceSchema = z.object({
  text: z.string().min(1).max(1000),
  language: z.enum(["en-IN", "hi-IN", "auto"]).default("auto"),
  context: z.object({
    currentUserId: z.string().min(1),
    currentUserName: z.string().min(1),
    isGroup: z.boolean(),
    groupId: z.string().optional(),
    groupName: z.string().optional(),
    candidates: z.array(candidateUserSchema),
  }),
});
```

#### Response Schema
```typescript
export interface ParseVoiceResponse {
  isResolved: boolean;
  expense?: {
    name: string;
    amount: number;
    description?: string;
    payerId: string;
    participantIds: string[]; // List of user IDs resolved
    isAllParticipants: boolean;
    tags?: string[];
  };
  error?: string;
}
```

### 5.2 Gemini Prompt & Native JSON Schema Enforcement

```typescript
const payload = {
  contents: [
    {
      parts: [
        {
          text: `You are an intelligent expense parser for the Split expense manager app.
Analyze the user's spoken voice transcript (which may be in English (India), Hindi, or Hinglish) and map it into structured expense data using the provided candidates context.

CONTEXT:
Current User: "${context.currentUserName}" (ID: "${context.currentUserId}")
Context Type: ${context.isGroup ? `Group "${context.groupName}"` : "Standalone Friends"}
Candidate Members:
${context.candidates.map((c) => `- ${c.name} (ID: ${c.id}${c.username ? `, @${c.username}` : ""})`).join("\n")}

RULES:
1. "name": Extract short title / merchant / activity (e.g. "Dinner", "Uber Ride", "Groceries", "Chai"). Capitalize properly.
2. "amount": Grand total numeric amount. Parse words like "paanch sau" (500), "two hundred fifty" (250), "dedh hazaar" (1500). Must be > 0.
3. "payerId": Default to Current User's ID ("${context.currentUserId}"). If the text explicitly says someone else paid (e.g., "Rahul ne pay kiya", "Rahul paid"), assign their matching candidate ID.
4. "participantIds":
   - Match mentioned names against the candidate list (case-insensitive, phonetic, or first names).
   - If collective words are used ("all", "everyone", "sab log", "sab", "divide kar do"), or IF NO NAMES ARE MENTIONED, set isAllParticipants: true and include all candidate IDs plus current user ID.
   - Always ensure the payer is included in participants unless explicitly stated otherwise.
5. "description": Add any itemized notes, location, or split specifics mentioned in the utterance.
6. "tags": Suggest 1-2 lowercase tags (e.g., "food", "travel", "groceries", "chai", "bills").
7. If the transcript is unintelligible, gibberish, or does NOT contain an amount, set isResolved: false.`,
        },
        {
          text: `VOICE TRANSCRIPT: "${transcribedText}"`,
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
        isResolved: {
          type: "BOOLEAN",
          description: "True if valid amount and purpose could be determined, false otherwise.",
        },
        name: {
          type: "STRING",
          description: "Expense title or merchant name.",
        },
        amount: {
          type: "NUMBER",
          description: "Total monetary amount (positive number).",
        },
        description: {
          type: "STRING",
          description: "Optional notes, items, or additional context.",
        },
        payerId: {
          type: "STRING",
          description: "ID of user who paid the bill.",
        },
        participantIds: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "User IDs of participants sharing this expense.",
        },
        isAllParticipants: {
          type: "BOOLEAN",
          description: "True if everyone was selected or if no specific names were mentioned.",
        },
        tags: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "Relevant tags for this expense.",
        },
      },
      required: ["isResolved"],
    },
  },
};
```

---

## 6. Frontend Architecture & Tactical UI Design

### 6.1 Tactical Design System Consistency
The UI must rigorously adhere to the application's **tactical retro-monochrome sci-fi terminal design system**:
- Green CRT phosphor aesthetic (`tac-primary: #00ff66` / emerald, `tac-bg: #050a06`, `tac-surface: #0a140d`, `tac-border: #14331d`).
- Font: `"Share Tech Mono"`, monospace, tracked uppercase.
- Bracketed UI controls: `[ 🎙️ VOICE EXPENSE ]`, `[ START RECORDING ]`, `[ CANCEL ]`, `[ RE-RECORD ]`.
- Live visualizer: Pulsing radar rings / frequency wave bar simulating tactical audio scanner intercept.

### 6.2 Component: `VoiceExpenseModal.tsx`
```
┌─────────────────────────────────────────────────────────────┐
│ 🎙️ [ TACTICAL AUDIO INTERCEPT // VOICE EXPENSE ]         [X] │
├─────────────────────────────────────────────────────────────┤
│ STATUS: LISTENING...                        LANG: [ EN-IN ] │
│                                                             │
│                ╭───────────────╮                            │
│                │  ((  🎙️  ))   │  <- Pulsing radar beacon   │
│                ╰───────────────╯                            │
│              [ |||||||||||||||||||| ]                        │
│                                                             │
│ INTERCEPTED TRANSCRIPT:                                     │
│ "Dinner at Social 1450 rupees with Rahul and Amit"          │
│                                                             │
│ CONTEXT: GROUP [ Goa Trip 2026 ] (4 CANDIDATES)             │
├─────────────────────────────────────────────────────────────┤
│ [ CANCEL ]          [ 🔄 RE-RECORD ]       [ ⚡ PROCESS AI ] │
└─────────────────────────────────────────────────────────────┘
```

#### Unsupported Browser State (Firefox / Missing Web Speech API)
```
┌─────────────────────────────────────────────────────────────┐
│ 🎙️ [ TACTICAL AUDIO INTERCEPT // VOICE EXPENSE ]         [X] │
├─────────────────────────────────────────────────────────────┤
│ ⚠️ [ HARDWARE / BROWSER UNSUPPORTED ]                        │
│                                                             │
│ SYSTEM NOTICE:                                              │
│ THE WEB SPEECH API (STT) IS NOT SUPPORTED ON THIS BROWSER   │
│ (MOZILLA FIREFOX).                                          │
│                                                             │
│ REQUIRED INTERFACE:                                         │
│ PLEASE ACCESS SPLIT VIA GOOGLE CHROME, MICROSOFT EDGE,      │
│ OR APPLE SAFARI TO USE VOICE RECOGNITION.                   │
│                                                             │
├─────────────────────────────────────────────────────────────┤
│ [ CLOSE ]                               [ ENTER MANUALLY ]  │
└─────────────────────────────────────────────────────────────┘
```

### 6.3 Integration with `CreateExpenseForm.tsx`

`CreateExpenseForm` already receives `initialValues`:
```typescript
interface InitialExpenseValues {
  name?: string;
  amount?: string;
  description?: string;
  payerId?: string;
  participantIds?: string[];
  tags?: string[];
}
```
When `VoiceExpenseModal` finishes parsing:
1. Emits `onParsed(values: InitialExpenseValues)`.
2. Parent component (`GroupDetailView` or `app/page.tsx`) sets `scannedValues = values` and opens `CreateExpenseForm`.
3. `CreateExpenseForm` initializes:
   - `name`: pre-filled.
   - `amount`: pre-filled.
   - `payerId`: sets payer select.
   - `splits`: filters splits to only `participantIds` (or all if `isAllParticipants`).
   - `tags`: pre-fills tag pills.

### 6.4 Error Handling Parity with Receipt Scan
If Gemini fails or the user cancels:
```typescript
setScanError("[ VOICE PARSE FAILED ]: UNABLE TO RESOLVE EXPENSE DETAILS. PLEASE ENTER MANUALLY.");
```
Renders the existing tactical alert banner:
```tsx
<div className="card-tactical border-red-500/50 bg-red-950/20 text-red-400 p-3 text-xs tracking-wider flex items-center gap-2">
  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
  <span>{scanError}</span>
</div>
```

---

## 7. Synergy: Combining Scan Receipt & Voice

The app can support a unified **Multi-Modal AI Pipeline**:
1. User scans receipt via camera -> AI extracts:
   `{ name: "Punjab Grill", amount: 2450.00, description: "Butter Chicken, Naan, Dal" }`
2. Next to the scanned values, user clicks `[ 🎙️ ADD VOICE SPLIT ]`:
   - *"Rahul and Priya had the veg, split rest with Amit"*
   - Or simply: *"Rahul paid this, split equally"*
3. Both modalities merge seamlessly into `CreateExpenseForm`.

---

## 8. Feasibility & Impact Analysis

### 8.1 Feasibility Scorecard

| Area | Feasibility | Risk Level | Notes |
| :--- | :--- | :--- | :--- |
| **Speech-to-Text (Client)** | **High (95%)** | Low | Native `webkitSpeechRecognition` supported on Chrome/Edge/Safari. Unsupported browsers (Firefox) display a tactical notice with no fallback. |
| **Gemini AI Parsing** | **Very High (99%)** | Very Low | Reuses existing `GEMINI_API_KEY` binding and established `responseSchema` architecture. |
| **Hinglish / Hindi Comprehension** | **Very High (95%)** | Low | Gemini 1.5/2.0/3.8 Flash models have state-of-the-art Hindi/Hinglish tokenization and semantic understanding. |
| **Candidate Disambiguation** | **High (90%)** | Low-Medium | In-context candidate injection prevents hallucination and guarantees accurate user ID mapping. |
| **Cost & Latency** | **Very High (99%)** | Very Low | Client-side transcription is 100% free with 0 backend audio streaming cost. Gemini prompt is small (~300 tokens), fast (<1.2s), and fits within free tier limits. |

### 8.2 Impact on Existing Application

1. **Database Schema & Migrations**:
   - **Zero impact**. No new tables, columns, or migration files needed.
2. **Backend Codebase**:
   - Only adds a single new endpoint `POST /api/expenses/parse-voice` in `backend/src/routes/expenses.ts`.
   - Reuses existing helper routines and Gemini model cascading list.
3. **Frontend Codebase**:
   - Adds 1 new component: `frontend/src/components/VoiceExpenseModal.tsx`.
   - Adds 1 new API method in `frontend/src/lib/api.ts`: `parseVoiceExpense()`.
   - Enhances `CreateExpenseForm.tsx` to accept `participantIds`, `payerId`, and `tags` in `initialValues`.
   - Adds entry buttons in `GroupDetailView.tsx` and `app/page.tsx`.
4. **Bundle Size & Performance**:
   - Minimal (<3KB gzip) since Web Speech API is built into the browser and needs no external heavy npm libraries.

---

## 9. Test Scenarios & Edge Cases

| # | Test Scenario | Utterance | Expected Result |
| :--- | :--- | :--- | :--- |
| 1 | Standard English Group Split | *"Dinner at Social 1200 with Rahul and Amit"* | Title: "Dinner at Social", Amount: 1200, Participants: [Current User, Rahul, Amit], Payer: Current User |
| 2 | Hinglish All Participants | *"Dhaba pe 850 rupaye sab log me divide kar do"* | Title: "Dhaba", Amount: 850, isAllParticipants: true, Participants: [All] |
| 3 | Minimal Utterance (Default All) | *"Chai 60"* | Title: "Chai", Amount: 60, isAllParticipants: true (Rule 4.1 default to all) |
| 4 | Alternate Payer Mention | *"Rahul paid 300 for parking"* | Title: "Parking", Amount: 300, Payer: Rahul, Participants: [All or Current + Rahul] |
| 5 | Devanagari Hindi Input | *"कॉफी के 150 रुपये"* | Title: "कॉफी" or "Coffee", Amount: 150, isAllParticipants: true |
| 6 | Unintelligible / Noise | *"Hello testing one two three"* | `isResolved: false` -> Triggers `[ VOICE PARSE FAILED ]` banner |
| 7 | Unsupported Browser (Firefox) | User opens modal in Firefox | Shows tactical HUD warning: `[ BROWSER UNSUPPORTED ]: VOICE RECOGNITION IS NOT SUPPORTED ON THIS BROWSER (FIREFOX). PLEASE USE CHROME, EDGE, OR SAFARI, OR ENTER DETAILS MANUALLY.` |
