export type FrameProcessingPreset =
  | 'recovery'
  | 'navigation'
  | 'navigationDetail'
  | 'reading'
  | 'readingDetail';

export type FrameProcessingProfile = {
  maxLongEdge: number;
  jpegCompress: number;
  minBase64Length: number;
  centerCropFraction: number;
  /** If the base64 output exceeds this length, re-compress at lower quality. */
  maxBase64Length?: number;
};

export const FRAME_PROCESSING_PROFILES: Record<FrameProcessingPreset, FrameProcessingProfile> = {
  recovery: {
    maxLongEdge: 960,
    jpegCompress: 0.76,
    minBase64Length: 800,
    centerCropFraction: 1,
    maxBase64Length: 70000,
  },
  navigation: {
    maxLongEdge: 720,
    jpegCompress: 0.75,
    minBase64Length: 1000,
    centerCropFraction: 1,
    maxBase64Length: 65000,
  },
  navigationDetail: {
    maxLongEdge: 960,
    jpegCompress: 0.82,
    minBase64Length: 1200,
    centerCropFraction: 0.84,
    maxBase64Length: 95000,
  },
  reading: {
    maxLongEdge: 1280,
    jpegCompress: 0.85,
    minBase64Length: 1200,
    centerCropFraction: 1,
    maxBase64Length: 150000,
  },
  readingDetail: {
    maxLongEdge: 1440,
    jpegCompress: 0.90,
    minBase64Length: 1400,
    centerCropFraction: 0.62,
    maxBase64Length: 200000,
  },
};
