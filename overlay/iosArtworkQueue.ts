type Listener = (ok: boolean) => void;
type Job = { url: string; listeners: Map<Listener, number>; image?: HTMLImageElement; timeout?: ReturnType<typeof setTimeout> };

// One queue per size class. A late cancellation must never delete a new job
// for the same URL. Use subscriber priority so a visible duplicate wins.
export function artworkQueue(limit: number) {
    const jobs = new Map<string, Job>();
    let running = 0;
    function finish(job: Job, ok: boolean) {
        if (jobs.get(job.url) !== job) return;
        jobs.delete(job.url);
        if (job.image) {
            clearTimeout(job.timeout);
            running--;
            if (!ok) job.image.removeAttribute('src');
        }
        for (const listener of job.listeners.keys()) listener(ok);
        pump();
    }
    function pump() {
        while (running < limit) {
            let next: Job | undefined;
            let priority = -1;
            for (const job of jobs.values()) {
                if (job.image) continue;
                const score = Math.max(...job.listeners.values());
                if (score > priority) {
                    next = job;
                    priority = score;
                }
            }
            if (!next) return;
            const job = next;
            running++;
            const image = job.image = new Image();
            image.decoding = 'async';
            job.timeout = setTimeout(() => finish(job, false), 15000);
            image.src = job.url;
            void image.decode().then(() => finish(job, true), () => finish(job, false));
        }
    }
    return (url: string, priority: number, listener: Listener) => {
        const job: Job = jobs.get(url) ?? { url, listeners: new Map() };
        jobs.set(url, job);
        job.listeners.set(listener, priority);
        queueMicrotask(pump);
        return () => {
            job.listeners.delete(listener);
            if (!job.listeners.size) finish(job, false);
        };
    };
}
