// Web-only updates also run in older shells without the native log viewer.
// Persist just the last few transitions, synchronously, before a page can die.
const storageKey = 'folia.ios.page-log.v1';
const limit = 120;
const numberField = /^(click|generation|queue|tracks|failures|imported|added|updated|tiles|position|index|collections|line|column|count|level)=-?\d{1,12}(\.\d{1,3})?$/;
const flagField = /^(backdrop|collection|hasSource|recovery|open|visible)=(true|false)$/;
const stateField = /^(state|tab|view|reason)=[a-zA-Z-]{1,24}$/;
const kindField = /^kind=(navigate|reload|back_forward|prerender|[A-Za-z]*Error|unknown)$/;

export function safePageEvent(line: string): string | undefined {
    const [page, event, ...fields] = line.slice(0, 512).split(' ');
    if (!/^page=\d{1,16}$/.test(page) || !/^(document|app|folder|bravais|playback|player):[a-z-]{1,40}$/.test(event)) return;
    const safe = fields.filter(field => numberField.test(field) || flagField.test(field) ||
        stateField.test(field) || kindField.test(field));
    return [page, event, ...safe.slice(0, 6)].join(' ');
}

let lines: string[] | undefined;
let saved = false;

export function recordPageEvent(line: string) {
    const entry = safePageEvent(line);
    if (!entry) return;
    if (!lines) {
        lines = [];
        try {
            const previous = localStorage.getItem(storageKey);
            if (previous && previous.length <= 32768) {
                lines = previous.split('\n').slice(-limit).filter(row =>
                    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z /.test(row) && safePageEvent(row.slice(25)) === row.slice(25));
            }
        } catch { /* Keep this page's log available even without storage. */ }
    }
    lines.push(new Date().toISOString() + ' ' + entry);
    if (lines.length > limit) lines.shift();
    try {
        localStorage.setItem(storageKey, lines.join('\n'));
        saved = true;
    } catch { saved = false; }
}

export function pageLogSnapshot() {
    return { text: lines?.join('\n') ?? '', saved };
}
