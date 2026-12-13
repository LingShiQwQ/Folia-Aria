import assert from 'node:assert/strict';
import test from 'node:test';
import { rankNeteaseSongs } from '../overlay/neteaseSearch.ts';

const songs = [
    { name: '晴天 (原唱 周杰伦)', artists: [{ name: 'RyaVocal' }] },
    { name: '晴天', artists: [{ name: '周杰伦' }] },
    { name: '夜に駆ける', artists: [{ name: 'YOASOBI' }], alias: ['夜奔'] },
];

test('exact NetEase title and performing artist precede an attributed cover', () => {
    for (const query of ['晴天 周杰伦', '周杰伦 - 晴天', '晴天']) {
        assert.deepEqual(rankNeteaseSongs(songs, query), [songs[1], songs[0]]);
    }
});

test('NetEase search drops unrelated suggestions and retains alias and explicit version matches', () => {
    assert.deepEqual(rankNeteaseSongs(songs, 'FoliaProbe-83e4c992'), []);
    assert.deepEqual(rankNeteaseSongs(songs, '夜奔'), [songs[2]]);
    assert.equal(rankNeteaseSongs(songs, '晴天 RyaVocal')[0], songs[0]);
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
