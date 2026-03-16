\# Technical Challenges \& Learnings



Building NeuroCam required solving problems at the intersection of \*\*real-time vision streaming, multimodal AI, mobile hardware, and accessibility\*\*. Many of the hardest issues came from working with a \*\*bleeding-edge multimodal API where documentation lagged behind real behavior\*\*.



The biggest challenges fell into four categories.



---



\# 1. Triggering Autonomous Vision Responses



The core goal of NeuroCam is simple:

\*\*the assistant should speak when something important appears in the camera view.\*\*



However, Gemini Live only triggers autonomous responses from \*\*audio input\*\*, not \*\*vision input\*\*. Camera frames sent as `realtimeInput` update the model’s context but \*\*do not reliably cause it to speak\*\*.



This created a fundamental problem:



\*\*How do you build a proactive visual assistant when the API only triggers speech from audio signals?\*\*



\### Failed approaches



Several approaches were tested but failed:



\* `activityStart` / `activityEnd` signals

&nbsp; → immediately closed the WebSocket connection (`1007`) when VAD was enabled.



\* `proactiveAudio: true`

&nbsp; → caused the model to narrate \*\*every frame continuously\*\*, even when nothing changed.



\* Disabling VAD and managing turns manually

&nbsp; → broke natural voice interaction entirely.



\### The solution — Smart Pulsing



To solve this, I built a hybrid architecture called \*\*Smart Pulsing\*\*.



1\. \*\*Voice Activity Detection (VAD)\*\* remains enabled for natural speech interaction.

2\. A `HeartbeatManager` continuously analyzes camera frames using a `ChangeDetector`.

3\. Minor visual changes update the model silently as background context.

4\. Significant changes trigger a \*\*neutral text nudge\*\* (`" "`) that forces a model turn.

5\. The model then evaluates accumulated visual context and responds.



Gyroscope data also feeds the detector so \*\*large orientation changes\*\* trigger evaluation even when visual similarity is ambiguous.



The result is a system that remains quiet when nothing changes, but \*\*speaks immediately when something meaningful appears\*\*.



---



\# 2. Preventing Hallucinations in a Safety-Critical Context



For a blind user, hallucinated visual information is not just incorrect — \*\*it can be dangerous\*\*.



If the model incorrectly reports a clear path where a staircase exists, the consequences are physical.



Reducing hallucinations required multiple safeguards.



\### Prompt engineering



The system prompt enforces strict rules:



\* Never guess details that are not visible.

\* Express uncertainty when confidence is partial.

\* Suggest camera adjustments instead of guessing.



The assistant is encouraged to coach camera movement:



\* move closer

\* tilt up

\* add light



\### Deterministic generation



Generation parameters were tuned for stability:



```

temperature: 0.1

topP: 0.75

topK: 10

```



\### High-resolution frame configuration



```

mediaResolution: MEDIA\_RESOLUTION\_HIGH

```



Without this configuration, the API internally downsamples frames, which significantly reduces text recognition accuracy.



\### Two-phase capture



Inspection modes send two frames:



\* a \*\*wide context frame\*\*

\* a \*\*center crop detail frame\*\*



This allows the model to maintain spatial awareness while also reading fine text.



---



\# 3. Reliable Real-Time Audio Interaction



The assistant must support simultaneous:



\* AI speech output

\* microphone input

\* user interruption

\* streaming playback



This introduced several difficult issues.



\### Model speech feedback loops



When the user speaks while the model is talking, the microphone can capture the model’s audio output, confusing VAD.



The solution was \*\*Push-to-Talk (PTT)\*\*.



When PTT is pressed:



\* the model’s generation is interrupted

\* camera capture pauses

\* the microphone becomes the sole input stream



This prevents the model from hearing its own speech.



\### Streaming audio playback



Model responses arrive as \*\*PCM audio chunks\*\*.

Without synchronization, asynchronous playback pipelines could overlap.



A mutex (`processingRef`) ensures only one playback pipeline runs at a time.



A delayed \*\*tail-flush mechanism\*\* ensures very short responses still play correctly.



---



\# 4. WebSocket Stability for Long Sessions



NeuroCam must operate during long outdoor sessions where network conditions can fluctuate.



Several stability issues appeared during extended use.



\### Handler lifecycle leaks



Reconnect attempts created duplicate WebSocket listeners, causing repeated message processing.



Fix: explicit handler lifecycle cleanup before re-registering listeners.



\### Session resumption failures



After protocol errors (`1007`, `1008`), the client attempted to reuse invalid session resumption handles.



Fix: classify close codes and clear invalid handles before reconnecting.



\### Server rotation (`goAway`)



The Live API occasionally sends `goAway` messages indicating imminent session termination.



The client parses the `timeLeft` field and proactively reconnects using the resumption handle to avoid interruption.



---



\# Key Technical Insights



1\. \*\*VAD is essential\*\* for stable real-time conversation with Gemini Live.

2\. \*\*Explicit activity signals conflict with VAD\*\* and cause immediate protocol errors.

3\. \*\*Text nudges can trigger model evaluation when vision changes\*\*, enabling proactive visual responses.

4\. A \*\*hybrid VAD + Smart Pulsing architecture\*\* allows both natural conversation and autonomous visual guidance.

5\. Camera and microphone streams must be \*\*fully isolated during Push-to-Talk\*\* to prevent audio contamination.

6\. \*\*Session resumption handles must be cleared after protocol errors\*\* to avoid reconnect failures.

7\. \*\*High-resolution frame configuration is critical\*\* for accurate visual interpretation.

8\. Deterministic generation alone does not eliminate hallucinations — \*\*prompt design and capture strategy also matter\*\*.



---



\# Result



These solutions allowed NeuroCam to function as a \*\*continuous real-time visual assistant\*\* instead of a prompt-based vision tool.



The assistant can now:



\* monitor the environment continuously

\* speak when meaningful changes occur

\* support natural voice interaction

\* maintain stability during long mobile sessions



This architecture enables practical \*\*AI-assisted navigation for blind users in real-world environments\*\*.





