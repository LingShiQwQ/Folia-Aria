// 查行索引回归（文档第 4(a) 节验收）：索引版必须与上游原倒扫实现逐点一致，
// 保留同起点、重叠行、renderEndTime 延长、间奏 -1、null 行、乱序、NaN/±Infinity 语义。
import test from 'node:test';
import assert from 'node:assert/strict';
import { findLatestActiveLineIndexIndexed, findLatestActiveLineIndexLinear } from '../overlay/lyricLineIndex.ts';

const line = (startTime, endTime, renderEndTime) => (
    renderEndTime === undefined
        ? { startTime, endTime }
        : { startTime, endTime, renderHints: { renderEndTime } }
);

// 与上游 appPlaybackHelpers.findLatestActiveLineIndex 相同的固定语例。
const sampleLines = [
    line(0, 2),
    line(2, 4),
    line(4, 6.5, 9),        // renderEndTime 把显示延长到 9s
    null,                   // 空行
    line(10, 12),
    line(10, 14),           // 同起点重叠行
    line(20, 22),
];

test('empty lyrics return -1', () => {
    assert.equal(findLatestActiveLineIndexIndexed([], 5), -1);
    assert.equal(findLatestActiveLineIndexLinear([], 5), -1);
});

test('before first line and interlude return -1', () => {
    assert.equal(findLatestActiveLineIndexIndexed(sampleLines, -1), -1);
    assert.equal(findLatestActiveLineIndexIndexed(sampleLines, 7.5), 2);   // renderEndTime 仍覆盖
    assert.equal(findLatestActiveLineIndexIndexed(sampleLines, 9.5), -1);  // 间奏
    assert.equal(findLatestActiveLineIndexIndexed(sampleLines, 15), -1);
});

test('renderEndTime extends the visible window', () => {
    assert.equal(findLatestActiveLineIndexIndexed(sampleLines, 4.5), 2);
    assert.equal(findLatestActiveLineIndexIndexed(sampleLines, 6.6), 2);   // 2 号行 renderEndTime=9 仍覆盖
    assert.equal(findLatestActiveLineIndexIndexed(sampleLines, 9.2), -1);  // 超过 renderEndTime 且下一行未开始
});

test('same-start overlapping lines pick the rightmost match', () => {
    assert.equal(findLatestActiveLineIndexIndexed(sampleLines, 11), 5);
    assert.equal(findLatestActiveLineIndexIndexed(sampleLines, 13), 5);
});

test('null lines are skipped and unsorted arrays fall back to linear', () => {
    const withNulls = [null, line(0, 2)];
    assert.equal(findLatestActiveLineIndexIndexed(withNulls, 1), 1);
    const unsorted = [line(10, 12), line(0, 2)];
    assert.equal(findLatestActiveLineIndexIndexed(unsorted, 11), 0);
    assert.equal(findLatestActiveLineIndexIndexed(unsorted, 1), 1);
});

test('degenerate times keep the original semantics', () => {
    for (const time of [NaN, Infinity, -Infinity, 0, -0.0001]) {
        assert.equal(findLatestActiveLineIndexIndexed(sampleLines, time), findLatestActiveLineIndexLinear(sampleLines, time), `time=${time}`);
    }
    // 退化窗口：start 与 end 都是 -Infinity 的行在 -Infinity 时刻命中。
    const degenerate = [{ startTime: -Infinity, endTime: -Infinity }];
    assert.equal(findLatestActiveLineIndexIndexed(degenerate, -Infinity), findLatestActiveLineIndexLinear(degenerate, -Infinity));
    // NaN 结束时间在线性扫描里恒不命中。
    const nanEnd = [{ startTime: 0, endTime: NaN }];
    assert.equal(findLatestActiveLineIndexIndexed(nanEnd, 1), -1);
    assert.equal(findLatestActiveLineIndexLinear(nanEnd, 1), -1);
});

test('fuzz: indexed matches linear on random lyrics and times', () => {
    let seed = 0x2b7e1516;
    const random = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 0x100000000;
    };
    for (let round = 0; round < 400; round += 1) {
        const count = Math.floor(random() * 24);
        const lines = [];
        let cursor = 0;
        for (let index = 0; index < count; index += 1) {
            if (random() < 0.1) {
                lines.push(null);
                continue;
            }
            if (random() < 0.3) cursor = random() * 200;      // 制造乱序
            else cursor += random() * 4;
            const duration = random() * 3;
            const extended = random() < 0.25 ? cursor + duration + random() * 5 : undefined;
            lines.push(line(cursor, cursor + duration, extended));
        }
        for (let query = 0; query < 60; query += 1) {
            const time = random() < 0.1
                ? [NaN, Infinity, -Infinity, -5, 0][Math.floor(random() * 5)]
                : random() * 220 - 10;
            assert.equal(
                findLatestActiveLineIndexIndexed(lines, time),
                findLatestActiveLineIndexLinear(lines, time),
                `round=${round} time=${time} lines=${JSON.stringify(lines)}`,
            );
        }
    }
});

test('large sorted library: every boundary and inter-sample query matches linear', () => {
    const lines = [];
    for (let index = 0; index < 4000; index += 1) lines.push(line(index * 2, index * 2 + 1.5));
    for (let index = 0; index < 4000; index += 1) {
        for (const time of [index * 2 - 0.001, index * 2, index * 2 + 0.75, index * 2 + 1.5, index * 2 + 1.501]) {
            assert.equal(findLatestActiveLineIndexIndexed(lines, time), findLatestActiveLineIndexLinear(lines, time), `index=${index} time=${time}`);
        }
    }
});

test('in-place growth of a cached array rebuilds the index', () => {
    const lines = [line(0, 2), line(4, 6)];
    assert.equal(findLatestActiveLineIndexIndexed(lines, 5), 1);
    lines.push(line(8, 10));                                   // WeakMap 缓存长度失配 → 重建
    assert.equal(findLatestActiveLineIndexIndexed(lines, 9), 2);
    assert.equal(findLatestActiveLineIndexIndexed(lines, 11), -1);
});

test('a single line with a NaN start uses the linear result', () => {
    const lines = [line(NaN, 10)];
    assert.equal(findLatestActiveLineIndexLinear(lines, 1), 0);
    assert.equal(findLatestActiveLineIndexIndexed(lines, 1), 0);
});
