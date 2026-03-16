# NeuroCam

I'm blind, and I built NeuroCam because I needed it.

Most AI vision apps work like this: you point the camera, get a response, the scene changes, and then silence. Every few seconds I had to ask *“what now?”* again.

That interaction model doesn't work when you're navigating the real world without sight.

NeuroCam solves that problem. It turns a phone camera into a **real-time visual assistant** that continuously interprets what the camera sees and speaks useful information when something important changes.

It streams camera frames to Google's **Gemini Live API**, which speaks back guidance, reads text, identifies objects, and warns about hazards in real time.

I use it every day.

---

# What It Does

Point the phone. The AI sees and speaks.

* **Navigate safely** — obstacles, stairs, doors, curbs
* **Read text** — signs, labels, forms, receipts, screens
* **Find things** — “where are my keys?”
* **Shop and compare** — products, prices, variants
* **Check labels** — medicine dosage, expiry dates, packaging text
* **Transit** — bus numbers, counters, empty seats, queue direction
* **Ask about the scene** — general visual Q&A
* **Appearance check** — clothing colors, stains, grooming

Each mode is tuned differently:

* **Navigation mode** prioritizes speed (≈2.2 FPS, short cooldowns)
* **Reading mode** prioritizes detail (higher resolution, slower updates)
* **Label mode** prioritizes text precision and accuracy

---

# Why This Is Hard

Gemini Live can proactively respond to **audio**, but not reliably to **vision alone**.

Camera frames update the model's visual context, but they don't automatically trigger speech when the scene changes. Without intervention, the assistant often stays silent even when something important appears.

NeuroCam solves this with a system called **Smart Pulsing**, which detects meaningful visual changes and decides when the model should speak.

Minor changes update the model silently.
Significant changes trigger a response.

This keeps the assistant quiet when nothing is happening and responsive when something important appears.

---

# How It Works

```
Camera frames + Gyroscope data
  → Smart Pulsing (decides when the AI should speak)
  → Gemini Live API (WebSocket streaming)
  → PCM audio output
  → Phone speaker
```

**Push-to-Talk (PTT)** allows me to interrupt and ask questions anytime.
When PTT is pressed, the model immediately stops speaking and listens.

---

# Architecture

```
┌───────────────────────────────────┐
│         Mobile App (Expo)         │
│                                   │
│  VisionCamera → HeartbeatManager  │
│  Gyroscope   → ChangeDetector     │
│  PTT Mic     → PCM audio stream   │
│                                   │
│  GeminiClient (WebSocket)         │
│  └─ TurnStateManager              │
│  └─ ReconnectManager              │
│  └─ Session resumption logic      │
│                                   │
│  Audio Streamer ← PCM → Speaker   │
└──────────┬────────────────────────┘
           │ Firebase Auth (anonymous)
           │ POST /issueEphemeralToken
           ▼
┌───────────────────────────────────┐
│     Google Cloud (Firebase)       │
│                                   │
│  Cloud Function (2nd gen)         │
│  • Verifies Firebase ID token     │
│  • Issues Gemini ephemeral token  │
│  • API key stored in Secret Mgr   │
└──────────┬────────────────────────┘
           │ wss:// with ephemeral token
           ▼
┌───────────────────────────────────┐
│        Gemini Live API            │
│  gemini-2.5-flash-native-audio    │
│  BidiGenerateContent (WebSocket)  │
│  VAD + sliding window compression │
└───────────────────────────────────┘
```

---

# Google Cloud Services

* **Firebase Cloud Functions (2nd gen)** — backend token endpoint
* **Firebase Authentication** — anonymous authentication
* **Google Cloud Secret Manager** — Gemini API key storage
* **Gemini Live API** — real-time multimodal streaming

---

# Tech Stack

|                            |                                   |
| -------------------------- | --------------------------------- |
| React Native (Expo SDK)    | TypeScript                        |
| react-native-vision-camera | Native camera capture             |
| expo-av                    | PCM → WAV audio playback          |
| @siteed/expo-audio-studio  | Push-to-Talk microphone streaming |
| expo-sensors               | Gyroscope orientation data        |
| Firebase Cloud Functions   | Ephemeral token backend           |
| Google Gemini Live API     | Real-time multimodal AI           |

---

# Key Design Decisions

**Direct WebSocket connection to Gemini**

Routing traffic through a backend would increase latency. For navigation assistance, even small delays matter.

**Ephemeral tokens**

The API key stays server-side while the mobile client connects directly to Gemini with a short-lived token.

**Smart Pulsing instead of proactive narration**

Always-on narration quickly becomes noise. Smart Pulsing speaks only when the scene meaningfully changes.

**Push-to-Talk instead of open microphone**

Prevents the model from hearing its own speech and entering feedback loops.

**Per-mode tuning**

Different tasks require different tradeoffs:

* navigation → speed
* reading → resolution
* labels → accuracy

**Hallucination safeguards**

Low temperature and strict prompting reduce guessing. For a blind user, incorrect information can be dangerous.

---

# Setup

## Prerequisites

* Node.js 18+
* Expo CLI and EAS CLI
* Firebase CLI
* Gemini API key
* Physical iOS or Android device

Camera and sensor APIs do not work in simulators.

---

## Install

```bash
git clone <repo-url>
cd NeuroCam
npm install
```

---

## Deploy the Backend

The backend issues short-lived **ephemeral tokens** so the Gemini API key never appears on the device.

```bash
cd backend/functions
npm install

firebase login
firebase use YOUR_PROJECT_ID

firebase functions:secrets:set GEMINI_API_KEY

npm run build
npm run deploy
```

Enable **Anonymous Authentication** in the Firebase console.

---

## Environment Variables

```
cp .env.example .env
```

```
EXPO_PUBLIC_FIREBASE_API_KEY=your-key
EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
EXPO_PUBLIC_FIREBASE_PROJECT_ID=your-project-id
EXPO_PUBLIC_FIREBASE_APP_ID=your-app-id
```

---

## Build and Run

```
npx expo run:ios
# or
npx expo run:android

npm start
```

Requires a native build. **Expo Go is not supported** because the app relies on native camera and audio modules.

---

# Commands

Frontend:

```
npm start
npm run ios
npm run android
npm run lint
```

Backend:

```
cd backend/functions

npm run deploy
npm run serve
npm run logs
```

---

# License

AGPL-3.0
