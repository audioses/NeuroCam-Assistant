# Technical Challenges & Learnings

Building NeuroCam has been one of the hardest engineering projects I've taken on. It sits at the intersection of real-time streaming, multimodal AI, mobile hardware, and accessibility — and most of these problems had no documentation or prior art to lean on. I built this alone, as a blind developer who uses the app daily, and this document captures the real struggles, the dead ends, and the solutions that made it work.

---

## 1. Inconsistent Documentation & Undocumented API Behavior

The Gemini Multimodal Live API is cutting-edge, and its documentation often lagged behind what the model actually supported. Features described in the docs would return errors at runtime, and capabilities that worked one week would break the next. This was probably my biggest ongoing frustration throughout the entire project.

**Transcript output:** The API docs described a text output modality alongside audio. When I implemented transcript extraction using the model's text output, it silently returned nothing. I had to pivot to using the API's dedicated `outputAudioTranscription` and `inputAudioTranscription` fields, which were separate from the generation output modalities and not prominently documented at the time.

**Generation config fields:** I added `presencePenalty` and `frequencyPenalty` to the setup config based on the API reference. The server immediately closed the connection with `1007 Request contains an invalid argument`. These fields were documented but not actually supported by the Live API variant. Every config field had to be validated by trial and error.

**Activity signals:** The API documentation described `activityStart` and `activityEnd` signals for controlling user turn boundaries. When VAD (Voice Activity Detection) was enabled, sending these signals caused an immediate `1007` protocol close. This was never documented as a restriction. I discovered it only through repeated connection failures and hours of debugging.

**Lesson learned:** With a bleeding-edge API, the only reliable documentation is the server's response. I adopted a defensive approach: every new config field or message format gets tested in isolation before integration, and I maintain a known-good baseline config to diff against when regressions appear.

---

## 2. Triggering Autonomous Vision Responses

The core promise of NeuroCam is that the AI speaks proactively when something important enters the camera view, without the user having to ask. Gemini's Live API supports proactive audio responses for audio input (it can decide to speak when it hears something relevant), but there was no equivalent mechanism for vision input. Camera frames sent as `realtimeInput` were treated as passive background context — the model would accumulate visual understanding but never speak unless prompted.

**The problem:** How do you make a voice AI speak about what it sees, when the API only triggers autonomous speech from audio signals?

**Failed approaches:**
- `activityStart` / `activityEnd` signals: Crashed the connection (1007) when VAD was enabled.
- `proactiveAudio: true` alone: Made the model speak on every single frame, including passive monitoring where nothing changed. The assistant became unbearably chatty with constant narration of unchanged scenes. Not useful, just annoying.
- Disabling VAD and managing turns manually: Broke natural voice conversation entirely.

**The solution — Smart Pulsing:** I built a hybrid architecture that I'm genuinely proud of:
1. **VAD stays enabled** for natural speech interaction.
2. A `HeartbeatManager` continuously analyzes the camera feed using a `ChangeDetector` that compares frame similarity.
3. On **minor visual changes**, frames are sent silently as background context. The model updates its internal understanding but stays quiet.
4. On **significant visual changes** (scene cut, new object, movement), the HeartbeatManager sends the frame followed by a neutral text nudge (`" "`) that triggers a turn boundary. This forces the model to evaluate accumulated visual context and respond.
5. Gyroscope data supplements the change detection — a large orientation delta (phone pointed in a new direction) triggers a nudge even if the visual similarity score is ambiguous.

**The nudge text evolved over time.** Initially a single space character, I later enriched it with device state metadata (`[orientation:portrait, upright] [torch:on] [mode:reading]`) so the model has context about the physical device state without needing to infer it from pixels. After multiple consecutive silent turns, an escalation mechanism sends a more explicit prompt to break the model out of silence loops.

**Tuning the sensitivity was critical.** Too sensitive, and the model narrates every minor camera shake. Too insensitive, and it misses important changes. Each of the 8 assistant modes has its own tuned cooldown overrides: navigation mode has shorter cooldowns (250ms post-spoken delay) because I'm moving and the scene changes fast, while reading mode has longer cooldowns — the text isn't going anywhere.

---

## 3. Hallucination Reduction

For a blind user, hallucinated information isn't just wrong — it's dangerous. If the model says "clear path ahead" when there's a staircase, the consequences are physical. This is something I think about constantly because I rely on this app myself. Achieving hallucination-free vision responses required constant iteration across multiple layers.

**System prompt engineering:** The base system instruction went through dozens of revisions. Key rules that made a measurable difference:
- "Never hallucinate. Never guess details that are not clearly visible."
- "If confidence is partial, state the uncertainty briefly."
- "If confidence is low during an active task, coach the camera instead of guessing."
- Explicit coaching vocabulary ("move closer", "tilt up", "add light") gives the model a constructive alternative to guessing.
- Frame context tags (`[frame:detail-crop]`, `[torch:on]`) so the model knows what it's looking at and doesn't misinterpret a zoomed crop as a full scene.

**Generation config tuning:** I pushed parameters to maximum determinism:
- `temperature: 0.1` (near-zero randomness)
- `topP: 0.75` (tight probability mass)
- `topK: 10` (very limited token selection)
- `mediaResolution: 'MEDIA_RESOLUTION_HIGH'` — this one is critical. Without it, the API internally downsamples frames regardless of what the client sends, and the model loses the detail it needs to read text or identify small objects.

**Two-phase capture:** Instead of sending only wide-angle frames, I implemented a paired capture system. Navigation mode sends wide context frames for spatial awareness. Reading and inspection modes periodically send an additional center-cropped detail frame alongside the wide shot, giving the model both scene context and high-resolution detail of the area I'm pointing at.

**Dark scene handling:** Early versions would repeatedly say "I cannot see anything, please add light" on every frame in a dim room, even when objects were partially visible. I added explicit rules: compression artifacts and slight dimness are normal — only suggest lighting when truly no shapes are identifiable. If the torch is already on, coach framing instead.

---

## 4. Audio Pipeline: Simultaneous Speech, Earpiece Routing & Playback Integrity

The audio pipeline was arguably the most complex subsystem. Multiple problems interacted with each other in ways that were incredibly difficult to isolate.

**User speech vs. model speech collision:** When I speak while the model is speaking, the microphone picks up the model's audio output, creating a feedback loop that confuses VAD. The model hears its own speech as "user input" and enters erratic turn states. I solved this with Push-to-Talk (PTT) as the primary speech mode, which gives explicit control over when the microphone is active. When PTT is pressed:
- Camera capture pauses completely to keep the audio stream clean.
- The model's current generation is interrupted via `START_OF_ACTIVITY_INTERRUPTS`.
- A 3.5-second hold window after PTT release blocks all vision nudges, giving the server time to process the audio turn before any competing text turns arrive.

**PTT reliability:** Getting PTT to work reliably was a multi-week effort across five separate hotfixes:
- **VAD sensitivity:** `START_SENSITIVITY_LOW` (the default) missed normal speaking volume entirely. Switching to `START_SENSITIVITY_HIGH` fixed detection.
- **Turn collision:** After PTT release, vision nudges would fire within milliseconds, creating a competing `clientContent` text turn that overwrote the audio turn on the server. I built a `TurnStateManager` with explicit hold timers and finalization states to solve this.
- **Double-start bug:** The UI press handler and the recorder lifecycle callback both called `setLocalUserSpeaking(true)`, resetting internal hold timers. Fixed by making recorder lifecycle the sole authority.
- **Audio chunk counting:** I had no way to verify audio was actually flowing during PTT. Added chunk counters and diagnostic logging to confirm the pipeline was healthy.

**iOS earpiece routing:** On iOS, after a Live API session ended, audio would route to the earpiece instead of the speaker for all subsequent app audio. The `expo-av` audio session retained the `PlayAndRecord` category from the mic recording session. I built an `audioModeManager` utility that explicitly resets the iOS audio session on disconnect, restoring speaker routing. This was a particularly frustrating bug to track down because it only manifested after disconnecting.

**Overlapping playback:** PCM audio chunks from the model arrive as a stream. If two playback batches started processing simultaneously (possible during async Sound creation), audio would overlap and sound doubled. I added a `processingRef` mutex and immediate `playingRef` claim before async work to close the re-entrancy window.

**Ghost playback after disconnect:** Stale audio chunks queued during a session could start playing after disconnecting and locking the screen. I added an externally-invokable `resetPlayback()` API to the audio streamer that synchronously clears the queue, stops active Sound instances, and detaches callbacks on disconnect.

**Tail chunk flush:** Very short model responses (one or two PCM chunks) would never play because the playback buffer waited for a minimum threshold. Added a delayed tail-flush mechanism that plays remaining chunks after a timeout if no more arrive.

---

## 5. WebSocket Connection Resilience

As a blind user walking down a street, I can't afford dropped connections. The WebSocket lifecycle had to handle every edge case gracefully.

**setupComplete race condition:** After a handler lifecycle hardening pass, connections started failing with "setupComplete not received within timeout" even though the WebSocket handshake succeeded. The cleanup routine after successful `open` was removing ALL listeners including the `message` handler. The `setupComplete` message arrived but had no listener to receive it. Fixed by selectively detaching only handshake-specific listeners.

**Handler leak across reconnects:** Each `connect()` call registered new WebSocket event handlers without cleaning up the old ones. After a few reconnects, duplicate listeners caused repeated message handling, doubled transcript events, and unstable state. I added a handler lifecycle system with explicit cleanup before re-registration.

**1007 protocol close recovery:** Non-retryable close codes (1007, 1008) would fail reconnects because the client tried to resume the old session using a now-invalid session resumption handle. I added close-code classification: non-retryable codes clear the resumption handle so the next connect starts clean.

**GoAway handling:** The Live API sends `goAway` messages before server-initiated disconnects (e.g., session rotation). I parse the `timeLeft` field and schedule a proactive reconnect with safety margin before the forced termination, using the session resumption handle for continuity.

**Long-session stability:** Sessions exceeding the context window would terminate abruptly. I enabled sliding-window context compression in the setup config and added optional `triggerTokens` override for tuning. Combined with session resumption handles, sessions can now run indefinitely with automatic context management — which matters when I'm out for hours relying on the app.

---

## 6. Designing Modes for Real Blind User Needs

I use NeuroCam daily, but my experience is just one data point. Designing the 8 assistant modes required research into the broader spectrum of visual impairment challenges and the real-world tasks that blind and low-vision users struggle with most.

**From capability modes to task modes:** The first iteration had capability-oriented modes: "Navigation Guide", "Reading Expert", "Scene Analyzer", "Object Finder". These were technically accurate but didn't match how I actually think about tasks — nobody says "I need scene analysis." You say "Where are my keys?" I restructured into task-first modes: "Navigate safely", "Read and fill", "Find thing", "Shop and compare", "Transit and places", "Labels and dates", "Ask about scene", "Appearance check."

**Labels and dates (formerly "Meds and expiry"):** Originally named for the most common use case (reading medicine labels), I renamed it to avoid legal and safety implications of the word "medication" in a consumer app. The mode still excels at high-precision label reading with exact text reproduction and confidence gating.

**Per-mode performance tuning:** Each mode has different frame rate, resolution, cooldown, and motion sensitivity settings, all tuned from real-world usage:
- Navigation: 2.2 FPS, 1280x720, 250ms cooldowns, high motion sensitivity (0.16). Fast updates because the scene is changing as I walk.
- Reading: 1.1 FPS, 1920x1080 for detail, longer cooldowns. The text isn't moving, so fewer but higher-quality frames.
- Labels and dates: 1.0 FPS, torch on by default, lowest motion sensitivity (0.26). Precision over speed.

**User task presets:** Beyond the 8 built-in modes, users can save custom task presets per mode. I might save a "grocery shopping" preset under Shop mode with specific instructions like "always read nutritional info." This avoids re-typing common task contexts every session.

---

## 7. Accessibility-First Development

Building an app for blind users means the app itself must be fully accessible. Every control needed proper semantics from the start — not as an afterthought. And since I develop with VoiceOver myself, I catch problems that a sighted developer might miss entirely.

**Screen reader semantics:** All controls use explicit `accessibilityRole` (`button`, `radio`, `switch`), `accessibilityState` (selected, checked), and descriptive labels/hints. Mode selectors announce as radio buttons with selected state. PTT announces as a switch with press-and-hold instructions.

**Live region announcements:** Connection state changes, mode switches, and recording states are all announced through the platform accessibility APIs. Model transcript output is announced so screen reader users get the same information as audio users, just through a different channel.

**Camera preview:** Marked as non-accessible (`importantForAccessibility="no"`) so VoiceOver/TalkBack doesn't create a meaningless focus stop on the live camera feed — a blind user doesn't need to "focus" on a video preview. Visual indicators (recording, speaking, torch) have accessible labels and live regions instead.

**Disconnected state:** When the session is disconnected, the camera preview shows a clear overlay ("Session disconnected - Camera off") with proper accessibility labeling, so both sighted and screen reader users know the camera is inactive.

---

## Key Technical Insights

1. **VAD is mandatory** for robust audio interaction with the Live API. Manual turn management breaks natural conversation.
2. **Explicit activity control is forbidden** when VAD is enabled. `activityStart`/`activityEnd` cause immediate 1007 closes. This is not documented.
3. **Text nudges (`" "`)** are the valid mechanism to force a model turn when VAD is enabled. Also not documented.
4. **The hybrid VAD + Smart Pulsing approach** is, as far as I know, the only architecture that supports both natural voice conversation and proactive vision responses simultaneously.
5. **Camera and microphone must be fully isolated** during PTT. Any concurrent camera activity contaminates the audio stream.
6. **Session resumption handles must be cleared** after non-retryable protocol closes. Stale handles cause cascading reconnect failures.
7. **`mediaResolution: 'MEDIA_RESOLUTION_HIGH'`** is essential. Without it, the API internally downsamples frames regardless of client-side resolution.
8. **Temperature near zero is not enough** to prevent hallucination. System prompt engineering, frame context tags, and two-phase capture all contribute to factual accuracy. For an accessibility app, this isn't optional — it's safety-critical.
