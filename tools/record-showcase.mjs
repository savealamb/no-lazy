#!/usr/bin/env node
// Renders docs/index.html to docs/showcase.mp4, one loop, frame by frame.
//
// The browser's clock is virtual: each step advances it by exactly one frame and then draws,
// so every frame is evenly spaced however long it takes to paint. The page's Web Audio calls go
// into an offline context on the same clock, which keeps the sound sample-accurate with the picture.
//
//   CHROME=/path/to/chrome-headless-shell FFMPEG=/path/to/ffmpeg node tools/record-showcase.mjs
//
// Options (environment): FPS (60), SIZE (1080), THEME (ember), OUT (docs/showcase.mp4), POSTER (docs/showcase.png),
// FRAMES (a folder to keep frames in, so an interrupted run can resume).
// Needs Node.js 22+, chrome-headless-shell and an ffmpeg with libx264.
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME || 'chrome-headless-shell';
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const FPS = Number(process.env.FPS || 60);
const SIZE = Number(process.env.SIZE || 1080);
const THEME = process.env.THEME || 'ember';
const OUT = resolve(process.env.OUT || join(repo, 'docs/showcase.mp4'));
const POSTER = resolve(process.env.POSTER || join(repo, 'docs/showcase.png'));
const RATE = 48000, MAX_SECONDS = 60, FADE = 0.4;
const work = mkdtempSync(join(tmpdir(), 'no-lazy-rec-'));

// Runs in the page before its own script: fixed random numbers, an offline audio context on the page clock.
const PRELOAD = `(() => {
  let s = 0x2f6e2b1;
  Math.random = () => { s |= 0; s = s + 0x6d2b79f5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const oc = new OfflineAudioContext(2, ${RATE * MAX_SECONDS}, ${RATE});
  const fixed = { state: 'running', resume: () => Promise.resolve() };
  const ac = new Proxy(oc, { get(t, k) {
    if (k === 'currentTime') return performance.now() / 1000;
    if (k in fixed) return fixed[k];
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
  window.AudioContext = window.webkitAudioContext = function () { return ac; };
  window.__renderAudio = async seconds => {
    const buf = await oc.startRendering(), n = Math.min(buf.length, Math.round(seconds * ${RATE}));
    const l = buf.getChannelData(0), r = buf.getChannelData(1), pcm = new Int16Array(n * 2);
    for (let i = 0; i < n; i++) { pcm[2 * i] = Math.max(-1, Math.min(1, l[i])) * 32767; pcm[2 * i + 1] = Math.max(-1, Math.min(1, r[i])) * 32767; }
    const b = new Uint8Array(pcm.buffer); let out = '';
    for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(out);
  };
  addEventListener('DOMContentLoaded', () => {
    document.head.append(Object.assign(document.createElement('style'), { textContent: '#hint{display:none}' }));
  });
})()`;

const chrome = spawn(CHROME, [
  '--remote-debugging-port=0', `--user-data-dir=${join(work, 'profile')}`, `--window-size=${SIZE},${SIZE}`,
  '--enable-begin-frame-control', '--run-all-compositor-stages-before-draw', '--disable-new-content-rendering-timeout',
  '--disable-threaded-animation', '--disable-threaded-scrolling', '--disable-checker-imaging', '--disable-image-animation-resync',
  '--hide-scrollbars', '--force-device-scale-factor=1', '--force-color-profile=srgb', '--no-sandbox', 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
const cleanup = () => { try { chrome.kill('SIGKILL'); } catch {} rmSync(work, { recursive: true, force: true }); };
process.on('exit', cleanup);

const wsUrl = await new Promise((res, rej) => {
  let err = '';
  chrome.stderr.on('data', d => { err += d; const m = /DevTools listening on (ws:\/\/\S+)/.exec(err); if (m) res(m[1]); });
  chrome.on('exit', code => rej(new Error(`${CHROME} exited (${code})\n${err}`)));
  chrome.on('error', rej);
});
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('cannot reach the browser')); });
let nextId = 0;
const pending = new Map(), listeners = new Map(), pageErrors = [];
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(`${p.method}: ${m.error.message}`)) : p.res(m.result); return; }
  if (m.method === 'Runtime.exceptionThrown') pageErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) pageErrors.push(m.params.args.map(a => a.value ?? a.description).join(' '));
  const l = listeners.get(m.method); if (l) { listeners.delete(m.method); l(m.params); }
};
const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
  const id = ++nextId; pending.set(id, { res, rej, method }); ws.send(JSON.stringify({ id, method, params, sessionId }));
});
const once = method => new Promise(res => listeners.set(method, res));

const { targetId } = await send('Target.createTarget', { url: 'about:blank', width: SIZE, height: SIZE, enableBeginFrameControl: true });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const cdp = (method, params) => send(method, params, sessionId);
await cdp('Page.enable'); await cdp('Runtime.enable');
await cdp('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 255 } });
await cdp('Page.addScriptToEvaluateOnNewDocument', { source: PRELOAD });
const { virtualTimeTicksBase: base } = await cdp('Emulation.setVirtualTimePolicy', { policy: 'pause', initialVirtualTime: 1e9 });
// Loading needs the clock to move, so the page gets one frame of time while it loads and is then held again.
const loaded = once('Page.loadEventFired'), settled = once('Emulation.virtualTimeBudgetExpired');
cdp('Page.navigate', { url: `${pathToFileURL(join(repo, 'docs/index.html'))}?theme=${THEME}` });
await cdp('Emulation.setVirtualTimePolicy', { policy: 'pauseIfNetworkFetchesPending', budget: 1000 / FPS });
await Promise.all([loaded, settled]);
const evaluate = async expression => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
// Sound on, as a viewer's click would do, and report when the loop comes back round to its first scene.
await evaluate(`document.querySelector('#stage').click();
  window.__seen2 = false; window.__done = false;
  new MutationObserver(() => { const c = document.querySelector('#stage').className; if (c === 's2') __seen2 = true; else if (c === 's1' && __seen2) __done = true; })
    .observe(document.querySelector('#stage'), { attributes: true, attributeFilter: ['class'] });`);

// Frames are kept as files. With FRAMES set to a folder, an interrupted run picks up where it stopped:
// the page replays the same loop and only the missing frames are drawn.
const frameDir = process.env.FRAMES ? resolve(process.env.FRAMES) : join(work, 'frames');
mkdirSync(frameDir, { recursive: true });
const frameFile = i => join(frameDir, String(i).padStart(5, '0') + '.png');

const step = 1000 / FPS;
let frames = 0;
for (; frames < FPS * MAX_SECONDS; frames++) {
  if (frames) {
    const expired = once('Emulation.virtualTimeBudgetExpired');
    await cdp('Emulation.setVirtualTimePolicy', { policy: 'advance', budget: step });
    await expired;
  }
  if (await evaluate('window.__done')) break;
  const have = existsSync(frameFile(frames));
  const { screenshotData } = await cdp('HeadlessExperimental.beginFrame', { frameTimeTicks: base + frames * step, interval: step, noDisplayUpdates: have, ...(have ? {} : { screenshot: { format: 'png', optimizeForSpeed: true } }) });
  if (!have) {
    if (!screenshotData) throw new Error(`frame ${frames} was not drawn`);
    writeFileSync(frameFile(frames) + '.part', Buffer.from(screenshotData, 'base64'));
    renameSync(frameFile(frames) + '.part', frameFile(frames));
  }
  if (frames % FPS === 0) process.stderr.write(`\r${(frames / FPS).toFixed(0)}s`);
}
const seconds = frames / FPS;
process.stderr.write(`\r${frames} frames, ${seconds.toFixed(2)}s\n`);
if (pageErrors.length) throw new Error('the page reported errors:\n' + pageErrors.join('\n'));

const pcm = join(work, 'audio.pcm');
// The offline render only reports back while the page clock is moving, so nudge it along until the sound is ready.
await evaluate(`void __renderAudio(${seconds}).then(a => { window.__audio = a; }, e => { window.__audio = 'error: ' + e; })`);
for (let i = 0; !(await evaluate('typeof window.__audio === "string"')); i++) {
  if (i > 600) throw new Error('the sound did not finish rendering');
  const expired = once('Emulation.virtualTimeBudgetExpired');
  await cdp('Emulation.setVirtualTimePolicy', { policy: 'advance', budget: 20 });
  await expired;
  await new Promise(r => setTimeout(r, 100));
}
const audio = await evaluate('window.__audio');
if (audio.startsWith('error')) throw new Error(audio);
writeFileSync(pcm, Buffer.from(audio, 'base64'));
copyFileSync(frameFile(Math.max(0, frames - Math.round(1.28 * FPS))), POSTER);   // the finale, after the confetti settles
ws.close();

const mux = spawn(FFMPEG, ['-loglevel', 'error', '-y', '-framerate', String(FPS), '-start_number', '0', '-i', join(frameDir, '%05d.png'), '-f', 's16le', '-ar', String(RATE), '-ac', '2', '-i', pcm,
  '-vf', `fade=t=out:st=${(seconds - FADE).toFixed(3)}:d=${FADE}`, '-af', `afade=t=out:st=${(seconds - FADE).toFixed(3)}:d=${FADE}`,
  '-c:v', 'libx264', '-preset', 'slow', '-crf', process.env.CRF || '20', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
  '-r', String(FPS), '-c:a', 'aac', '-b:a', '160k', '-frames:v', String(frames), '-movflags', '+faststart', '-shortest', OUT], { stdio: 'inherit' });
await new Promise((res, rej) => mux.on('exit', c => c ? rej(new Error('ffmpeg failed')) : res()));
console.log(OUT);
process.exit(0);
