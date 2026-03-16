import * as FileSystem from 'expo-file-system/legacy';
import { Action, manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { Image } from 'react-native';
import {
  FRAME_PROCESSING_PROFILES,
  FrameProcessingPreset,
} from './config';

export type NormalizedCapturedPhoto = {
  base64: string;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  preset: FrameProcessingPreset;
  approximateBytesPerPixel: number;
};

const getImageSize = (uri: string): Promise<{ width: number; height: number }> =>
  new Promise((resolve, reject) => {
    Image.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      (error) => reject(error)
    );
  });

const getTargetSize = (
  width: number,
  height: number,
  maxLongEdge: number
): { width: number; height: number } => {
  const longEdge = Math.max(width, height);
  if (longEdge <= maxLongEdge) {
    return { width, height };
  }

  const scale = maxLongEdge / longEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};

const getCenteredCrop = (
  width: number,
  height: number,
  cropFraction: number
): { originX: number; originY: number; width: number; height: number } | null => {
  if (cropFraction >= 0.999) {
    return null;
  }

  const cropWidth = Math.max(1, Math.round(width * cropFraction));
  const cropHeight = Math.max(1, Math.round(height * cropFraction));

  return {
    originX: Math.max(0, Math.round((width - cropWidth) / 2)),
    originY: Math.max(0, Math.round((height - cropHeight) / 2)),
    width: cropWidth,
    height: cropHeight,
  };
};

export async function normalizeCapturedPhoto(
  sourceUri: string,
  preset: FrameProcessingPreset = 'navigation'
): Promise<NormalizedCapturedPhoto> {
  const profile = FRAME_PROCESSING_PROFILES[preset];
  const { width: sourceWidth, height: sourceHeight } = await getImageSize(sourceUri);
  const crop = getCenteredCrop(sourceWidth, sourceHeight, profile.centerCropFraction);
  const workingWidth = crop?.width ?? sourceWidth;
  const workingHeight = crop?.height ?? sourceHeight;
  const targetSize = getTargetSize(workingWidth, workingHeight, profile.maxLongEdge);

  let outputUri: string | null = null;

  try {
    // Professional camera pipelines usually normalize orientation before upload by
    // forcing a decode + re-encode pass so EXIF orientation is baked into pixels.
    const actions: Action[] = [];

    if (crop) {
      actions.push({
        crop: {
          originX: crop.originX,
          originY: crop.originY,
          width: crop.width,
          height: crop.height,
        },
      });
    }

    actions.push({ resize: { width: targetSize.width, height: targetSize.height } });

    let normalized = await manipulateAsync(
      sourceUri,
      actions,
      {
        compress: profile.jpegCompress,
        format: SaveFormat.JPEG,
        base64: true,
      }
    );

    outputUri = normalized.uri;

    // Adaptive re-compression: if frame exceeds size cap, re-encode at lower quality.
    // This prevents high-detail scenes from blowing up latency.
    if (
      profile.maxBase64Length &&
      normalized.base64 &&
      normalized.base64.length > profile.maxBase64Length
    ) {
      const recompressQuality = Math.max(0.4, profile.jpegCompress * 0.65);
      const recompressed = await manipulateAsync(
        normalized.uri,
        [], // no additional transforms, just re-encode
        {
          compress: recompressQuality,
          format: SaveFormat.JPEG,
          base64: true,
        }
      );

      // Clean up intermediate file
      if (outputUri && outputUri !== sourceUri) {
        void FileSystem.deleteAsync(outputUri, { idempotent: true }).catch(() => undefined);
      }
      outputUri = recompressed.uri;
      normalized = recompressed;
    }

    if (!normalized.base64 || normalized.base64.length < profile.minBase64Length) {
      throw new Error(
        `Normalized frame payload too small (${normalized.base64 ? normalized.base64.length : 0})`
      );
    }

    return {
      base64: normalized.base64,
      width: normalized.width,
      height: normalized.height,
      sourceWidth,
      sourceHeight,
      preset,
      approximateBytesPerPixel:
        normalized.width > 0 && normalized.height > 0
          ? (normalized.base64.length * 0.75) / (normalized.width * normalized.height)
          : 0,
    };
  } finally {
    if (outputUri && outputUri !== sourceUri) {
      void FileSystem.deleteAsync(outputUri, { idempotent: true }).catch(() => undefined);
    }
  }
}
