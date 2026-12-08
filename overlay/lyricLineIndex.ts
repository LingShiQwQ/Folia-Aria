// folia-ios: 歌词查行的时间索引。上游 findLatestActiveLineIndex 每帧从最后一行倒扫，
// 最坏要遍历整首歌词；这里为同一个歌词数组建立按 startTime 排序的时间索引（WeakMap 按
// 数组身份缓存），先二分出最后一个 start <= time 的行，再用 max-ends 段树在 [0, c] 内
// 找最右 end >= time 的行，每帧开销 O(log n)。语义与原函数完全一致：同起点、重叠行、
// renderEndTime 延长显示、间奏/未开始返回 -1、null 行跳过；乱序或含 null 的数组回退
// 原线性扫描，NaN/±Infinity 时间也走线性扫描保持原语义。
// 本模块无运行时依赖，可被 node --test 直接 import（对照实现保留给回归测试）。

export interface LyricLineIndexLike {
    startTime: number;
    endTime: number;
    renderHints?: { renderEndTime?: number } | null;
}

export type LyricLinesLike = ReadonlyArray<LyricLineIndexLike | null | undefined>;

/** 上游 appPlaybackHelpers.ts 的原实现，保留作测试对照基准。 */
export const findLatestActiveLineIndexLinear = (lines: LyricLinesLike, time: number): number => {
    for (let index = lines.length - 1; index >= 0; index -= 1) {
        const line = lines[index];
        if (!line || time < line.startTime) {
            continue;
        }
        if (time <= (line.renderHints?.renderEndTime ?? line.endTime)) {
            return index;
        }
    }
    return -1;
};

interface LineIndex {
    count: number;
    /** 每行的 startTime（NaN 行会让 sorted=false 走线性兜底）。 */
    starts: Float64Array;
    /** 0 基堆布局的最大段树（4n 填充），叶值 = 每行显示结束时间。 */
    tree: Float64Array;
    sorted: boolean;
}

const indexCache = new WeakMap<object, LineIndex>();

const lineEnd = (line: LyricLineIndexLike): number => {
    const end = line.renderHints?.renderEndTime ?? line.endTime;
    // NaN 结束时间在线性扫描里 `time <= NaN` 恒 false，映射成 -Infinity 后段树等价；
    // ±Infinity 原样保留（Float64Array 可存），保证 `time <= end` 语义不变。
    return Number.isNaN(end) ? -Infinity : end;
};

const buildIndex = (lines: LyricLinesLike): LineIndex => {
    const count = lines.length;
    const starts = new Float64Array(count);
    const ends = new Float64Array(count);
    let sorted = true;
    for (let index = 0; index < count; index += 1) {
        const line = lines[index];
        if (!line) {
            sorted = false;
            continue;
        }
        starts[index] = line.startTime;
        ends[index] = lineEnd(line);
        if (Number.isNaN(starts[index]) || (index > 0 && starts[index] < starts[index - 1])) {
            sorted = false;
        }
    }
    const tree = new Float64Array(Math.max(4, 4 * count));
    const fill = (node: number, lo: number, hi: number): number => {
        if (lo === hi) {
            tree[node] = ends[lo];
            return tree[node];
        }
        const mid = (lo + hi) >> 1;
        tree[node] = Math.max(fill(2 * node + 1, lo, mid), fill(2 * node + 2, mid + 1, hi));
        return tree[node];
    };
    if (count > 0) {
        fill(0, 0, count - 1);
    }
    const index: LineIndex = { count, starts, tree, sorted };
    indexCache.set(lines as object, index);
    return index;
};

/** 在 [0, right] 内找最右一行使 end >= time；段树剪枝保证 O(log n)。 */
const searchRightmost = (tree: Float64Array, node: number, lo: number, hi: number, right: number, time: number): number => {
    if (lo > right || tree[node] < time) {
        return -1;
    }
    if (lo === hi) {
        return lo;
    }
    const mid = (lo + hi) >> 1;
    // 0 基堆布局：左孩子 2n+1 覆盖 [lo, mid]，右孩子 2n+2 覆盖 [mid+1, hi]（与 fill 一致）。
    const inRight = searchRightmost(tree, 2 * node + 2, mid + 1, hi, right, time);
    return inRight !== -1 ? inRight : searchRightmost(tree, 2 * node + 1, lo, mid, right, time);
};

export const findLatestActiveLineIndexIndexed = (lines: LyricLinesLike, time: number): number => {
    if (lines.length === 0) {
        return -1;
    }
    // 原函数对 NaN 恒 -1、±Infinity 只有退化窗口才可能命中；这些时间交给线性扫描最稳。
    if (!Number.isFinite(time)) {
        return findLatestActiveLineIndexLinear(lines, time);
    }
    let index = indexCache.get(lines as object);
    if (!index || index.count !== lines.length) {
        index = buildIndex(lines);
    }
    if (!index.sorted) {
        return findLatestActiveLineIndexLinear(lines, time);
    }
    // 二分：最后一个 start <= time 的行下标（原语义里 start > time 的行全部跳过）。
    let lo = 0;
    let hi = index.count - 1;
    let candidate = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (index.starts[mid] <= time) {
            candidate = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    if (candidate < 0) {
        return -1;
    }
    return searchRightmost(index.tree, 0, 0, index.count - 1, candidate, time);
};
