import * as FileSystem from 'expo-file-system/legacy';

export class GeminiClientLogger {
  private readonly logFilePath = FileSystem.documentDirectory + 'gemini_logs.txt';
  private readonly enableFileLogging = __DEV__ && process.env.EXPO_PUBLIC_ENABLE_GEMINI_FILE_LOGS === 'true';
  private readonly enableVerboseFileLogging = __DEV__ && process.env.EXPO_PUBLIC_ENABLE_GEMINI_VERBOSE_FILE_LOGS === 'true';
  private readonly maxBufferedLogEntries = 200;
  private readonly logFlushIntervalMs = 1500;

  private logBuffer: string[] = [];
  private logFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private isFlushingLogs = false;

  constructor() {
    if (this.enableFileLogging) {
      this.clearLogFile();
    }
  }

  private async clearLogFile() {
    try {
      await FileSystem.writeAsStringAsync(this.logFilePath, '');
      console.log(`[GeminiClient] Log file cleared: ${this.logFilePath}`);
    } catch (e) {
      console.warn('[GeminiClient] Failed to clear log file', e);
    }
  }

  private enqueueFileLog(level: 'DEBUG' | 'WARN' | 'ERROR', message: string, ...args: any[]) {
    if (!this.enableFileLogging) {
      return;
    }

    const safeArgs = args
      .map((a) => {
        try {
          return typeof a === 'string' ? a : JSON.stringify(a);
        } catch {
          return '[unserializable]';
        }
      })
      .join(' ');

    const timestamp = new Date().toISOString();
    this.logBuffer.push(`[${timestamp}] ${level}: ${message}${safeArgs ? ` ${safeArgs}` : ''}`);

    if (this.logBuffer.length > this.maxBufferedLogEntries) {
      this.logBuffer.splice(0, this.logBuffer.length - this.maxBufferedLogEntries);
    }

    if (this.logBuffer.length >= 20) {
      this.flushLogBuffer();
      return;
    }

    if (!this.logFlushTimer) {
      this.logFlushTimer = setTimeout(() => {
        this.logFlushTimer = null;
        this.flushLogBuffer();
      }, this.logFlushIntervalMs);
    }
  }

  async flushLogBuffer() {
    if (!this.enableFileLogging || this.isFlushingLogs || this.logBuffer.length === 0) {
      return;
    }

    this.isFlushingLogs = true;
    const pending = this.logBuffer.splice(0, this.logBuffer.length);

    try {
      await FileSystem.writeAsStringAsync(
        this.logFilePath,
        `${pending.join('\n')}\n`,
        { encoding: 'utf8', append: true } as any
      );
    } catch (e) {
      console.warn('[GeminiClient] Failed to flush log buffer', e);
      this.logBuffer = pending.concat(this.logBuffer).slice(-this.maxBufferedLogEntries);
    } finally {
      this.isFlushingLogs = false;
    }
  }

  cancelScheduledFlush() {
    if (this.logFlushTimer) {
      clearTimeout(this.logFlushTimer);
      this.logFlushTimer = null;
    }
  }

  logDebug(message: string, ...args: any[]) {
    // console.log(`[GeminiClient] ${message}`, ...args);
    if (this.enableVerboseFileLogging) {
      this.enqueueFileLog('DEBUG', message, ...args);
    }
  }

  logWarn(message: string, ...args: any[]) {
    console.warn(`[GeminiClient] ${message}`, ...args);
    this.enqueueFileLog('WARN', message, ...args);
  }

  logError(message: string, ...args: any[]) {
    console.error(`[GeminiClient] ${message}`, ...args);
    this.enqueueFileLog('ERROR', message, ...args);
  }
}
