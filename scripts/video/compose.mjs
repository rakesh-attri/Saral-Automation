#!/usr/bin/env node
/**
 * Builds the Quick start videos from what `quick-start.video.ts` recorded (SARAL_VIDEO_OUT,
 * default <temp>/saral-video): the Studio windows' videos, the Saral Recorder's browser frames and
 * timeline.json. Writes to docs/quick-start/:
 *   quick-start.mp4        1920x1080, browser and Studio side by side, caption bar, mp4 chapters
 *   quick-start-chapters.md  the chapter list (also embedded in the mp4)
 *   how-to-add-a-step.mp4  a ~30 s clip: right-click a field → Set value… / Assert value… → Save & Run
 *
 *   node scripts/video/compose.mjs
 * Needs ffmpeg and ffprobe on PATH.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.env.SARAL_VIDEO_OUT ?? join(tmpdir(), 'saral-video');
const DOCS = join(root, 'docs', 'quick-start');
const W = 1920;
const H = 1080;
/** Caption bar height at the bottom; the windows fill the area above it. */
const BAR = 150;
const AREA = { w: W, h: H - BAR };
const FPS = 25;
/** Long waits (Sync Metadata, runs) keep this much of their start and end; the rest is cut. */
const KEEP_HEAD = 4;
const KEEP_TAIL = 3;
const BG = '0x1b1d22';

const tl = JSON.parse(readFileSync(join(OUT, 'timeline.json'), 'utf8'));
const run = (cmd, args) =>
  execFileSync(cmd, args, { cwd: OUT, stdio: ['ignore', 'pipe', 'inherit'] });
const ffmpeg = (args) => run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args]);
const probe = (file) =>
  JSON.parse(
    run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration:stream=width,height',
      '-of',
      'json',
      file,
    ]).toString(),
  );
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

// ---- Sources ------------------------------------------------------------------------------------

const t0 = Math.min(...tl.videos.map((v) => v.start));
const video = (role) => tl.videos.find((v) => v.role === role);
const main = video('studio');
const docked = video('docked');
const report = video('report');
if (!main || !docked) throw new Error('timeline.json has no Studio or Docked Recorder video');

const endMs = Math.max(...tl.marks.map((m) => m.t)) + 1000;

/** Screencast frames → one constant-rate video (each frame lasts until the next). */
function framesVideo(dir, out) {
  if (!existsSync(join(OUT, dir))) return null;
  const frames = readdirSync(join(OUT, dir))
    .filter((f) => f.endsWith('.jpg'))
    .map((f) => ({ f, ts: Number(f.slice(0, -4)) * 1000 }))
    .sort((a, b) => a.ts - b.ts);
  if (frames.length === 0) return null;
  const list = frames.map((x, i) => {
    const next = frames[i + 1]?.ts ?? endMs;
    return `file '${dir}/${x.f}'\nduration ${Math.max(0.001, (next - x.ts) / 1000).toFixed(3)}`;
  });
  list.push(`file '${dir}/${frames[frames.length - 1].f}'`);
  writeFileSync(join(OUT, `${dir}.txt`), list.join('\n') + '\n');
  // The window can change size while filming: keep the last frame's size, letterbox the rest.
  const fw = probe(join(OUT, dir, frames[frames.length - 1].f)).streams[0];
  const w = even(fw.width);
  const h = even(fw.height);
  ffmpeg([
    ...['-f', 'concat', '-safe', '0', '-i', `${dir}.txt`],
    ...[
      '-vf',
      `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:-1:-1:color=${BG},fps=${FPS}`,
    ],
    ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', out],
  ]);
  return { path: out, start: frames[0].ts, w, h };
}
const browser = framesVideo('frames', 'browser.mp4');
if (!browser) throw new Error('no browser frames');
const runBrowser = framesVideo('frames-run', 'run-browser.mp4');

/** Where a window's picture sits in its Playwright video (top-left, scaled to fit the size). */
function crop(role) {
  const win =
    role === 'report'
      ? tl.layout?.report && { content: tl.layout.report }
      : tl.layout?.windows?.list?.find((x) =>
          role === 'docked' ? x.url.includes('#recorder') : !x.url.includes('#'),
        );
  const aspect = win ? win.content.width / win.content.height : tl.main.width / tl.main.height;
  const cw = Math.min(tl.main.width, tl.main.height * aspect);
  return { w: even(Math.floor(cw)), h: even(Math.floor(Math.min(tl.main.height, cw / aspect))) };
}

// ---- Timeline: views, captions, chapters, cuts ----------------------------------------------------

const rel = (t) => (t - t0) / 1000;
const marks = tl.marks.map((m) => ({ ...m, s: rel(m.t) }));
const total = rel(endMs) + 2;
const views = marks.filter((m) => m.kind === 'view');

// Cuts: the middle of each long wait.
const cuts = [];
let open = null;
for (const m of marks.filter((x) => x.kind === 'wait')) {
  if (m.text === 'start') open = m.s;
  else if (open !== null) {
    const a = open + KEEP_HEAD;
    const b = m.s - KEEP_TAIL;
    if (b - a > 2) cuts.push([a, b]);
    open = null;
  }
}
/** Time in the cut video for a time in the full recording. */
const cutTime = (s) => s - cuts.reduce((acc, [a, b]) => acc + (s <= a ? 0 : Math.min(s, b) - a), 0);

// ---- Layouts ------------------------------------------------------------------------------------

const fit = (w, h, bw, bh) => {
  const k = Math.min(bw / w, bh / h);
  return { w: even(w * k), h: even(h * k) };
};
const mainCrop = crop('studio');
const dockCrop = crop('docked');
const full = fit(mainCrop.w, mainCrop.h, AREA.w - 40, AREA.h - 20);
// Docked: browser left, Docked Recorder right, same height, centred.
let sideH = AREA.h - 20;
let bw = (browser.w / browser.h) * sideH;
let rw = (dockCrop.w / dockCrop.h) * sideH;
if (bw + rw + 30 > AREA.w) {
  const k = (AREA.w - 30) / (bw + rw);
  sideH *= k;
  bw *= k;
  rw *= k;
}
const side = { h: even(sideH), bw: even(bw), rw: even(rw) };
const sideX = Math.round((AREA.w - side.bw - side.rw - 10) / 2);
const sideY = Math.round((AREA.h - side.h) / 2);

const segs = [];
for (let i = 0; i < views.length; i++)
  segs.push({ v: views[i].text, a: i === 0 ? 0 : views[i].s, b: views[i + 1]?.s ?? total });
const between = (v) =>
  segs
    .filter((x) => x.v === v)
    .map((x) => `between(t,${x.a.toFixed(3)},${x.b.toFixed(3)})`)
    .join('+') || '0';

const inputs = [main, docked, report, browser, runBrowser].filter(Boolean);
const args = [];
for (const v of inputs) args.push('-i', v.path);
const idx = (v) => inputs.indexOf(v);
const offset = (v) => rel(v.start).toFixed(3);
const f = [];
f.push(`color=c=${BG}:s=${W}x${H}:r=${FPS}:d=${total.toFixed(3)}[bg]`);
f.push(
  `[${idx(main)}:v]setpts=PTS-STARTPTS+${offset(main)}/TB,crop=${mainCrop.w}:${mainCrop.h}:0:0,` +
    `scale=${full.w}:${full.h}[m1]`,
);
f.push(
  `[${idx(docked)}:v]setpts=PTS-STARTPTS+${offset(docked)}/TB,crop=${dockCrop.w}:${dockCrop.h}:0:0,` +
    `scale=${side.rw}:${side.h}[d]`,
);
f.push(
  `[${idx(browser)}:v]setpts=PTS-STARTPTS+${offset(browser)}/TB,scale=${side.bw}:${side.h}[b]`,
);
const cx = Math.round((AREA.w - full.w) / 2);
const cy = Math.round((AREA.h - full.h) / 2);
f.push(`[bg][m1]overlay=${cx}:${cy}:eof_action=pass:enable='${between('studio')}'[v1]`);
const both = `${between('docked')}+${between('run')}`;
f.push(`[v1][b]overlay=${sideX}:${sideY}:eof_action=pass:enable='${between('docked')}'[v2a]`);
if (runBrowser) {
  const k = fit(runBrowser.w, runBrowser.h, side.bw, side.h);
  f.push(
    `[${idx(runBrowser)}:v]setpts=PTS-STARTPTS+${offset(runBrowser)}/TB,scale=${k.w}:${k.h}[rb]`,
  );
  const x = sideX + Math.round((side.bw - k.w) / 2);
  const y = sideY + Math.round((side.h - k.h) / 2);
  f.push(`[v2a][rb]overlay=${x}:${y}:eof_action=pass:enable='${between('run')}'[v2]`);
} else f.push('[v2a]null[v2]');
f.push(`[v2][d]overlay=${sideX + side.bw + 10}:${sideY}:eof_action=pass:enable='${both}'[v3]`);
let lastLabel = 'v3';
if (report) {
  const repCrop = crop('report');
  const fitRep = fit(repCrop.w, repCrop.h, AREA.w - 40, AREA.h - 20);
  f.push(
    `[${idx(report)}:v]setpts=PTS-STARTPTS+${offset(report)}/TB,crop=${repCrop.w}:${repCrop.h}:0:0,` +
      `scale=${fitRep.w}:${fitRep.h}[r]`,
  );
  const rx = Math.round((AREA.w - fitRep.w) / 2);
  const ry = Math.round((AREA.h - fitRep.h) / 2);
  f.push(`[v3][r]overlay=${rx}:${ry}:eof_action=pass:enable='${between('report')}'[v4]`);
  lastLabel = 'v4';
}
f.push(`[${lastLabel}]drawbox=x=0:y=${AREA.h}:w=${W}:h=${BAR}:color=0x111216:t=fill[v5]`);
f.push(`[v5]drawbox=x=0:y=${AREA.h}:w=${W}:h=4:color=0xe88c1e:t=fill[v6]`);
f.push(`[v6]subtitles=captions.ass:fontsdir=.[out]`);

// ---- Captions (ASS) -------------------------------------------------------------------------------

const assTime = (s) => {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const sec = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};
const esc = (t) => t.replace(/\\/g, '\\\\').replace(/\{/g, '(').replace(/\}/g, ')');
const chapters = marks.filter((m) => m.kind === 'chapter');
const captions = marks.filter((m) => m.kind === 'caption');
const ass = [
  '[Script Info]',
  'ScriptType: v4.00+',
  `PlayResX: ${W}`,
  `PlayResY: ${H}`,
  'WrapStyle: 0',
  '',
  '[V4+ Styles]',
  'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
  // ASS colours are &HAABBGGRR.
  'Style: Chapter,Segoe UI Semibold,30,&H001E8CE8,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,60,60,0,1',
  'Style: Caption,Segoe UI,40,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,60,60,0,1',
  'Style: Brand,Segoe UI Semibold,26,&H00B0B0B0,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,9,60,60,0,1',
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
];
const n = chapters.length;
for (let i = 0; i < n; i++) {
  const c = chapters[i];
  const end = chapters[i + 1]?.s ?? total;
  ass.push(
    `Dialogue: 0,${assTime(c.s)},${assTime(end)},Chapter,,0,0,0,,{\\pos(60,${AREA.h + 18})}${i + 1}/${n} · ${esc(c.text)}`,
  );
}
for (let i = 0; i < captions.length; i++) {
  const c = captions[i];
  const end = captions[i + 1]?.s ?? total;
  ass.push(
    `Dialogue: 0,${assTime(c.s)},${assTime(end)},Caption,,0,0,0,,{\\pos(60,${AREA.h + 62})}${esc(c.text)}`,
  );
}
ass.push(
  `Dialogue: 0,${assTime(0)},${assTime(total)},Brand,,0,0,0,,{\\pos(${W - 60},${AREA.h + 22})}SaralAutomation · Quick start`,
);
writeFileSync(join(OUT, 'captions.ass'), ass.join('\n') + '\n');

// ---- Render: full recording, then cut the long waits ------------------------------------------

writeFileSync(join(OUT, 'graph.txt'), f.join(';\n'));
ffmpeg([
  ...args,
  ...['-/filter_complex', 'graph.txt', '-map', '[out]', '-t', total.toFixed(3)],
  ...[
    '-r',
    String(FPS),
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
  ],
  'full.mp4',
]);
const keep = cuts.length
  ? `select='not(${cuts.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`).join('+')})',setpts=N/FRAME_RATE/TB`
  : 'null';
ffmpeg([
  ...['-i', 'full.mp4', '-vf', keep, '-r', String(FPS)],
  ...['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', 'cut.mp4'],
]);
const length = Number(probe(join(OUT, 'cut.mp4')).format.duration);

// ---- Chapters: mp4 metadata and a markdown list ---------------------------------------------------

const chap = chapters.map((c, i) => ({
  title: c.text,
  start: cutTime(c.s),
  end: i + 1 < n ? cutTime(chapters[i + 1].s) : length,
}));
const meta = [';FFMETADATA1', 'title=SaralAutomation Quick start', ''];
for (const c of chap)
  meta.push(
    '[CHAPTER]',
    'TIMEBASE=1/1000',
    `START=${Math.round(c.start * 1000)}`,
    `END=${Math.round(c.end * 1000)}`,
    `title=${c.title.replace(/([=;#\\])/g, '\\$1')}`,
    '',
  );
writeFileSync(join(OUT, 'chapters.txt'), meta.join('\n'));
mkdirSync(DOCS, { recursive: true });
ffmpeg([
  ...[
    '-i',
    'cut.mp4',
    '-i',
    'chapters.txt',
    '-map',
    '0:v',
    '-map_metadata',
    '1',
    '-map_chapters',
    '1',
  ],
  ...['-c', 'copy', '-movflags', '+faststart', join(DOCS, 'quick-start.mp4')],
]);
const mmss = (s) =>
  `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const md = [
  '# Quick start video: chapters',
  '',
  'Video: [quick-start.mp4](quick-start.mp4) (1920x1080, chapters embedded). Short clip:',
  '[how-to-add-a-step.mp4](how-to-add-a-step.mp4).',
  '',
  '| Time | Chapter |',
  '| ---- | ------- |',
  ...chap.map((c) => `| ${mmss(c.start)} | ${c.title} |`),
  '',
  'Rebuild: `npx playwright test -c scripts/video/playwright.config.ts`, then',
  '`node scripts/video/compose.mjs` (records against the Dev org; see the header of',
  '`scripts/video/quick-start.video.ts`).',
  '',
];
writeFileSync(join(DOCS, 'quick-start-chapters.md'), md.join('\n'));

// ---- Short clip: How to add a step --------------------------------------------------------------

const clip = marks.filter((m) => m.kind === 'clip');
const a = cutTime(clip.find((m) => m.text === 'start')?.s ?? 0) - 1;
let b = cutTime(clip.find((m) => m.text === 'end')?.s ?? a + 30) + 1;
if (b - a < 28) b = a + 30;
const dur = b - a;
const title = [
  ...ass.slice(0, ass.indexOf('[Events]') + 2),
  `Dialogue: 0,${assTime(0)},${assTime(dur)},Brand,,0,0,0,,{\\pos(${W - 60},${AREA.h + 60})}How to add a step`,
];
writeFileSync(join(OUT, 'clip.ass'), title.join('\n') + '\n');
ffmpeg([
  ...['-ss', a.toFixed(3), '-t', dur.toFixed(3), '-i', 'cut.mp4'],
  ...[
    '-vf',
    `subtitles=clip.ass,fade=t=in:st=0:d=0.6,fade=t=out:st=${(dur - 0.8).toFixed(3)}:d=0.8`,
  ],
  ...['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p'],
  ...['-movflags', '+faststart', join(DOCS, 'how-to-add-a-step.mp4')],
]);

for (const file of ['quick-start.mp4', 'how-to-add-a-step.mp4']) {
  const p = join(DOCS, file);
  if (!existsSync(p)) throw new Error(`missing ${p}`);
  const info = probe(p);
  console.log(
    `${file}: ${info.streams[0].width}x${info.streams[0].height}, ${Number(info.format.duration).toFixed(1)} s`,
  );
}
console.log(`chapters: ${chap.length}; cuts: ${cuts.length}`);
