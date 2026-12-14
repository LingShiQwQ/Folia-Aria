import assert from 'node:assert/strict';
import test from 'node:test';
import { rankNeteaseSongs, readNeteaseSongs } from '../overlay/neteaseSearch.ts';

const songs = [
    { name: '晴天 (原唱 周杰伦)', artists: [{ name: 'RyaVocal' }] },
    { name: '晴天', artists: [{ name: '周杰伦' }] },
    { name: '夜に駆ける', artists: [{ name: 'YOASOBI' }], aliases: ['夜奔'] },
];

test('exact NetEase title and performing artist precede an attributed cover', () => {
    const alias = { name: '晴天', artists: [{ name: 'Jay', alias: ['周杰伦'] }] };
    assert.deepEqual(rankNeteaseSongs([alias, songs[1]], '晴天 周杰伦'), [songs[1], alias]);
    for (const query of ['晴天 周杰伦', '周杰伦 - 晴天', '晴天']) {
        assert.deepEqual(rankNeteaseSongs(songs, query), [songs[1], songs[0]]);
    }
});

test('NetEase search drops unrelated suggestions and retains alias and explicit version matches', () => {
    assert.deepEqual(rankNeteaseSongs(songs, 'FoliaProbe-83e4c992'), []);
    assert.deepEqual(rankNeteaseSongs(songs, '夜奔'), [songs[2]]);
    assert.equal(rankNeteaseSongs(songs, '晴天 RyaVocal')[0], songs[0]);
});

test('CloudSearch returns usable metadata and matches artist aliases and translations', () => {
    const ar = [{ id: 2116, name: '陈奕迅', alias: ['Eason Chan'], tns: ['イーソン・チャン'] }];
    const rows = readNeteaseSongs({ songs: [
        { id: 1, name: '孤勇者', ar },
        { id: 2, name: '十年', ar, al: { id: 3, name: '黑白灰', picUrl: 'http://p1.music.126.net/a.jpg' },
            dt: 205000, tns: ['Ten Years'] },
    ] });
    for (const query of ['十年 Eason Chan', 'Ten Years', '十年 イーソン・チャン']) {
        assert.deepEqual(rankNeteaseSongs(rows, query), [rows[1]]);
    }
    assert.deepEqual(rows[1].album, { id: 3, name: '黑白灰', coverUrl: 'https://p1.music.126.net/a.jpg' });
    assert.equal(rows[1].durationMs, 205000);
});

test('missing artist aliases and extra local credits retain the matching title only', () => {
    const rows = readNeteaseSongs({ songs: [
        { id: 1, name: '十年', artists: [{ id: 2, name: '陈奕迅' }], duration: 205000 },
        { id: 3, name: '红玫瑰', artists: [{ id: 2, name: '陈奕迅' }] },
    ] });
    assert.equal(rows[0].durationMs, 205000);
    assert.deepEqual(rankNeteaseSongs(rows, '十年 Eason Chan'), [rows[0]]);
    assert.deepEqual(rankNeteaseSongs(rows, '十年 陈奕迅 feat. Guest', '十年'), [rows[0]]);
    assert.deepEqual(readNeteaseSongs({ songCount: 0 }), []);
    assert.throws(() => readNeteaseSongs(undefined), /Invalid NetEase/);
});

test('NetEase requires the requested song, not just its artist, album or a common word', () => {
    const rows = [
        { name: '群青', artists: [{ name: 'YOASOBI' }] },
        { name: '其他歌', album: { name: '夜に駆ける' }, artists: [{ name: 'YOASOBI' }] },
        { name: '夜に駆ける', artists: [{ name: 'Cover' }] },
        songs[2],
    ];
    assert.deepEqual(rankNeteaseSongs(rows, '夜に駆ける ＹＯＡＳＯＢＩ'), [songs[2]]);
    assert.deepEqual(rankNeteaseSongs(rows, 'YOASOBI'), [rows[0], rows[1], songs[2]]);
    assert.deepEqual(rankNeteaseSongs(rows, '不存在的歌 YOASOBI'), []);
    assert.deepEqual(rankNeteaseSongs(rows, '夜に駆ける YOASOBI', '夜に駆ける'), [songs[2]]);
    assert.deepEqual(rankNeteaseSongs([{name:'Love Story'}, {name:'I Love You'}], 'I Love You'), [{name:'I Love You'}]);
    assert.deepEqual(rankNeteaseSongs(rows, '   '), []);
});
