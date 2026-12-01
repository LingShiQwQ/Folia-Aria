import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronRight, FolderOpen, Music2, Pause, Play, Plus, SkipBack, SkipForward } from 'lucide-react';
import type { LocalSong, SongResult } from './types';
import { importIosNativeLibrary } from './services/localMusicService';
import { hasNativeFolderPicker } from './services/iosLocalMusic';
import { currentTime } from './stores/motionSignals';
import { markSeekRelease } from './services/seekTrace';
import { createRangeSeekGesture } from './services/rangeSeek';
import './iosMusic.css';

type Props = {
    songs: LocalSong[];
    song: SongResult | null | undefined;
    playing: boolean;
    stage: boolean;
    duration: number;
    refresh: () => Promise<void> | void;
    play: (song: LocalSong) => Promise<void>;
    openStage: () => void;
    openLibrary: () => void;
    openFull: () => void;
    toggle: () => void;
    previous: () => void;
    next: () => void;
    seek: (time: number) => void;
    children: ReactNode;
};

function stamp(seconds: number) {
    const n = Math.max(0, Math.floor(seconds || 0));
    return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
}

function Scrubber({ duration, seek }: Pick<Props, 'duration' | 'seek'>) {
    const [elapsed, setElapsed] = useState(() => Math.floor(currentTime.get()));
    const [preview, setPreview] = useState<number | null>(null);
    useEffect(() => currentTime.on('change', t => setElapsed(Math.floor(t))), []);
    const gesture = useRef(createRangeSeekGesture()).current;
    const commit = (value: number, releasedAt?: number) => {
        markSeekRelease('ios-scrubber', value, releasedAt);
        seek(value);
        setPreview(null);
    };
    const position = preview ?? elapsed;
    return <label className="ios-seek"><span>{stamp(position)}</span><input aria-label="播放进度" type="range"
        min={0} max={duration || 0} step="0.1" disabled={!duration} value={Math.min(position, duration || 0)}
        onPointerDown={e => { gesture.start(e.currentTarget.valueAsNumber); e.currentTarget.setPointerCapture(e.pointerId); }}
        onInput={e => { const value = e.currentTarget.valueAsNumber; if (gesture.dragging) setPreview(value); gesture.input(value, commit); }}
        onPointerUp={e => { gesture.release(e.currentTarget.valueAsNumber, commit); setPreview(null); }}
        onPointerCancel={() => { gesture.reset(); setPreview(null); }}
        onKeyDown={() => gesture.reset()}
    /><span>{stamp(duration)}</span></label>;
}

export default function IosMusic(p: Props) {
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [query, setQuery] = useState('');
    const folderImport = hasNativeFolderPicker();
    useEffect(() => { void p.refresh(); }, [p.refresh]);
    async function add() {
        if (busy) return;
        setBusy(true);
        setMessage('');
        try {
            const added = await importIosNativeLibrary('picker', setMessage);
            await p.refresh();
            if (added.length) setQuery('');
        } catch (e) {
            setMessage(e instanceof Error ? e.message : String(e));
        } finally { setBusy(false); }
    }
    const playButton = <button aria-label={p.playing ? '暂停' : '播放'} onClick={p.toggle}>{p.playing ? <Pause/> : <Play/>}</button>;
    const filtered = p.songs.filter(s => (s.title + ' ' + s.fileName + ' ' + (s.importedMetadata.artistNames?.join('、') || '')).toLowerCase().includes(query.trim().toLowerCase()));
    return <main className={'ios-music' + (p.stage ? ' stage-open' : '')}>
        <section className="ios-library">
            <header><h1>曲库</h1><button onClick={p.openFull}>完整界面</button></header>
            <div className="ios-tools"><input type="search" aria-label="搜索本地歌曲" placeholder="搜索歌曲" value={query} onChange={e => setQuery(e.target.value)}/>
                <button className="ios-add" onClick={add} disabled={busy}><Plus size={18}/>{busy ? '导入中' : folderImport ? '扫描文件夹' : '导入歌曲'}</button></div>
            {message && <p role="status">{message}</p>}
            <div className="ios-list">{!p.songs.length ? <div className="ios-empty"><FolderOpen size={36}/><h2>曲库里还没有歌曲</h2><p>{folderImport ? '在“文件”中把歌曲放入 Folia-Aria/Music，再点“扫描文件夹”。也可以直接选择已有音乐目录。' : '从“文件”选择音频，可同时选取同名 LRC 歌词。'}</p></div>
                : !filtered.length ? <p>没有匹配的歌曲</p> : filtered.map(s => <button className="ios-track" key={s.id} onClick={() => { void p.play(s).catch(e => setMessage(String(e))); }}>
                    <Music2 size={21}/><span><strong>{s.title || s.fileName}</strong><small>{s.importedMetadata.artistNames?.join('、') || s.fileName}</small></span><ChevronRight size={17}/></button>)}</div>
            {p.song && !p.stage && <footer><button className="ios-now" onClick={p.openStage}><strong>{p.song.name}</strong><small>正在播放 · 查看歌词</small></button>{playButton}</footer>}
        </section>
        {p.stage && <section className="ios-stage"><div className="ios-canvas">{p.children}</div>
            <header><button onClick={p.openLibrary}><ArrowLeft size={18}/>曲库</button></header>
            <div className="ios-transport"><strong>{p.song?.name}</strong><Scrubber duration={p.duration} seek={p.seek}/>
                <div><button aria-label="上一首" onClick={p.previous}><SkipBack/></button>{playButton}<button aria-label="下一首" onClick={p.next}><SkipForward/></button></div></div>
        </section>}
    </main>;
}
