// 生成里程碑 2 的测试素材：24 秒可听 PCM WAV + 与之同基名的 UTF-8 LRC。
// 用法：node test/fixtures/make-m2-fixture.mjs
// 输出目录 test/fixtures/m2/ 只放这两个文件，供「本地 → 导入文件夹」直接选。
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const SAMPLE_RATE = 44100;
const BITS_PER_SAMPLE = 16;
const CHANNELS = 1;
const DURATION_SEC = 24;

// 三段不同频率的持续正弦，段边界插 60ms 高频标记音，便于用耳朵确认拖动落点。
const SEGMENTS = [
  { start: 0, end: 8, hz: 440.0, lyric: '起点' },
  { start: 8, end: 16, hz: 587.33, lyric: '中段' },
  { start: 16, end: 24, hz: 784.0, lyric: '终段' },
];
const MARKER_HZ = 1200.0;
const MARKER_SEC = 0.06;
const SEGMENT_TONE_AMP = 0.22;
const MARKER_AMP = 0.32;
const FADE_SEC = 0.06;

const totalSamples = SAMPLE_RATE * DURATION_SEC;
const pcm = new Uint8Array(totalSamples * CHANNELS * (BITS_PER_SAMPLE / 8));

let peak = 0;
for (let i = 0; i < totalSamples; i += 1) {
  const t = i / SAMPLE_RATE;
  const segment = SEGMENTS.find((s) => t >= s.start && t < s.end) ?? SEGMENTS[SEGMENTS.length - 1];
  const isMarker = SEGMENTS.some((s) => t >= s.start && t < s.start + MARKER_SEC);
  const fade = Math.min(1, (t - segment.start) / FADE_SEC);
  const freq = isMarker ? MARKER_HZ : segment.hz;
  const amp = isMarker ? MARKER_AMP : SEGMENT_TONE_AMP * fade;
  const value = Math.sin(2 * Math.PI * freq * t) * amp;
  peak = Math.max(peak, Math.abs(value));
  const quantized = Math.max(-32768, Math.min(32767, Math.round(value * 32767)));
  pcm[i * 2] = quantized & 0xff;
  pcm[i * 2 + 1] = (quantized >> 8) & 0xff;
}

const header = Buffer.alloc(44);
const dataBytes = pcm.length;
header.write('RIFF', 0, 'ascii');
header.writeUInt32LE(36 + dataBytes, 4);
header.write('WAVE', 8, 'ascii');
header.write('fmt ', 12, 'ascii');
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20); // PCM
header.writeUInt16LE(CHANNELS, 22);
header.writeUInt32LE(SAMPLE_RATE, 24);
header.writeUInt32LE(SAMPLE_RATE * CHANNELS * (BITS_PER_SAMPLE / 8), 28);
header.writeUInt16LE(CHANNELS * (BITS_PER_SAMPLE / 8), 32);
header.writeUInt16LE(BITS_PER_SAMPLE, 34);
header.write('data', 36, 'ascii');
header.writeUInt32LE(dataBytes, 40);

const outDir = join(process.cwd(), 'test', 'fixtures', 'm2');
mkdirSync(outDir, { recursive: true });
const wav = Buffer.concat([header, Buffer.from(pcm)]);
writeFileSync(join(outDir, 'm2-sync.wav'), wav);
const lrc = `${SEGMENTS.map((s) => `[${String(Math.floor(s.start / 60)).padStart(2, '0')}:${String((s.start % 60).toFixed(2)).padStart(5, '0')}]${s.lyric}`).join('\n')}\n`;
writeFileSync(join(outDir, 'm2-sync.lrc'), lrc, 'utf8');

// 回读校验：按 WAV 规范的 little-endian 解析，确认解码器能看到正确时长。
const back = Buffer.from(wav);
console.log(`回读：tag=${back.subarray(0, 4).toString('ascii')}/${back.subarray(8, 12).toString('ascii')}/${back.subarray(12, 16).toString('ascii')}/${back.subarray(36, 40).toString('ascii')} format=${back.readUInt16LE(20)} ch=${back.readUInt16LE(22)} rate=${back.readUInt32LE(24)} bits=${back.readUInt16LE(34)} data=${back.readUInt32LE(40)} file=${back.length}`);
console.log(`回读时长 ${(back.readUInt32LE(40) / back.readUInt32LE(24) / (CHANNELS * (BITS_PER_SAMPLE / 8))).toFixed(2)}s`);
console.log(`m2-sync.wav: ${wav.length} bytes, ${totalSamples} samples @ ${SAMPLE_RATE}Hz/${CHANNELS}ch/${BITS_PER_SAMPLE}bit`);
console.log(`实长 ${(totalSamples / SAMPLE_RATE).toFixed(2)}s，峰值 ${peak.toFixed(3)}（未满幅，无削波）`);
console.log(`检查点：2s→「起点」 10s→「中段」 18s→「终段」`);
console.log(`m2-sync.lrc:\n${lrc}`);
