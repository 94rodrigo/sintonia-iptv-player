import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { path as ffmpeg } from '@ffmpeg-installer/ffmpeg';

// Test pattern and beeps generated here, so there is no third-party content.
export const mediaDir = path.resolve(import.meta.dirname, '../.cache/media');

const run = promisify(execFile);
const encode = (...args) =>
  run(ffmpeg, ['-y', '-v', 'error', ...args], { cwd: mediaDir, maxBuffer: 1024 * 1024 });

const SUBTITLES = Array.from({ length: 12 }, (_, i) => {
  const time = (seconds) => new Date(seconds * 1000).toISOString().slice(11, 23).replace('.', ',');
  return `${i + 1}\n${time(i * 5)} --> ${time(i * 5 + 4)}\nFaixa embutida ${i + 1}: ação\n`;
}).join('\n');

/** The only kind of video that the Chromium 68 of the computer plays. */
export async function makeSmokeVideo() {
  const file = path.join(mediaDir, 'smoke.webm');
  if (existsSync(file)) return;
  mkdirSync(mediaDir, { recursive: true });
  await encode(
    ...['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=60', '-c:v', 'libvpx'],
    ...['-deadline', 'realtime', '-cpu-used', '8', '-b:v', '400k', '-g', '50', 'smoke-new.webm'],
  );
  // Only a whole file gets the name that the next run looks for.
  renameSync(path.join(mediaDir, 'smoke-new.webm'), file);
}

/** Live channels with Portuguese (beeps) and English (a continuous tone). */
async function makeTwoAudios() {
  if (existsSync(path.join(mediaDir, 'two-audios-1'))) return;
  const segments = (name) => [
    ...['-f', 'hls', '-hls_time', '4', '-hls_list_size', '0'],
    ...['-hls_segment_filename', `hls/${name}-%d.ts`, `hls/${name}.m3u8`],
  ];
  const tone = ['-f', 'lavfi', '-i', 'sine=frequency=1200:duration=60'];
  await Promise.all([
    encode(
      ...['-i', 'avc.mp4', ...tone, '-map', '0:v', '-map', '0:a', '-map', '1:a'],
      ...['-c:v', 'copy', '-bsf:v', 'h264_mp4toannexb', '-c:a', 'aac', '-ac', '2'],
      ...['-metadata:s:a:0', 'language=por', '-metadata:s:a:1', 'language=eng'],
      ...['-f', 'mpegts', '-muxrate', '4M', 'live-two-audios.ts'],
    ),
    encode('-i', 'avc.mp4', '-map', '0:v', '-c', 'copy', ...segments('video')),
    encode('-i', 'avc.mp4', '-map', '0:a', '-c', 'copy', ...segments('por')),
    encode(...tone, '-c:a', 'aac', '-ac', '2', ...segments('eng')),
  ]);
  writeFileSync(path.join(mediaDir, 'two-audios-1'), '');
}

/** Ten minutes with the time on the picture, to go forward, stop and come back. */
async function makeFilms() {
  if (existsSync(path.join(mediaDir, 'film.mkv'))) return;
  await encode(
    ...['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25:duration=600'],
    ...['-f', 'lavfi', '-i', 'sine=frequency=440:beep_factor=4:duration=600'],
    ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '50'],
    ...['-b:v', '1500k', '-maxrate', '1500k', '-bufsize', '3M'],
    ...['-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-movflags', '+faststart', 'film.mp4'],
  );
  await encode(
    ...['-i', 'film.mp4', '-f', 'lavfi', '-i', 'sine=frequency=1200:duration=600'],
    ...['-map', '0:v', '-map', '0:a', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-ac', '2'],
    ...['-metadata:s:a:0', 'language=por', '-metadata:s:a:1', 'language=eng', 'film-new.mkv'],
  );
  // Only a whole pair counts for the next run.
  renameSync(path.join(mediaDir, 'film-new.mkv'), path.join(mediaDir, 'film.mkv'));
}

export async function makeMedia() {
  await makeBase();
  await Promise.all([makeTwoAudios(), makeFilms()]);
}

async function makeBase() {
  if (existsSync(path.join(mediaDir, 'done-2'))) return;
  mkdirSync(path.join(mediaDir, 'hls'), { recursive: true });
  writeFileSync(path.join(mediaDir, 'subtitles.srt'), SUBTITLES);
  await encode(
    ...['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=60'],
    ...['-f', 'lavfi', '-i', 'sine=frequency=440:beep_factor=4:duration=60'],
    ...['-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-level', '4.1'],
    ...['-pix_fmt', 'yuv420p', '-g', '60', '-sc_threshold', '0'],
    ...['-b:v', '3M', '-maxrate', '3M', '-bufsize', '3M'],
    ...['-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', 'avc.mp4'],
  );
  await Promise.all([
    encode(
      ...['-i', 'avc.mp4', '-i', 'subtitles.srt'],
      // A continuous, higher tone, so that a change of track can be heard.
      ...['-f', 'lavfi', '-i', 'sine=frequency=1200:duration=60'],
      ...['-map', '0:v', '-map', '0:a', '-map', '2:a', '-map', '1:s'],
      ...['-c:v', 'copy', '-c:a:0', 'ac3', '-c:a:1', 'aac', '-c:s', 'srt'],
      ...['-metadata:s:a:0', 'language=por', '-metadata:s:a:1', 'language=eng'],
      ...['-metadata:s:s:0', 'language=por', 'avc-ac3.mkv'],
    ),
    encode('-i', 'avc.mp4', '-c:v', 'copy', '-c:a', 'dca', '-strict', '-2', 'avc-dts.mkv'),
    encode(
      ...['-i', 'avc.mp4', '-c', 'copy', '-bsf:v', 'h264_mp4toannexb'],
      ...['-f', 'mpegts', '-muxrate', '4M', 'live.ts'],
    ),
    encode(
      ...['-i', 'avc.mp4', '-c', 'copy', '-f', 'hls', '-hls_time', '4', '-hls_list_size', '0'],
      ...['-hls_segment_filename', 'hls/%d.ts', 'hls/index.m3u8'],
    ),
    encode(
      ...['-i', 'avc.mp4', '-c:v', 'libx265', '-preset', 'ultrafast', '-b:v', '3M'],
      ...['-x265-params', 'log-level=error', '-c:a', 'eac3', 'hevc-eac3.mkv'],
    ),
  ]);
  writeFileSync(path.join(mediaDir, 'done-2'), '');
}
