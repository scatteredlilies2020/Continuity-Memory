export const PINNED_BUILD_REASON = 'pinned-build';

export function isRunningBuild(job) {
    return job?.status === 'queued' || job?.status === 'processing';
}

export function isPinnedBuild(job) {
    return job?.pinned === true || job?.reason === PINNED_BUILD_REASON;
}

export function backgroundBuildRows(jobs = []) {
    const latest = new Map();
    for (const job of jobs) {
        if (!isPinnedBuild(job)) continue;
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
        return `${job.connection?.phase === 'retrying' ? 'Retrying' : 'Building Digest'} · ${job.messages || 0} messages saved`;
    }
    const status = job.status === 'complete' ? (job.hierarchyError ? 'Digest complete · Chronicle pending' : 'Build complete')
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
    const button = element('button', 'Lock this chat', 'menu_button');
    button.type = 'button';
    button.setAttribute('aria-label', 'Build Lock for this chat');
    const current = element('small');
    const notice = element('div');
    notice.setAttribute('role', 'status');
    const details = element('details');
    const summary = element('summary', 'Locked builds');
    const list = element('div');
    details.append(summary, list);
    host.append(button, current, notice, details);

    let jobs = [];
    let supported;
    let preparing = false;
    let loading = false;
    let localUpdate = 0;
    let signature = '';
    let statusError = '';
    const stopping = new Set();
    const tell = text => { notice.textContent = text; };
    async function stopBuild(job) {
        if (stopping.has(job.id)) return;
        stopping.add(job.id);
        render();
        try {
            const result = await api.cancelExtractionJob(job.id);
            if (result.job) {
                localUpdate++;
                jobs = jobs.map(item => item.id === job.id ? result.job : item);
            }
            tell(`Stopping the locked build for ${buildChatLabel(job.chatKey)}. Saved memory is kept.`);
        } catch (error) { tell(error.message); }
        finally { stopping.delete(job.id); render(); void refresh(); }
    }
    function render() {
        const chatKey = getChatKey();
        const settings = getSettings();
        const rows = backgroundBuildRows(jobs).filter(job => job.chatKey !== chatKey || !isRunningBuild(job));
        const count = rows.filter(isRunningBuild).length;
        details.hidden = !rows.length;
        summary.textContent = count ? `Other locked builds (${count} running)` : 'Recent locked builds';
        const activeHere = jobs.find(job => job.chatKey === chatKey && isRunningBuild(job));
        const locked = isPinnedBuild(activeHere);
        const busy = locked && stopping.has(activeHere.id);
        const state = locked ? `Locked to this chat · ${buildProgressLabel(activeHere)}. You can switch chats.`
            : !chatKey ? 'Open a chat first.' : !settings.enabled ? 'Enable Continuity Memory first.'
            : supported === false ? 'The Continuity Memory server plugin is required.'
                : settings.reviewBeforeCommit ? 'Turn off review-before-saving to use server builds.'
                    : supported !== true ? (statusError || 'Checking server…')
                        : activeHere ? `Build in progress · ${buildProgressLabel(activeHere)}. Lock it to keep this build.`
                            : 'Builds the full eligible backlog for this chat while you visit other chats.';
        current.textContent = state;
        button.disabled = Boolean(locked ? busy : preparing || !chatKey || !settings.enabled
            || settings.reviewBeforeCommit || supported !== true);
        button.setAttribute('aria-pressed', String(locked));
        button.textContent = locked ? (busy ? 'Removing lock…' : 'Remove build lock')
            : preparing ? 'Locking build…' : activeHere ? 'Lock running build' : 'Lock this chat';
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
                const stop = element('button', stopping.has(job.id) ? 'Removing lock…' : 'Remove lock', 'menu_button');
                stop.type = 'button';
                stop.disabled = stopping.has(job.id);
                stop.setAttribute('aria-label', `Remove build lock for ${title.textContent}`);
                stop.onclick = () => stopBuild(job);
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
        const locked = jobs.find(job => job.chatKey === chatKey && isPinnedBuild(job) && isRunningBuild(job));
        if (locked) return stopBuild(locked);
        if (preparing || !chatKey || button.disabled) return;
        preparing = true;
        tell('Starting background build…');
        render();
        try {
            const result = await start(chatKey);
            if (result.empty) tell('This chat is caught up. No eligible Digest or Chronicle work is waiting.');
            else {
                localUpdate++;
                jobs = [result.job, ...jobs.filter(job => job.id !== result.job.id)];
                tell(!isRunningBuild(result.job) ? 'The build has already finished. No build is locked.'
                    : !isPinnedBuild(result.job) ? 'The previous build is stopping. Try locking again once it stops.'
                    : result.existing ? 'Running build locked without restarting. The remaining backlog is queued; you can switch chats.'
                        : 'Build locked. You can switch chats; the build will continue until it’s caught up.');
            }
        } catch (error) { tell(error.message); }
        finally { preparing = false; render(); void refresh(); }
    };
    details.addEventListener('toggle', () => { if (details.open) void refresh(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
    setInterval(() => { if (details.open || jobs.some(isRunningBuild) || getSettings().enabled) void refresh(); }, 3500);
    void refresh();
    return { refresh, render };
}
