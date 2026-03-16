import GeminiClient from './gemini-client/GeminiClient';
import { ChangeDetector } from './ChangeDetector';
import { OrientationData } from './gemini/types';

/**
 * HeartbeatManager - Manages intelligent frame sending for continuous visual context
 * 
 * PROACTIVE VISION STRATEGY:
 * 1. Background Context: Frames are sent silently when changes are minor.
 * 2. Smart Pulsing: When a SIGNIFICANT change occurs (scene cut, light change, new object),
 *    we trigger a "Vision Turn" (activityStart -> frame -> activityEnd).
 *    This forces the model to evaluate the new visual state and speak if relevant.
 * 
 * Rate limiting:
 * - Only pulses when model is idle (not generating)
 * - Respects minimum interval to avoid flooding
 */
// A gyro angular-velocity magnitude (rad/s) above this threshold signals a deliberate
// scene cut (e.g. ceiling → cage). At this point we preempt the post-response cooldown
// so the user gets a response as soon as the model sees the new scene.
const LARGE_MOTION_THRESHOLD_RAD_S = 1.8;
// How far back to look for peak gyro magnitude. Using a window lets us catch the pan
// even if the camera has already settled by the time the change is detected.
const GYRO_PEAK_WINDOW_MS = 500;

export class HeartbeatManager {
  private geminiClient: GeminiClient;
  private changeDetector: ChangeDetector;
  // Fallback timeout fires at maxIntervalMs to ensure keepalive frames are sent
  // even when no new frames arrive from the camera pipeline.
  private keepaliveTimerId: ReturnType<typeof setTimeout> | null = null;

  private config = {
    minIntervalMs: 300,      // Minimum time between frame checks
    maxIntervalMs: 1000,     // Force context update every 1 second
    changeThreshold: 0.20,   // 20% change triggers a pulse
  };

  private lastSendTime = 0;
  private latestFrame: string | null = null;
  private latestOrientation: OrientationData | undefined = undefined;
  private lastOrientationTime = 0;
  private isRunning = false;
  // Rolling window of angular velocity magnitudes for scene-cut detection
  private recentGyroSamples: { time: number; magnitude: number }[] = [];

  constructor(client: GeminiClient, options?: Partial<typeof this.config>) {
    this.geminiClient = client;
    this.config = { ...this.config, ...options };
    this.changeDetector = new ChangeDetector(this.config.changeThreshold);
  }

  start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.scheduleKeepalive();
  }

  stop(): void {
    this.isRunning = false;
    this.clearKeepalive();
    this.changeDetector.reset();
    this.recentGyroSamples = [];
  }

  private clearKeepalive(): void {
    if (this.keepaliveTimerId) {
      clearTimeout(this.keepaliveTimerId);
      this.keepaliveTimerId = null;
    }
  }

  private scheduleKeepalive(): void {
    this.clearKeepalive();
    if (!this.isRunning) return;
    this.keepaliveTimerId = setTimeout(() => {
      this.keepaliveTimerId = null;
      this.checkAndSendFrame();
      this.scheduleKeepalive();
    }, this.config.maxIntervalMs);
  }
  
  /**
   * Queue a new frame for processing
   * @param base64Frame - Base64 encoded JPEG image
   * @param orientation - Optional device orientation data (Euler angles)
   */
  queueFrame(base64Frame: string, orientation?: OrientationData): void {
    this.latestFrame = base64Frame;

    // Compute angular velocity from consecutive orientation samples for scene-cut detection
    if (orientation) {
      const now = Date.now();
      if (this.latestOrientation) {
        const dt = (now - this.lastOrientationTime) / 1000; // seconds
        if (dt > 0 && dt < 1) {
          // Approximate angular velocity from Euler angle deltas
          const dBeta = orientation.beta - this.latestOrientation.beta;
          const dGamma = orientation.gamma - this.latestOrientation.gamma;
          const mag = Math.sqrt(dBeta * dBeta + dGamma * dGamma) / dt;
          this.recentGyroSamples.push({ time: now, magnitude: mag });
          const cutoff = now - GYRO_PEAK_WINDOW_MS;
          this.recentGyroSamples = this.recentGyroSamples.filter(s => s.time > cutoff);
        }
      }
      this.lastOrientationTime = now;
    }
    this.latestOrientation = orientation;

    // Evaluate immediately — no polling delay
    this.checkAndSendFrame();
    // Reset keepalive timer since we just processed a frame
    this.scheduleKeepalive();
  }
  
  /**
   * Check if we should send a frame
   */
  private checkAndSendFrame(): void {
    // Basic readiness checks
    if (!this.latestFrame) return;
    if (!this.geminiClient.isSessionReady()) return;
    
    // If the model is currently speaking/generating or user speech is active,
    // DO NOT interrupt with a vision pulse. Send background context only.
    const isBusy = this.geminiClient.isGenerating();
    const isUserTurnActive = this.geminiClient.isUserTurnActive();
    
    const now = Date.now();
    const timeSinceLastSend = now - this.lastSendTime;
    
    // Respect minimum interval
    if (timeSinceLastSend < this.config.minIntervalMs) return;
    
    // Check for significant visual change
    const hasChange = this.changeDetector.hasSignificantChange(this.latestFrame);
    
    // Force frame send after max interval even without change (to keep visual context fresh)
    const forceFrame = timeSinceLastSend >= this.config.maxIntervalMs;

    if ((hasChange || forceFrame) && isUserTurnActive) {
      // During active PTT/server user speech handoff, do not send either proactive
      // nudges or background context. Those frames can be folded into the same turn
      // and make the model answer the scene instead of the spoken request.
      this.lastSendTime = now;
      // console.log('⛔ [VISION BLOCKED]: user speech/PTT handoff active, suppressing heartbeat frame');
      return;
    }
    
    if (hasChange || forceFrame) {
      this.lastSendTime = now;
      
      // Get current orientation (may be null if not provided)
      const orientation = this.latestOrientation;

      if (hasChange && !isBusy && !this.geminiClient.isUserTurnActive()) {
        // SCENARIO 1: Significant change + Idle Model -> TRIGGER PULSE
        // This is the "Proactive" part. We force the model to look.
        //
        // If the gyro shows a large angular velocity in the recent window, this is a
        // deliberate scene cut (user panning). Bypass the post-response cooldown so the
        // model responds to the new scene immediately instead of waiting up to 1200ms.
        const peakGyro = this.recentGyroSamples.reduce((max, s) => Math.max(max, s.magnitude), 0);
        const isSceneCut = peakGyro >= LARGE_MOTION_THRESHOLD_RAD_S;
        const triggered = this.geminiClient.triggerVisionTurn(this.latestFrame, orientation, isSceneCut, true);
        if (triggered) {
          // console.log('👁️ [VISION TRIGGER]: Significant visual change detected');
        }
      } else {
        // SCENARIO 2: No change (just keepalive) OR Model Busy -> SEND CONTEXT ONLY
        // Don't interrupt, just update the model's eyes.
        // // console.log('[HeartbeatManager] Sending background context frame');
        this.geminiClient.sendRealtimeInput(this.latestFrame, orientation);
      }
    }
  }
  
  /**
   * Update configuration
   */
  updateConfig(options: Partial<typeof this.config>): void {
    this.config = { ...this.config, ...options };
    if (options.changeThreshold) {
      this.changeDetector = new ChangeDetector(this.config.changeThreshold);
    }
  }
}
