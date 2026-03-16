/**
 * ChangeDetector - Detects significant visual changes between frames
 *
 * Strategy: combine two fast signals that are more stable than raw base64 sampling:
 * 1. **Size delta** — JPEG file size correlates with scene complexity/content.
 *    A significant size change usually means the scene changed.
 * 2. **Sparse block sampling** — sample a few fixed-offset blocks of base64 and
 *    compare char-by-char.  Blocks are taken from different regions of the JPEG
 *    bitstream (start, middle, end) so they capture header metadata, mid-frequency
 *    DCT data, and tail entropy.
 *
 * Both signals are cheap (no decoding, no Buffer allocation) and together give a
 * much more reliable change signal than the old approach of sampling every Nth char.
 */
export class ChangeDetector {
  private changeThreshold: number;
  private lastLength = 0;
  private lastBlocks: string[] = [];

  // Number of fixed-position blocks to sample
  private static readonly BLOCK_COUNT = 6;
  // Characters per block
  private static readonly BLOCK_SIZE = 32;

  constructor(threshold: number = 0.15) {
    this.changeThreshold = threshold;
  }

  hasSignificantChange(base64Frame: string): boolean {
    const len = base64Frame.length;
    const blocks = this.sampleBlocks(base64Frame);

    if (this.lastLength === 0) {
      this.lastLength = len;
      this.lastBlocks = blocks;
      return true; // First frame always triggers
    }

    // Signal 1: relative size change (0..1)
    const sizeDelta = Math.abs(len - this.lastLength) / Math.max(this.lastLength, 1);

    // Signal 2: block mismatch ratio (0..1)
    let totalChars = 0;
    let mismatches = 0;
    for (let b = 0; b < blocks.length; b++) {
      const prev = this.lastBlocks[b] || '';
      const curr = blocks[b];
      const minLen = Math.min(prev.length, curr.length);
      for (let i = 0; i < minLen; i++) {
        totalChars++;
        if (prev[i] !== curr[i]) mismatches++;
      }
      // Length difference counts as mismatch
      totalChars += Math.abs(prev.length - curr.length);
      mismatches += Math.abs(prev.length - curr.length);
    }

    const blockDelta = totalChars > 0 ? mismatches / totalChars : 0;

    // Weighted combination: size delta is a strong signal for scene cuts,
    // block delta catches subtler content changes.
    const combinedDelta = sizeDelta * 0.4 + blockDelta * 0.6;
    const hasChanged = combinedDelta >= this.changeThreshold;

    if (hasChanged) {
      this.lastLength = len;
      this.lastBlocks = blocks;
    }

    return hasChanged;
  }

  /**
   * Sample fixed-position blocks from the base64 string.
   * Positions are spread evenly across the string to capture different
   * regions of the JPEG bitstream.
   */
  private sampleBlocks(base64: string): string[] {
    const len = base64.length;
    if (len < ChangeDetector.BLOCK_SIZE * 2) {
      return [base64];
    }

    const blocks: string[] = [];
    const step = Math.max(1, Math.floor((len - ChangeDetector.BLOCK_SIZE) / (ChangeDetector.BLOCK_COUNT - 1)));

    for (let i = 0; i < ChangeDetector.BLOCK_COUNT; i++) {
      const offset = Math.min(i * step, len - ChangeDetector.BLOCK_SIZE);
      blocks.push(base64.slice(offset, offset + ChangeDetector.BLOCK_SIZE));
    }

    return blocks;
  }

  reset(): void {
    this.lastLength = 0;
    this.lastBlocks = [];
  }
}
