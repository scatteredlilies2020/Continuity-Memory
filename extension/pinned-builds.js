export const PINNED_BUILD_REASON = 'pinned-build';

export function isRunningBuild(job) {
    return job?.status === 'queued' || job?.status === 'processing';
}

export function backgroundBuildRows(jobs = []) {
    const latest = new Map();
    for (const job of jobs) {
        if (job.reason !== PINNED_BUILD_REASON) continue;
        const key = JSON.stringify([job.worldId, job.chatKey]);
        const previous = latest.get(key);
        if (!previous || (isRunningBuild(job) !== isRunningBuild(previous)
            ? isRunningBuild(job) : String(job.createdAt) > String(previous.createdAt))) latest.set(key, job);
    }
    return [...latest.values()].sort((a, b) => Number(isRunningBuild(b)) - Number(isRunningBuild(a))
        || String(b.createdAt).localeCompare(String(a.createdAt)));
}

export function buildChatLabel(chatKey) {
    const key = String(chatKey || '');
    const index = key.indexOf(':chat:');
    return (index === -1 ? key : key.slice(index + 6)) || 'this chat';
}

export function buildProgressLabel(job) {
    if (job.status === 'queued') return 'Queued';
    if (job.status === 'processing') {
        if (job.phase === 'chronicle') return `Promoting Chronicles · ${job.chronicle || 0} saved`;
        const done = Math.max(0, Math.min(Number(job.total) || 0, (Number(job.current) || 1) - 1));
        return `${job.connection?.phase === 'retrying' ? 'Retrying' : 'Building Digest'} · ${done}/${job.total} sections finished · ${job.messages || 0} messages saved`;
    }
    const status = job.status === 'complete' ? (job.hierarchyError ? 'Digest complete · Chronicle pending' : 'Batch complete')
        : job.status === 'cancelled' ? 'Stopped' : 'Build failed';
    return `${status} · ${job.messages || 0} messages saved`;
}

export function mountPinnedBuilds({ host, api, getChatKey, getSettings, start }) {
    if (!host) return null;
    const element = (tag, text, className) => {
        const node = document.createElement(tag);
        if (text) node.textContent = text;
        if (className) node.className = className;
        return node;
    };
    const details = element('details', '', 'continuity-pinned-builds');
    const summary = element('summary', 'CM Builds');
    summary.title = 'Continuity Memory background builds across chats';
    const panel = element('div', '', 'continuity-pinned-panel');
    const button = element('button', 'Build this chat in background', 'menu_button');
    button.type = 'button';
    const current = element('small');
    const notice = element('div');
    notice.setAttribute('role', 'status');
    const list = element('div');
    const empty = element('small', 'No background builds started.');
    panel.append(button, current, notice, empty, list);
    details.append(summary, panel);
    host.append(details);

    let jobs = [];
    let supported;
    let preparing = false;
    let loading = false;
    let localUpdate = 0;
    let signature = '';
    let statusError = '';
    const stopping = new Set();
    const tell = text => { notice.textContent = text; };
    function render() {
        const chatKey = getChatKey();
        const settings = getSettings();
        const rows = backgroundBuildRows(jobs);
        const count = rows.filter(isRunningBuild).length;
        summary.textContent = count ? `CM Builds (${count})` : 'CM Builds';
        current.textContent = !chatKey ? 'Open a chat first.' : !settings.enabled ? 'Enable Continuity Memory first.'
            : supported === false ? 'The Continuity Memory server plugin is required.'
                : settings.reviewBeforeCommit ? 'Turn off review-before-saving to use server builds.'
                    : `Current chat: ${buildChatLabel(chatKey)}`;
        const activeHere = jobs.some(job => job.chatKey === chatKey && isRunningBuild(job));
        button.disabled = preparing || !chatKey || !settings.enabled || settings.reviewBeforeCommit || supported !== true || activeHere;
        button.textContent = preparing ? 'Preparing this chat…' : activeHere ? 'Build already running for this chat' : 'Build this chat in background';
        empty.textContent = statusError || 'No background builds started.';
        empty.hidden = !statusError && Boolean(rows.length);
        const nextSignature = JSON.stringify(rows.map(job => [job.id, buildProgressLabel(job), job.error, job.hierarchyError, stopping.has(job.id)]));
        if (signature === nextSignature) return;
        signature = nextSignature;
        list.replaceChildren(...rows.map(job => {
            const row = element('div', '', 'continuity-pinned-row');
            const title = element('strong', buildChatLabel(job.chatKey));
            const progress = element('small', buildProgressLabel(job));
            row.append(title, progress);
            if (job.error || job.hierarchyError) row.append(element('small', job.error || job.hierarchyError));
            if (isRunningBuild(job)) {
                const stop = element('button', stopping.has(job.id) ? 'Stopping…' : 'Stop', 'menu_button');
                stop.type = 'button';
                stop.disabled = stopping.has(job.id);
                stop.setAttribute('aria-label', `Stop background build for ${title.textContent}`);
                stop.onclick = async () => {
                    stopping.add(job.id);
                    render();
                    try {
                        const result = await api.cancelExtractionJob(job.id);
                        if (result.job) {
                            localUpdate++;
                            jobs = jobs.map(item => item.id === job.id ? result.job : item);
                        }
                        tell(`Stop requested for ${title.textContent}. Saved memory is kept.`);
                    } catch (error) { tell(error.message); }
                    finally { stopping.delete(job.id); render(); void refresh(); }
                };
                row.append(stop);
            }
            return row;
        }));
    }

    async function refresh() {
        render();
        if (loading || document.hidden || (!getSettings().enabled && !jobs.some(isRunningBuild))) return;
        loading = true;
        const version = localUpdate;
        try {
            supported ??= Boolean((await api.health()).detachedJobs);
            if (supported) {
                const result = await api.listExtractionJobs();
                if (version === localUpdate) jobs = result.jobs;
            }
            statusError = '';
        } catch (error) { statusError = `Couldn’t refresh builds: ${error.message}`; }
        finally {
            loading = false;
            render();
            if (version !== localUpdate) void refresh();
        }
    }

    button.onclick = async () => {
        const chatKey = getChatKey();
        if (preparing || !chatKey || button.disabled) return;
        preparing = true;
        tell('Preparing the saved message range. Wait for the server to accept before switching chats.');
        render();
        try {
            const result = await start(chatKey);
            if (result.empty) tell('No complete stable Digest batch is waiting in this chat.');
            else {
                localUpdate++;
                jobs = [result.job, ...jobs.filter(job => job.id !== result.job.id)];
                tell(result.existing ? 'This chat already has a server build.'
                    : result.partial ? `Server accepted ${result.submittedMessages} messages. You can switch chats. Return after this batch to start the next.`
                        : 'Server accepted the build. You can switch chats; follow it here.');
            }
        } catch (error) { tell(error.message); }
        finally { preparing = false; render(); void refresh(); }
    };
    details.addEventListener('toggle', () => { if (details.open) void refresh(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
    setInterval(() => { if (details.open || jobs.some(isRunningBuild) || getSettings().enabled) void refresh(); }, 3500);
    void refresh();
    return { render };
}
