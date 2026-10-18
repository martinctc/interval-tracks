/**
 * Cover art for a published track.
 *
 * The only part of cover generation that touches the filesystem: decode the MP3
 * to PCM, take its spectrum, hand the bands to the pure drawing code in
 * cover.mjs, write an SVG. Kept separate so the drawing stays testable without
 * ffmpeg, and so a publish can reuse an existing cover instead of re-analysing
 * an unchanged file.
 */
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { log } from '../util/logger.mjs';
import { decodeToPcm } from '../audio/ffmpeg.mjs';
import { logBands, pcmToFloats } from '../audio/fft.mjs';
import { coverSvg } from './cover.mjs';

/**
 * Analysis rate. 11 kHz is plenty to place 64 bands up to 16 kHz, and it keeps a
 * 12-minute track's decode to about 16 MB instead of 65 MB.
 */
const ANALYSIS_RATE = 11025;

/** How much of the track to analyse, and where in it. */
const WINDOW = { startSec: 0, durationSec: 45 };

export function coverPathFor(outDir, slug) {
  return path.join(outDir, 'covers', `${slug}.svg`);
}

/**
 * Bands for one audio file, or null if it cannot be analysed.
 *
 * Never throws: a track that fails analysis should publish with no cover rather
 * than fail the whole publish, because the cover is decoration and the audio is
 * the product. The reason is logged.
 */
export function bandsForFile(file) {
  try {
    const pcm = decodeToPcm({ input: file, sampleRate: ANALYSIS_RATE, ...WINDOW });
    const samples = pcmToFloats(pcm);
    const bands = logBands({ samples, sampleRate: ANALYSIS_RATE, bands: 64 });
    // A silent window produces a flat, meaningless picture. Say so instead of
    // drawing one.
    const peak = Math.max(...bands);
    if (peak < 0.05) {
      log.warn(`  ${path.basename(file)}: spectrum is silent, skipping its cover`);
      return null;
    }
    return bands;
  } catch (err) {
    log.warn(`  ${path.basename(file)}: could not analyse for cover art (${err.message}); publishing without one`);
    return null;
  }
}

/**
 * Write `covers/<slug>.svg` for a track, reusing an existing file unless forced.
 *
 * @returns {Promise<{src: string, bytes: number} | null>} for the manifest
 */
export async function writeCover({ file, outDir, slug, accent, seed, force = false }) {
  const target = coverPathFor(outDir, slug);
  if (!force) {
    const { exists, stat } = await import('../util/fs.mjs');
    if (await exists(target)) return { src: `covers/${slug}.svg`, bytes: (await stat(target)).size };
  }

  const bands = bandsForFile(file);
  if (!bands) return null;

  const svg = coverSvg({ bands, accent, seed });
  await writeFile(target, svg, 'utf8');
  return { src: `covers/${slug}.svg`, bytes: Buffer.byteLength(svg) };
}