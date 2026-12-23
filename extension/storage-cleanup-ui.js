import { cleanupRequest, describePlan, planIsEmpty, planStorageCleanup } from './storage-cleanup.js?storage-cleanup=1&voyage=1';

// Which memory each chat uses, and which embedding model each source is set to.
export function classificationOptions(settings) {
    return {
        chatWorlds: settings?.chatWorlds || {},
        embeddingModels: {
            vllm: settings?.embeddingProxyModel,
            openrouter: settings?.embeddingOpenRouterModel,
            voyage: settings?.embeddingVoyageModel,
        },
    };
}

// The review flow without a DOM: scan, classify, hand the plan to the dialog,
// then delete exactly what was confirmed. Deletion is always the server
// validating an explicit list; this module never adds items of its own.
export function bindStorageCleanupControls({ api, button, status, getSettings, saveSettings, refreshWorlds, review }) {
    if (!button || !status || !review) return;
    let pending = false;
    button.addEventListener('click', async () => {
        if (pending) return;
        pending = true;
        button.disabled = true;
        status.textContent = 'Scanning stored memory and embedding indexes…';
        let deleted = 0;
        try {
            const plan = planStorageCleanup(await api.getStorageUsage(), classificationOptions(getSettings()));
            if (planIsEmpty(plan)) {
                status.textContent = 'Nothing unused: every memory is attached to a chat and every embedding index belongs to one.';
                return;
            }
            status.textContent = describePlan(plan);
            await review(plan, {
                remove: async selection => {
                    const request = cleanupRequest(selection);
                    const result = await api.cleanupStorage(request);
                    const memories = result.removed.filter(item => item.kind === 'memory').map(item => item.id);
                    deleted += result.removed.length;
                    // A chat bound in the meantime lets go of it, and a portable copy inside a chat file
                    // must not bring back a memory the user deleted here.
                    if (memories.length) {
                        const settings = getSettings();
                        for (const [chatKey, boundId] of Object.entries(settings.chatWorlds || {})) {
                            if (memories.includes(boundId)) delete settings.chatWorlds[chatKey];
                        }
                        settings.deletedWorldIds = [...new Set([...(settings.deletedWorldIds || []), ...memories])].slice(-1000);
                        saveSettings();
                    }
                    await refreshWorlds();
                    return result;
                },
            });
        } catch (error) {
            status.textContent = error?.status === 404
                ? 'Restart SillyTavern with the updated server plugin to review unused storage.' : error?.message || String(error);
        } finally {
            if (deleted) status.textContent = 'Selected items were deleted. Open the review again to rescan.';
            pending = false;
            button.disabled = false;
        }
    });
}
