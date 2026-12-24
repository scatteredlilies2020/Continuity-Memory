import { LEGACY_DIGEST_RESCAN_MESSAGE } from './legacy-support.js';
import { chronicleContextShare, chronicleLayerCapacity, chronicleTokenTarget, normalizeChronicleLayerCapacity, renderChronicleFrontier } from './chronicle.js?auto-capacity=1';
import { createChronicleTokenMeter, formatChronicleTokenStatus } from './chronicle-token-meter.js';
import { characters, getMaxContextSize, getRequestHeaders, saveChatConditional, this_chid } from '/script.js';
import { getContext } from '/scripts/st-context.js';
import { getTokenCountAsync, getTokenizerModel } from '/scripts/tokenizers.js';
import { ConnectionManagerRequestService } from '/scripts/extensions/shared.js';
import { SECRET_KEYS, secret_state, writeSecret } from '/scripts/secrets.js';
import { POPUP_RESULT, POPUP_TYPE, Popup } from '/scripts/popup.js';
import { api } from './api.js?pending-recovery=1&storage-recovery=1&storage-conversion=1&build-memory-budget=3&build-lock=1&library-read-timeout=1&auto-capacity=1&mobile-resume=1';
import { bindStorageConversionControls } from './storage-conversion-ui.js';
import { buildNextChronicle, generateContinuationRecap, commitMemoryCorrection, continueQueue, eraseAllMemory, getLatestDigestUndoStatus, getProcessingCoverage, getTailRollbackStatus, loadBoundWorld, maybeAutoExtract, repairDivergedBranch, repairTailRollback, restartHierarchyFromDigest, restartDigestFromScratch, reviewMemoryCorrection, testExtractor, undoLatestDigest } from './engine.js?v=0.15.0-testing.30&belief-wording=4&pending-recovery=1&output-recovery=2&mobile-recovery=1&output-planning=1&health-status=1&provenance-recovery=2&storage-recovery=1&historical-recall=1&continuity-recheck=1&storage-conversion=1&chronicle-defer=3&digest-narrative=1&build-memory-budget=3&custom-effort=1&pinned-builds=7&continuation-recap=1&recap-budget=1&events-rule=1&auto-capacity=1&mobile-resume=1&voyage=1';
import { freshResetResiduals, worldCounts } from './memory-model.js?historical-recall=1&stored-replay=1&profile-owner=2&auto-capacity=1';
import { clearPortableSnapshot, embedWorldInChat, getPortableSnapshot } from './portable.js?belief-wording=4&pending-recovery=1&historical-recall=1&events-rule=1&voyage=1';
import { buildMemoryPrompt } from './retrieval.js?v=0.15.0-testing.30&belief-wording=4&historical-recall=1&raw-tail-recall=1&events-rule=1&auto-capacity=1';
import { clearRetrievalExpansionCache, expandRetrievalTerms } from './semantic-retrieval.js?v=0.15.0-testing.30&belief-wording=4&bounded-recall=1&pending-recovery=1&retrieval-json=1&output-planning=1&health-status=1&provenance-recovery=2&storage-recovery=1&historical-recall=1&continuity-recheck=1&storage-conversion=1&chronicle-defer=3&digest-narrative=1&build-memory-budget=3&custom-effort=1&pinned-builds=7&recap-budget=1&events-rule=1&auto-capacity=1&embedding-resume=1&mobile-resume=1&voyage=1';
import { resolveRetrievalAssist } from './retrieval-assist.js?bounded-recall=1&catchup-gate=1&embedding-resume=1&hidden-timeout=1&lookup-restart=1&longer-timeouts=1';
import { sanitizeChatExport } from './chat-sanitizer.js?attachment-history=1';
import { MEMORY_VIEW_CATEGORIES, memoryViewerPage } from './memory-viewer.js?historical-recall=1&auto-capacity=1';
import { describeMemoryEdit } from './memory-edit.js?historical-recall=1&auto-capacity=1';
import { createMemoryEditForm } from './memory-edit-form.js';
import { commitManualMemoryEdit } from './engine.js?v=0.15.0-testing.30&belief-wording=4&pending-recovery=1&output-recovery=2&mobile-recovery=1&output-planning=1&health-status=1&provenance-recovery=2&storage-recovery=1&historical-recall=1&continuity-recheck=1&storage-conversion=1&chronicle-defer=3&digest-narrative=1&build-memory-budget=3&custom-effort=1&pinned-builds=7&continuation-recap=1&recap-budget=1&events-rule=1&auto-capacity=1&mobile-resume=1&voyage=1';
import { formatCorrectionPreview } from './memory-correction.js?historical-recall=1&auto-capacity=1';
import { digestRepairInstruction } from './digest-repair.js';
import { formatRecheckPreview } from './continuity-recheck.js?auto-capacity=1';
import { reviewContinuityAlignment, commitContinuityAlignment, undoContinuityAlignment } from './engine.js?v=0.15.0-testing.30&belief-wording=4&pending-recovery=1&output-recovery=2&mobile-recovery=1&output-planning=1&health-status=1&provenance-recovery=2&storage-recovery=1&historical-recall=1&continuity-recheck=1&storage-conversion=1&chronicle-defer=3&digest-narrative=1&build-memory-budget=3&custom-effort=1&pinned-builds=7&continuation-recap=1&recap-budget=1&events-rule=1&auto-capacity=1&mobile-resume=1&voyage=1';
import { resolveCorrectionResponseTokens } from './correction-policy.js?pending-recovery=1';
import { normalizeExtractionOutputTokens } from './memory-response-policy.js?pending-recovery=1';
import { createContinuationPackage, prepareContinuationWorld } from './continuation-handoff.js?historical-recall=1&recap=1&raw-tail=1&verbatim=1&recap-budget=1&auto-capacity=1';
import { canAddContinuationRecap, continuationRecapPrompt, CONTINUATION_RECAP_SYSTEM, createContinuationRecapMessage, selectContinuationDialogue, validateContinuationDialogue, validateContinuationRecap } from './continuation-recap.js?raw-tail=1&verbatim=1&recap-budget=1&auto-capacity=1';
import { continuationRawTailStart } from './context-reducer.js?belief-wording=4&prepared-recall=1&pending-recovery=1&output-planning=1&health-status=1&provenance-recovery=2&storage-recovery=1&historical-recall=1&continuity-recheck=1&storage-conversion=1&chronicle-defer=3&digest-narrative=1&build-memory-budget=3&custom-effort=1&pinned-builds=7&raw-tail=1&recap-budget=1&raw-tail-recall=1&events-rule=1&auto-capacity=1&mobile-resume=1&voyage=1';
import { selectContinuationVerbatim } from './continuation-verbatim.js';
import { ATTACHMENT_HISTORY_KEY, assertAttachmentMetadataWritable, attachmentSelection, loadPreviousAttachment, readAttachmentHistory, saveAttachmentSwitch, verifyAttachmentRestore } from './attachment-history.js';
import { approveExtractionReview, regenerateExtractionReview, revertExtractionReviewDraft, selectExtractionReviewCandidate, updateExtractionReviewDraft } from './extraction-review.js';
import { alignWorldToChat, collectFingerprintMessages, collectMemoryEligibleMessages, findInvalidExtractionRanges } from './message-digest.js?v=0.15.0-testing.30';
import { isWorldBoundToOtherConversation, rankSuperiorSyncedWorlds, resolveMissingWorldBinding } from './chat-ownership.js?v=0.15.0-testing.30&device-alias=1';
import { invalidateRuntimeWork, isRuntimeCancellation, runtime, onRuntimeChange, resumeRuntime, stopRuntime, updateRuntime } from './runtime.js?v=0.15.0-testing.30&cancel-status=1';
import { completeDigestMessageCount, latestCompleteDigestMessageIndex, resolveDigestGroupSize, validateDigestGroupSize } from './digest-policy.js';
import { resolveInjectionBudget } from './injection-budget.js?pending-recovery=1';
import { bindCurrentChat, getBoundWorldId, getChatKey, getSettings, markWorldDeleted, resetConfigurationSettings, resetPromptSettings, saveSettings } from './settings.js?v=0.15.0-testing.30&belief-wording=4&pending-recovery=1&historical-recall=1&events-rule=1&voyage=1';
import { blockSyncedRecovery } from './synced-recovery-policy.js?belief-wording=4&pending-recovery=1&historical-recall=1&events-rule=1&voyage=1';
import { queryEmbeddingMemory, embeddingProviderDescription, holdEmbeddingIndexingForMemoryBuild, inspectEmbeddingIndex, pauseEmbeddingIndexing, purgeEmbeddingIndex, rebuildEmbeddingIndex, resumeEmbeddingIndexing, scheduleEmbeddingIndexSync, stopEmbeddingIndexing } from './embedding-retrieval.js?v=0.15.0-testing.30&belief-wording=4&embedding-continuation=2&current-recall=1&bounded-recall=1&catchup-gate=1&pending-recovery=1&historical-recall=1&portable-vectors=1&cache-status=1&branch-vectors=1&revision-coverage=1&build-memory-budget=3&custom-effort=1&pinned-builds=7&embedding-background=1&embedding-during-build=1&recap-budget=1&events-rule=1&auto-capacity=1&coverage-slack=1&embedding-resume=1&mobile-resume=1&hidden-timeout=1&lookup-restart=1&longer-timeouts=1&voyage=1';
import { embeddingModelChoices, resolveEmbeddingConnection } from './embedding-provider.js?embedding-discovery=3&voyage=1';
import { fetchDirectModelIds, fetchEmbeddingModelIds } from './model-discovery.js?embedding-discovery=3&voyage=1';
import { bindModelSelector, populateModelSelector, syncModelSelector } from './model-selector.js?model-selection=1';
import { createCredentialMemory, directCredentialContext, embeddingCredentialContext } from './credential-memory.js?connection-memory=1&voyage=1';
import { embedPortableMemoryInChatExport, getPortableSnapshotFromChatExport, parseChatExport, removePortableMemoryFromChatExport } from './chat-export-portability.js?attachment-history=1';
import { withMatchingReplayJournal } from './replay-journal.js';
import { forkWorldToBranch, recoverTruncatedChatPrefix } from './branch-cache.js?v=0.15.0-testing.30&historical-recall=1&tail-recovery=1&profile-owner=2&auto-capacity=1';
import { inheritBranchEmbeddings } from './branch-embeddings.js?embedding-resume=1&voyage=1';
import { clampReviewFontSize, DEFAULT_REVIEW_FONT_SIZE, extractionReviewRecoveryAction, pinchedReviewFontSize, REVIEW_FONT_STEP, touchDistance } from './review-display.js?v=0.15.0-testing.30';
import { retrievalSnapshotDiagnostics } from './retrieval-snapshot.js?v=0.15.0-testing.30';
import { buildNativeChatExportRequest, readNativeChatExportResponse } from './chat-export-request.js?v=0.15.0-testing.30';
import { createRenderScheduler } from './render-scheduler.js';
import { DIRECT_CUSTOM_CHOICE, DIRECT_OPENROUTER_CHOICE, DIRECT_PROFILE_ID, directProfileChoice, parseProfileChoice } from './direct-profile.js?v=0.15.0-testing.30';
import { connectionProfileHasModel } from './profile-request-policy.js?v=0.15.0-testing.30';
import { isTransientApiError } from './errors.js?network-retry=1';
import { clearHealthProblemHistory, continuityHealth, createHealthProblemTracker, dismissHealthProblems, notifyHealthProblem } from './health-status.js?storage-recovery=2&clear-problems=2&historical-recall=1&catchup-gate=3&chronicle-defer=3&digest-narrative=1&request-idle=1&quiet-toasts=1';
import { describeCleanup, formatBytes, selectionBytes, selectionCount } from './storage-cleanup.js?storage-cleanup=1&voyage=1';
import { bindStorageCleanupControls } from './storage-cleanup-ui.js?storage-cleanup=1&voyage=1';

let worlds = [];
let attachmentSwitchBusy = false;
let attachmentRestoreNotice = null;
let creatingChatMemory = null;
let loadingBoundWorld = null;
let refreshingWorlds = null;
let pendingStorageRetry = null;
let pendingEmbeddingRetry = null;
let pendingCorrection = null;
let viewerCategory = 'digest';
let viewerSearch = '';
let viewerPage = 0;
let viewerSignature = '';
let memoryEditSession = null;
let extractionReviewSession = null;
let reviewRecoveryListenersInstalled = false;
let activeMemoryBuild = null;
let nativeChatExportBridgeInstalled = false;
let liveUiRecoveryListenersInstalled = false;
let liveUiRecoveryNeeded = false;
let liveUiRecoveryPromise = null;
let lastLiveUiRecoveryAt = Date.now();
const LIVE_UI_RECOVERY_INTERVAL = 30000;
let scheduleResumedMemoryMaintenance = null;
let captureHealthProblems = null;
let healthDialogContent = null;
let lastHealthCoverage = {};
const DIRECT_KINDS = Object.freeze(['extraction', 'retrieval', 'correction', 'summary']);
const DIRECT_PROFILE_SETTINGS = Object.freeze({
    extraction: 'memoryProfileId',
    retrieval: 'retrievalProfileId',
    correction: 'correctionProfileId',
    summary: 'arcProfileId',
});
const DIRECT_PROFILE_SELECTORS = Object.freeze({
    extraction: '#continuity_model_profile',
    retrieval: '#continuity_retrieval_profile',
    correction: '#continuity_correction_profile',
    summary: '#continuity_arc_profile',
});

function directLabel(kind) {
    return kind === 'retrieval' ? 'AI retrieval' : kind === 'summary' ? 'Chronicle promotion' : kind === 'correction' ? 'correction' : 'extraction';
}

function directControl(kind, suffix) {
    return `#continuity_${kind}_direct_${suffix}`;
}

const credentialContexts = new WeakMap();
const credentialMemory = createCredentialMemory({
    write: (...args) => writeSecret(...args),
    remember: (setting, id) => { getSettings()[setting] = id; saveSettings(); },
});

function renderCredentialInput(selector, context) {
    const input = document.querySelector(selector);
    if (!input) return;
    const previous = credentialContexts.get(input);
    if (previous && previous.setting !== context.setting && credentialMemory.get(previous)) {
        void credentialMemory.save(previous)
            .then(() => renderRuntime())
            .catch(error => toast('error', error.message));
    }
    credentialContexts.set(input, context);
    const value = credentialMemory.get(context);
    if (input.value !== value) input.value = value;
}

function bindCredentialInput(selector) {
    $(selector).on('input', function () {
        const context = credentialContexts.get(this);
        if (context) credentialMemory.set(context, this.value);
    }).on('change', function () {
        const context = credentialContexts.get(this);
        if (!context) return;
        credentialMemory.set(context, this.value);
        void credentialMemory.save(context)
            .then(() => renderRuntime())
            .catch(error => toast('error', error.message));
    });
}

function rememberTextInput(selector, setting) {
    $(selector).on('input', function () {
        getSettings()[setting] = String(this.value || '').trim();
        saveSettings();
    });
}

function directSecretSaved(kind, settings) {
    const provider = settings[`${kind}DirectProvider`] === 'openrouter' ? 'openrouter' : 'custom';
    const slot = provider === 'openrouter' ? SECRET_KEYS.OPENROUTER : SECRET_KEYS.CUSTOM;
    const stored = Array.isArray(secret_state[slot]) ? secret_state[slot] : [];
    const secretId = String(settings[provider === 'openrouter' ? `${kind}OpenRouterSecretId` : `${kind}DirectSecretId`] || '').trim();
    return secretId
        ? stored.some(secret => secret?.id === secretId)
        : provider === 'openrouter' && stored.some(secret => secret?.active !== false);
}

function renderDirectCategory(settings, kind) {
    const profileSetting = DIRECT_PROFILE_SETTINGS[kind];
    const direct = settings[profileSetting] === DIRECT_PROFILE_ID;
    const openRouter = settings[`${kind}DirectProvider`] === 'openrouter';
    renderCredentialInput(directControl(kind, 'key'), directCredentialContext(settings, kind, SECRET_KEYS));
    $(DIRECT_PROFILE_SELECTORS[kind]).val(directProfileChoice(settings[profileSetting], openRouter ? 'openrouter' : 'custom'));
    $(`.continuity-${kind}-direct-setting`).toggle(direct);
    $(directControl(kind, 'provider')).val(openRouter ? 'openrouter' : 'custom');
    $(directControl(kind, 'url'))
        .val(openRouter ? settings[`${kind}OpenRouterUrl`] : settings[`${kind}DirectUrl`])
        .attr('placeholder', openRouter ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1');
    syncModelSelector(document.querySelector(directControl(kind, 'model')),
        document.querySelector(directControl(kind, 'model_select')),
        openRouter ? settings[`${kind}OpenRouterModel`] : settings[`${kind}DirectModel`]);
    $(directControl(kind, 'key_status')).text(directSecretSaved(kind, settings)
        ? `A ${directLabel(kind)} ${openRouter ? 'OpenRouter key' : 'password/key'} is saved.`
        : `No ${directLabel(kind)} ${openRouter ? 'OpenRouter key' : 'password/key'} saved; keyless endpoints remain supported.`);
    $(directControl(kind, 'key_status')).append(' Keys save automatically when you leave the field; blank keeps the saved key.');
}

function setControlValue(selector, value) {
    const element = document.querySelector(selector);
    if (!element) return;
    const next = String(value ?? '');
    if (element.value !== next) element.value = next;
}

function setElementText(selector, value) {
    const element = document.querySelector(selector);
    if (!element) return;
    const next = String(value ?? '');
    if (element.textContent !== next) element.textContent = next;
}

function setElementHtml(selector, value) {
    const element = document.querySelector(selector);
    if (!element) return;
    const next = String(value ?? '');
    if (element.innerHTML !== next) element.innerHTML = next;
}

function branchParentChatKey() {
    const parentChatId = String(getContext().chatMetadata?.main_chat || '').trim();
    return parentChatId ? exportChatKey(parentChatId) : '';
}

function verifyMemoryAlignment(world, { allowBranchReuse = false, sourceChatKey = '' } = {}) {
    const context = getContext();
    const branchAlignment = allowBranchReuse && sourceChatKey
        ? forkWorldToBranch(world, collectMemoryEligibleMessages(context.chat || []), getChatKey(), sourceChatKey)
        : null;
    const alignment = branchAlignment?.ok
        ? branchAlignment
        : alignWithAttachmentHistory(world, context);
    const { world: ignored, ...diagnostic } = alignment;
    updateRuntime({ importAlignment: diagnostic });
    if (!alignment.ok) throw new Error(alignment.message);
    return alignment;
}

function toast(type, message) {
    if (!getSettings().showNotifications) return;
    if (window.toastr?.[type]) window.toastr[type](message, 'Continuity Memory');
    else console[type === 'error' ? 'error' : 'log'](`[Continuity] ${message}`);
}

function memoryUnavailableMessage() {
    if (!getChatKey()) return 'Open a chat with Continuity memory first.';
    return runtime.lastError || 'Continuity memory is not attached to this chat. Check the memory status above.';
}

function extractionReviewTitle(review) {
    const sourceLevel = Number(String(review.layer || '').match(/^C(\d+)$/)?.[1]);
    const sourceLayer = Number.isFinite(sourceLevel) ? `C${Math.max(0, sourceLevel - 1)}` : 'source';
    return review.layer === 'Digest'
        ? `Review Digest · messages ${review.from}–${review.to}`
        : `Review ${review.layer} · ${review.sourceCount} ${sourceLayer} record(s)`;
}

function extractionReviewStopMessage(review) {
    if (review.layer === 'Digest') {
        return 'Generation stopped because the reviewed Digest candidate was discarded instead of saved. Its source messages remain pending and can be generated again later.';
    }
    const sourceLevel = Number(String(review.layer || '').match(/^C(\d+)$/)?.[1]);
    const sourceLayer = Number.isFinite(sourceLevel) ? `C${Math.max(0, sourceLevel - 1)}` : 'source';
    return `Generation stopped because the reviewed ${review.layer} candidate was discarded instead of saved. Its source ${sourceLayer} records remain available for another build.`;
}

function applyExtractionReviewFontSize(session, value, persist = true) {
    const size = clampReviewFontSize(value);
    session.fontSize = size;
    session.editor.style.fontSize = `${size}px`;
    session.fontSizeLabel.textContent = `${size}px`;
    session.fontSizeLabel.setAttribute('aria-label', `Review text size ${size} pixels. Reset to ${DEFAULT_REVIEW_FONT_SIZE} pixels.`);
    if (persist) {
        getSettings().reviewEditorFontSize = size;
        saveSettings();
    }
    return size;
}

function createReviewSizeButton(text, label, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'menu_button continuity-review-size-button';
    button.textContent = text;
    button.setAttribute('aria-label', label);
    button.title = label;
    button.addEventListener('click', action);
    return button;
}

function installReviewPinchSizing(session) {
    let pinch = null;
    session.editor.addEventListener('touchstart', event => {
        if (event.touches.length !== 2) return;
        pinch = { distance: touchDistance(event.touches), size: session.fontSize, changed: false };
    }, { passive: true });
    session.editor.addEventListener('touchmove', event => {
        if (!pinch || event.touches.length !== 2) return;
        event.preventDefault();
        const size = pinchedReviewFontSize(pinch.size, pinch.distance, touchDistance(event.touches));
        if (size === session.fontSize) return;
        pinch.changed = true;
        applyExtractionReviewFontSize(session, size, false);
    }, { passive: false });
    const finishPinch = event => {
        if (!pinch || event.touches.length >= 2) return;
        const changed = pinch.changed;
        pinch = null;
        if (changed) applyExtractionReviewFontSize(session, session.fontSize, true);
    };
    session.editor.addEventListener('touchend', finishPinch, { passive: true });
    session.editor.addEventListener('touchcancel', finishPinch, { passive: true });
}

function reviewControl(session, className) {
    return session.popup.dlg.querySelector(`.${className}`);
}

function setReviewControlDisabled(session, className, disabled) {
    const control = reviewControl(session, className);
    if (!control) return;
    control.classList.toggle('disabled', Boolean(disabled));
    control.setAttribute('aria-disabled', String(Boolean(disabled)));
}

function refreshExtractionReviewControls(session, review = session.review) {
    if (!review || extractionReviewSession !== session) return;
    session.review = review;
    const busy = review.phase === 'regenerating';
    session.content.querySelector('.continuity-review-candidate').textContent = `Candidate ${review.candidateIndex + 1}/${review.candidateCount}`;
    session.content.querySelector('.continuity-review-phase').textContent = busy
        ? `Regenerating ${review.layer} from the same source…`
        : review.dirty ? 'Manual draft changed · only this candidate will be saved' : 'Unsaved AI-generated candidate';
    setReviewControlDisabled(session, 'continuity-review-previous', busy || review.candidateIndex <= 0);
    setReviewControlDisabled(session, 'continuity-review-next', busy || review.candidateIndex >= review.candidateCount - 1);
    setReviewControlDisabled(session, 'continuity-review-regenerate', busy || !review.canRegenerate);
    setReviewControlDisabled(session, 'continuity-review-edit', busy || session.editing);
    setReviewControlDisabled(session, 'continuity-review-revert', busy || !review.dirty);
    setReviewControlDisabled(session, 'continuity-review-discard', busy);
    setReviewControlDisabled(session, 'continuity-review-save', busy);
    session.editor.readOnly = busy || !session.editing;
    session.editor.classList.toggle('continuity-review-editor-editing', session.editing && !busy);
}

function applyExtractionReview(session, review) {
    if (!review || extractionReviewSession !== session || review.id !== session.reviewId) return;
    const key = `${review.id}:${review.revision}`;
    if (session.renderedKey !== key) {
        session.renderedKey = key;
        session.review = review;
        session.editor.value = review.json;
        session.editing = false;
        session.content.querySelector('.continuity-review-title').textContent = extractionReviewTitle(review);
    }
    refreshExtractionReviewControls(session, review);
}

async function navigateExtractionReview(session, offset) {
    if (extractionReviewSession !== session || session.review.phase === 'regenerating') return;
    const target = session.review.candidateIndex + offset;
    if (target < 0 || target >= session.review.candidateCount) return;
    try {
        const review = selectExtractionReviewCandidate(target, session.editor.value, session.reviewId);
        applyExtractionReview(session, review);
    } catch (error) {
        toast('error', error.message);
    }
}

async function regenerateReviewedMemory(session) {
    if (extractionReviewSession !== session || session.review.phase === 'regenerating') return;
    try {
        await regenerateExtractionReview(session.editor.value, session.reviewId);
    } catch (error) {
        if (extractionReviewSession === session) {
            refreshExtractionReviewControls(session, session.review);
            session.content.querySelector('.continuity-review-phase').textContent = `Regeneration failed: ${error.message}`;
        }
        toast('error', error.message);
    }
}

function enableExtractionReviewEditing(session) {
    if (extractionReviewSession !== session || session.review.phase === 'regenerating') return;
    session.editing = true;
    refreshExtractionReviewControls(session);
    session.editor.focus();
    session.editor.setSelectionRange(session.editor.value.length, session.editor.value.length);
}

function revertReviewedMemory(session) {
    if (extractionReviewSession !== session || session.review.phase === 'regenerating') return;
    try {
        const review = revertExtractionReviewDraft(session.reviewId);
        applyExtractionReview(session, review);
    } catch (error) {
        toast('error', error.message);
    }
}

function saveReviewedMemory(session) {
    if (extractionReviewSession !== session || session.review.phase === 'regenerating') return;
    try {
        const review = session.review;
        approveExtractionReview(session.editor.value, session.reviewId);
        toast('success', `Reviewed ${review.layer} approved for saving. Other regenerated candidates were discarded.`);
    } catch (error) {
        session.content.querySelector('.continuity-review-phase').textContent = error.message;
        toast('error', error.message);
    }
}

async function discardReviewedMemory(session) {
    if (extractionReviewSession !== session || session.review.phase === 'regenerating') return;
    const review = session.review;
    const confirmed = await Popup.show.confirm(
        `Discard ${review.layer} and stop generation?`,
        'This candidate and all of its unsaved regeneration swipes will be discarded. Nothing from this review will be saved.',
        { okButton: 'Discard & Stop', cancelButton: 'Keep reviewing' },
    );
    if (confirmed !== POPUP_RESULT.AFFIRMATIVE || extractionReviewSession !== session) return;
    const message = extractionReviewStopMessage(review);
    stopRuntime(message);
    await Popup.show.text('Continuity generation stopped', message, { okButton: 'OK' });
}

function closeExtractionReviewPopup(session) {
    if (!session || extractionReviewSession !== session) return;
    extractionReviewSession = null;
    session.allowClose = true;
    void session.popup.complete(POPUP_RESULT.AFFIRMATIVE);
}

function abandonStaleExtractionReviewPopup(session) {
    if (!session || extractionReviewSession !== session) return;
    extractionReviewSession = null;
    session.allowClose = true;
    session.popup?.dlg?.remove();
    const popups = Popup.util?.popups;
    const index = Array.isArray(popups) ? popups.indexOf(session.popup) : -1;
    if (index >= 0) popups.splice(index, 1);
}

function retireExtractionReviewPopup(session) {
    const dialog = session?.popup?.dlg;
    if (dialog?.isConnected && dialog.open) closeExtractionReviewPopup(session);
    else abandonStaleExtractionReviewPopup(session);
}

function openExtractionReviewPopup(review) {
    const content = document.createElement('div');
    content.className = 'continuity-review-modal';
    const heading = document.createElement('div');
    heading.className = 'continuity-review-heading';
    const title = document.createElement('b');
    title.className = 'continuity-review-title';
    const candidate = document.createElement('span');
    candidate.className = 'continuity-review-candidate';
    const headingActions = document.createElement('div');
    headingActions.className = 'continuity-review-heading-actions';
    const sizeControls = document.createElement('div');
    sizeControls.className = 'continuity-review-size-controls';
    const decreaseSize = createReviewSizeButton('A−', 'Decrease review text size', () => applyExtractionReviewFontSize(session, session.fontSize - REVIEW_FONT_STEP));
    const fontSizeLabel = createReviewSizeButton(`${DEFAULT_REVIEW_FONT_SIZE}px`, `Reset review text size to ${DEFAULT_REVIEW_FONT_SIZE} pixels`, () => applyExtractionReviewFontSize(session, DEFAULT_REVIEW_FONT_SIZE));
    fontSizeLabel.classList.add('continuity-review-size-label');
    const increaseSize = createReviewSizeButton('A+', 'Increase review text size', () => applyExtractionReviewFontSize(session, session.fontSize + REVIEW_FONT_STEP));
    sizeControls.append(decreaseSize, fontSizeLabel, increaseSize);
    headingActions.append(candidate, sizeControls);
    heading.append(title, headingActions);
    const phase = document.createElement('div');
    phase.className = 'continuity-review-phase';
    const editor = document.createElement('textarea');
    editor.className = 'text_pole continuity-review-editor';
    editor.wrap = 'soft';
    editor.spellcheck = false;
    editor.readOnly = true;
    content.append(heading, phase, editor);

    let session;
    const popup = new Popup(content, POPUP_TYPE.TEXT, '', {
        okButton: false,
        cancelButton: false,
        wide: true,
        large: true,
        allowVerticalScrolling: false,
        leftAlign: true,
        customButtons: [
            { text: '‹ Previous', classes: ['continuity-review-previous'], action: () => void navigateExtractionReview(session, -1) },
            { text: 'Next ›', classes: ['continuity-review-next'], action: () => void navigateExtractionReview(session, 1) },
            { text: 'Regenerate with AI', classes: ['continuity-review-regenerate'], action: () => void regenerateReviewedMemory(session) },
            { text: 'Edit manually', classes: ['continuity-review-edit'], action: () => enableExtractionReviewEditing(session) },
            { text: 'Revert edits', classes: ['continuity-review-revert'], action: () => revertReviewedMemory(session) },
            { text: 'Discard & Stop', classes: ['continuity-review-discard', 'redWarningBG'], action: () => void discardReviewedMemory(session) },
            { text: 'Save & Continue', classes: ['continuity-review-save', 'menu_button_default'], appendAtEnd: true, action: () => saveReviewedMemory(session) },
        ],
        onClosing: () => session.allowClose,
    });
    popup.dlg.classList.add('continuity-review-dialog');
    session = {
        popup,
        content,
        editor,
        review,
        reviewId: review.id,
        renderedKey: '',
        editing: false,
        allowClose: false,
        fontSize: DEFAULT_REVIEW_FONT_SIZE,
        fontSizeLabel,
    };
    extractionReviewSession = session;
    editor.addEventListener('input', () => {
        if (!session.editing || extractionReviewSession !== session) return;
        try {
            const updated = updateExtractionReviewDraft(editor.value, session.reviewId);
            session.review = updated;
            refreshExtractionReviewControls(session, updated);
        } catch (error) {
            toast('error', error.message);
        }
    });
    applyExtractionReviewFontSize(session, getSettings().reviewEditorFontSize, false);
    installReviewPinchSizing(session);
    applyExtractionReview(session, review);
    void popup.show().finally(() => {
        if (extractionReviewSession === session) extractionReviewSession = null;
    });
}

function syncExtractionReviewPopup(review) {
    const action = extractionReviewRecoveryAction(review, extractionReviewSession);
    if (action === 'none') return;
    if (action === 'close') return retireExtractionReviewPopup(extractionReviewSession);
    if (action === 'replace') {
        retireExtractionReviewPopup(extractionReviewSession);
        openExtractionReviewPopup(review);
        return;
    }
    if (action === 'reopen') {
        abandonStaleExtractionReviewPopup(extractionReviewSession);
        openExtractionReviewPopup(review);
        return;
    }
    if (action === 'open') {
        openExtractionReviewPopup(review);
        return;
    }
    applyExtractionReview(extractionReviewSession, review);
}

export function restorePendingExtractionReview({ focus = true } = {}) {
    const review = runtime.pendingExtractionReview;
    if (!review) return false;
    syncExtractionReviewPopup(review);
    const dialog = extractionReviewSession?.popup?.dlg;
    if (focus && dialog?.isConnected && dialog.open) dialog.focus({ preventScroll: true });
    return true;
}

function installReviewRecoveryListeners() {
    if (reviewRecoveryListenersInstalled) return;
    reviewRecoveryListenersInstalled = true;
    const restore = () => restorePendingExtractionReview();
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) restore();
    });
    window.addEventListener('pageshow', restore);
    window.addEventListener('focus', restore);
}

function repaintLiveSettings() {
    renderRuntime(true);
    requestAnimationFrame(() => setTimeout(() => renderRuntime(true), 50));
}

function recoverLiveUiAfterResume(forceReload = false) {
    if (document.hidden) {
        liveUiRecoveryNeeded = true;
        return;
    }
    // Repaint synchronously even when storage is already current. Android can
    // restore the extension drawer before its form controls have been painted.
    repaintLiveSettings();
    const stale = Date.now() - lastLiveUiRecoveryAt >= LIVE_UI_RECOVERY_INTERVAL;
    if (!forceReload && !liveUiRecoveryNeeded && !stale) return;
    liveUiRecoveryNeeded = false;
    if (liveUiRecoveryPromise) return;
    const recoveryChatKey = getChatKey();
    const recoveryGeneration = runtime.generation;
    const stopSequence = runtime.stopSequence;
    liveUiRecoveryPromise = (async () => {
        await new Promise(resolve => requestAnimationFrame(resolve));
        let world;
        try { world = await refreshWorlds({ background: true }); }
        catch {
            // A refresh owns its storage warning and retry; it is not an
            // extraction failure, even when no warning has been shown yet.
            repaintLiveSettings();
            return;
        }
        if (getChatKey() !== recoveryChatKey || runtime.generation !== recoveryGeneration) return;
        if (document.hidden) {
            liveUiRecoveryNeeded = true;
            return;
        }
        if (world && getSettings().retrievalMode === 'embedding-hybrid') {
            // Restore persisted coverage without automatically embedding. A
            // user action or generation gate may resume an incomplete build.
            try {
                await inspectEmbeddingIndex(world);
                if (typeof pendingEmbeddingRetry !== 'undefined'
                    && pendingEmbeddingRetry?.chatKey === recoveryChatKey
                    && pendingEmbeddingRetry?.epoch === recoveryGeneration) {
                    pendingEmbeddingRetry = null;
                }
            } catch (error) {
                if (document.hidden) {
                    liveUiRecoveryNeeded = true;
                    return;
                }
                // An unavailable vector cache is not a failure to restore
                // structured memory. Inspection reports it in Embeddings;
                // keep normal memory maintenance running for this chat.
                if (getChatKey() === recoveryChatKey && runtime.generation === recoveryGeneration
                    && runtime.world?.id === world.id) {
                    const transient = (!error?.status || [408, 502, 503, 504].includes(error.status))
                        && typeof isTransientApiError === 'function' && isTransientApiError(error);
                    const retryingEmbedding = typeof pendingEmbeddingRetry !== 'undefined'
                        && pendingEmbeddingRetry?.chatKey === recoveryChatKey
                        && pendingEmbeddingRetry?.epoch === recoveryGeneration;
                    if (transient && typeof pendingEmbeddingRetry !== 'undefined'
                        && !retryingEmbedding && runtime.embeddingIndex?.status !== 'error') {
                        // Match refreshWorlds: give the visible-tab timer one
                        // fresh attempt after a transient mobile resume blip
                        // instead of flashing an immediate error.
                        pendingEmbeddingRetry = { chatKey: recoveryChatKey, epoch: recoveryGeneration };
                    } else {
                        if (retryingEmbedding) pendingEmbeddingRetry = null;
                        updateRuntime({ embeddingIndex: { worldId: world.id, status: 'error', error: error.message } });
                    }
                }
            }
        }
        lastLiveUiRecoveryAt = Date.now();
        if (getSettings().enabled && !runtime.paused && runtime.stopSequence === stopSequence
            && getChatKey() === recoveryChatKey) scheduleResumedMemoryMaintenance?.();
        repaintLiveSettings();
    })().catch(error => {
        if (getChatKey() === recoveryChatKey && runtime.generation === recoveryGeneration && !runtime.storageError) {
            updateRuntime({ lastError: `Could not restore Continuity after browser resume: ${error.message}` });
        }
        repaintLiveSettings();
    }).finally(() => {
        liveUiRecoveryPromise = null;
    });
}

function installLiveUiRecoveryListeners() {
    if (liveUiRecoveryListenersInstalled) return;
    liveUiRecoveryListenersInstalled = true;
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            liveUiRecoveryNeeded = true;
            return;
        }
        recoverLiveUiAfterResume(true);
    });
    window.addEventListener('pagehide', () => {
        liveUiRecoveryNeeded = true;
    });
    window.addEventListener('pageshow', event => {
        recoverLiveUiAfterResume(Boolean(event.persisted) || liveUiRecoveryNeeded);
    });
    window.addEventListener('focus', () => recoverLiveUiAfterResume(false));
    window.addEventListener('online', () => recoverLiveUiAfterResume(true));
}

function settingWarning(message) {
    if (window.toastr?.warning) window.toastr.warning(message, 'Continuity Memory');
    else console.warn(`[Continuity] ${message}`);
}

function exportChatKey(chatId, context = getContext()) {
    const owner = context.groupId ? `group:${context.groupId}` : `character:${context.characterId ?? 'unknown'}`;
    return `${owner}:chat:${chatId}`;
}

function downloadPortableChat(text, filename) {
    const blob = new Blob([text], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function exportNativeChatWithPortableMemory(target, filenameFull, chatId, chatKey, worldId, includePortableMemory) {
    const context = getContext();
    if (context.chatId === chatId) await saveChatConditional();
    const response = await fetch('/api/chats/export', {
        method: 'POST',
        body: JSON.stringify(buildNativeChatExportRequest({
            isGroup: Boolean(context.groupId),
            avatarUrl: characters[this_chid]?.avatar,
            filename: filenameFull,
        })),
        headers: getRequestHeaders(),
    });
    const payload = await readNativeChatExportResponse(response);

    if (!includePortableMemory) {
        downloadPortableChat(removePortableMemoryFromChatExport(payload.result), filenameFull);
        toast('success', 'Chat exported without portable Continuity memory.');
        target.blur?.();
        return;
    }

    let exported;
    let memoryError;
    try {
        let world;
        try {
            world = (await api.getWorld(worldId)).world;
        } catch (error) {
            if (error.status !== 404) throw error;
            const embedded = getPortableSnapshotFromChatExport(payload.result);
            if (embedded?.world?.id === worldId) world = embedded.world;
            else throw new Error('This chat references Continuity memory that is missing from this SillyTavern user.');
        }

        const parsed = parseChatExport(payload.result);
        const alignment = alignWorldToChat(world, collectFingerprintMessages(parsed.messages), chatKey);
        if (!alignment.ok) throw new Error(alignment.message);
        exported = embedPortableMemoryInChatExport(payload.result, alignment.world);
    } catch (error) {
        // A missing or unverifiable memory must not prevent exporting messages.
        // Strip it only from the download; leave the saved chat and memory intact.
        exported = removePortableMemoryFromChatExport(payload.result);
        memoryError = error.message;
    }
    downloadPortableChat(exported, filenameFull);
    if (memoryError) toast('warning', `Chat messages exported without Continuity memory. ${memoryError} The original saved chat and memory were left untouched.`);
    else toast('success', 'Chat exported with its current Continuity memory included.');
    target.blur?.();
}

function installNativeChatExportBridge() {
    if (nativeChatExportBridgeInstalled) return;
    nativeChatExportBridgeInstalled = true;
    document.addEventListener('click', event => {
        const target = event.target instanceof Element
            ? event.target.closest('.exportRawChatButton[data-format="jsonl"]')
            : null;
        if (!target) return;
        const filenameFull = String(target.closest('.select_chat_block_wrapper')?.querySelector('.select_chat_block_filename')?.textContent || '').trim();
        const chatId = filenameFull.replace(/\.jsonl$/iu, '');
        if (!filenameFull || !chatId) return;
        const includePortableMemory = getSettings().embedMemoryInChat;
        const chatKey = exportChatKey(chatId);
        const worldId = getSettings().chatWorlds?.[chatKey];
        if (!worldId) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        exportNativeChatWithPortableMemory(target, filenameFull, chatId, chatKey, worldId, includePortableMemory)
            .catch(error => toast('error', error.message));
    }, true);
}

function setSetting(id, key, transform = value => value, onChange = null) {
    $(id).on('change', function () {
        const value = transform($(this).is(':checkbox') ? $(this).prop('checked') : $(this).val());
        getSettings()[key] = value;
        if (key === 'enabled' && !value) invalidateRuntimeWork('Continuity was disabled.');
        saveSettings();
        renderRuntime();
        if (key === 'enabled' && value) {
            // Enabling may need to restore or create the chat-bound world
            // before automatic Digest/Chronicle maintenance can inspect it.
            void refreshWorlds()
                .then(() => onChange?.(value))
                .catch(error => toast('error', error.message));
            return;
        }
        onChange?.(value);
    });
}

function initSectionToggle() {
    const panel = document.getElementById('continuity_settings');
    const button = document.getElementById('continuity_toggle_all_sections');
    if (!panel || !button) return;

    const sections = [...panel.querySelectorAll('details')];
    const render = () => {
        const allOpen = sections.length > 0 && sections.every(section => section.open);
        button.setAttribute('aria-pressed', String(allOpen));
        button.title = allOpen ? 'Collapse every section' : 'Open every section';
        button.querySelector('i')?.classList.toggle('fa-angles-up', allOpen);
        button.querySelector('i')?.classList.toggle('fa-angles-down', !allOpen);
        const label = button.querySelector('span');
        if (label) label.textContent = allOpen ? 'Collapse all' : 'Open all';
    };

    button.addEventListener('click', () => {
        const open = !sections.every(section => section.open);
        for (const section of sections) section.open = open;
        render();
    });
    for (const section of sections) section.addEventListener('toggle', render);
    render();
}
async function loadBoundWorldOnce(expectedWorldId = getBoundWorldId()) {
    if (!getSettings().enabled) return null;
    const chatKey = getChatKey();
    const epoch = runtime.generation;
    const current = () => getSettings().enabled && getChatKey() === chatKey && runtime.generation === epoch;
    if (!expectedWorldId) return null;
    if (runtime.world?.id === expectedWorldId) return runtime.world;
    if (loadingBoundWorld?.id === expectedWorldId && loadingBoundWorld.epoch === epoch
        && loadingBoundWorld.chatKey === chatKey) return await loadingBoundWorld.promise;
    if (loadingBoundWorld) {
        await loadingBoundWorld.promise.catch(() => {});
        if (!current()) return null;
        if (runtime.world?.id === expectedWorldId) return runtime.world;
    }
    const entry = { id: expectedWorldId, chatKey, epoch, promise: null };
    entry.promise = loadBoundWorld().then(world => {
        if (!current()) return null;
        if (getBoundWorldId() === expectedWorldId && world?.id !== expectedWorldId) {
            throw new Error('The loaded Continuity memory did not match this chat binding.');
        }
        return world;
    }).finally(() => {
        if (loadingBoundWorld === entry) loadingBoundWorld = null;
    });
    loadingBoundWorld = entry;
    return await entry.promise;
}


export async function refreshWorlds({ background = false } = {}) {
    if (!getSettings().enabled) { renderRuntime(); return null; }
    if (attachmentSwitchBusy) return runtime.world;
    syncAttachmentSelection();
    const chatKey = getChatKey();
    const epoch = runtime.generation;
    const current = () => getSettings().enabled && getChatKey() === chatKey && runtime.generation === epoch;
    if (refreshingWorlds?.chatKey === chatKey && refreshingWorlds.epoch === epoch) {
        if (background || !refreshingWorlds.background) return await refreshingWorlds.promise;
        // A manual refresh still explicitly checks the full library.
        await refreshingWorlds.promise.catch(() => {});
        return current() ? await refreshWorlds() : null;
    }
    const entry = { chatKey, epoch, background, promise: null };
    const waitingForRetry = () => pendingStorageRetry?.chatKey === chatKey && pendingStorageRetry.epoch === epoch;
    entry.promise = Promise.resolve().then(async () => {
        if (!current()) return null;
        let world = background ? await checkLoadedChatWorld(chatKey, current) : null;
        if (!world && current()) {
            const health = await api.health();
            if (!current()) return null;
            updateRuntime({ health });
            world = await refreshCurrentChatWorlds(chatKey, epoch);
        }
        if (current()) {
            if (waitingForRetry()) pendingStorageRetry = null;
            updateRuntime({ storageError: '' });
        }
        return world;
    }).catch(error => {
        if (current()) {
            const interrupted = (!error.status || [408, 502, 504].includes(error.status)) && isTransientApiError(error);
            if (background && interrupted && !waitingForRetry() && !runtime.storageError) {
                // The visible-tab timer makes a fresh attempt. Don't emit an
                // error or add a history entry for one missed refresh.
                pendingStorageRetry = { chatKey, epoch };
            } else {
                updateRuntime({ storageError: `Could not refresh stored memory: ${error.message}` });
            }
        }
        throw error;
    }).finally(() => {
        if (refreshingWorlds === entry) refreshingWorlds = null;
    });
    refreshingWorlds = entry;
    return await entry.promise;
}

async function checkLoadedChatWorld(chatKey, current) {
    const boundId = getBoundWorldId();
    const cached = runtime.world;
    if (!chatKey || !boundId || cached?.id !== boundId) return null;
    const sourceKeys = Object.keys(cached.sources || {});
    if (sourceKeys.some(key => key !== chatKey)) return null;
    let stored;
    try {
        ({ world: stored } = await api.getWorld(boundId));
    } catch (error) {
        // Preserve the existing binding recovery for missing/incomplete worlds.
        if (error.status === 404 || error.status === 503) return null;
        throw error;
    }
    if (!current() || getBoundWorldId() !== boundId || runtime.world?.id !== boundId) return null;
    const latest = runtime.world;
    return stored?.id === boundId && stored.revision === latest.revision && stored.updatedAt === latest.updatedAt
        ? latest : null;
}

async function refreshCurrentChatWorlds(chatKey, epoch = runtime.generation) {
    const current = () => getSettings().enabled && getChatKey() === chatKey && runtime.generation === epoch;
    if (!current()) return null;
    const response = await api.listWorlds();
    if (!current()) return null;
    worlds = response.worlds || [];
    let selected = getBoundWorldId();
    if (selected && !worlds.some(world => world.id === selected && !world.corrupt)) {
        const portable = getPortableSnapshot();
        const switched = attachmentSelection(readAttachmentHistory(getContext()), selected) === selected;
        const portableEligible = portable && (!switched || portable.world.id === selected)
            && !(getSettings().deletedWorldIds || []).includes(portable.world.id);
        if (portableEligible) {
            const restored = await ensureCurrentChatMemory(false, true);
            if (!current()) return null;
            if (restored) {
                selected = restored.id;
                if (!worlds.some(world => world.id === restored.id)) {
                    worlds.unshift({ id: restored.id, name: restored.name, updatedAt: restored.updatedAt });
                }
            } else {
                const reason = runtime.lastError || 'The imported portable memory could not be safely aligned with this chat.';
                updateRuntime({ world: null, status: 'waiting', lastError: reason, injectionStatus: reason });
                renderRuntime();
                return null;
            }
        } else if (switched) {
            const reason = 'This chat’s selected Continuity memory is not available yet. Wait for its memory files to finish syncing.';
            updateRuntime({ world: null, status: 'waiting', lastError: reason, injectionStatus: reason });
            renderRuntime();
            return null;
        } else {
            const recovery = await recoverStoredWorldForCurrentChat(selected);
            if (!current()) return null;
            if (recovery.world) {
                selected = recovery.world.id;
                toast('info', 'Recovered this chat’s Continuity memory from verified message fingerprints.');
            } else {
                const reason = recovery.ambiguous
                    ? 'More than one stored memory matches this imported chat; Continuity refused to guess.'
                    : 'The memory bound to this chat is not available yet. A restore or import may still be in progress.';
                updateRuntime({ world: null, status: 'waiting', lastError: reason, injectionStatus: reason });
                renderRuntime();
                return null;
            }
        }
    }
    if (!selected && getChatKey() && getSettings().enabled) {
        const created = await ensureCurrentChatMemory(false);
        if (!current()) return null;
        if (created) {
            selected = created.id;
            if (!worlds.some(item => item.id === created.id)) {
                worlds.unshift({ id: created.id, name: created.name, updatedAt: created.updatedAt });
            }
        } else {
            const recovery = await recoverStoredWorldForCurrentChat('');
            if (!current()) return null;
            if (recovery.world) selected = recovery.world.id;
        }
    }
    let world = selected ? await loadBoundWorldOnce(selected) : null;
    if (!current()) return null;
    world = await recoverSuperiorSyncedWorld(world);
    if (!current()) return null;
    world = await reconcileBoundWorldSource(world);
    if (!current()) return null;
    if (getSettings().embedMemoryInChat && world) await embedWorldInChat(world);
    else if (!getSettings().embedMemoryInChat) await clearPortableSnapshot();
    renderRuntime();
    return world;
}

async function recoverSuperiorSyncedWorld(world) {
    const context = getContext();
    const chatKey = getChatKey();
    const epoch = runtime.generation;
    const current = () => getSettings().enabled && getChatKey() === chatKey
        && getBoundWorldId() === world?.id && runtime.generation === epoch
        && !runtime.processing && !runtime.storyProcessing
        && !getSettings().syncedRecoveryBlockedWorldIds?.includes(world?.id);
    if (!world || !chatKey || !current()
        || attachmentSelection(readAttachmentHistory(context), world.id) === world.id) return world;
    // Respect verified-empty memories saved by older versions before the
    // explicit recovery opt-out existed, including after later rebuild chunks.
    if (Number(world.revision) > 0 && !freshResetResiduals(world).length) {
        blockSyncedRecovery(world.id);
        return world;
    }
    const candidates = rankSuperiorSyncedWorlds(worlds, world, {
        characterName: context.name2,
        chatId: context.chatId,
    }).filter(candidate => !getSettings().deletedWorldIds?.includes(candidate.id));
    if (!candidates.length) return world;

    const messages = collectFingerprintMessages(context.chat || []);
    // A cached runtime snapshot can lag another refresh/tab. Never recover
    // over already-persisted coverage or save it under yet another world id.
    const latest = (await api.getWorld(world.id)).world;
    if (!current()) return world;
    world = latest;
    if (Number(world.revision) > 0 && !freshResetResiduals(world).length) {
        blockSyncedRecovery(world.id);
        return world;
    }
    const currentAlignment = alignWorldToChat(world, messages, chatKey);
    if (!currentAlignment.ok) return world;
    let best = null;
    for (const summary of candidates) {
        try {
            const stored = (await api.getWorld(summary.id)).world;
            if (!current()) return world;
            const alignment = alignWorldToChat(stored, messages, chatKey);
            if (!alignment.ok || alignment.matched <= currentAlignment.matched) continue;
            if (!best || alignment.matched > best.alignment.matched) best = { stored, alignment };
        } catch (error) {
            console.warn('[Continuity] Could not inspect a synced memory recovery candidate.', error);
        }
    }
    if (!best) {
        if (current()) updateRuntime({ world });
        return world;
    }

    const boundElsewhere = isWorldBoundToOtherConversation(getSettings().chatWorlds, world.id, chatKey, currentAlignment, context.name2);
    if (!current()) return world;
    let saved;
    try {
        // Ask for the copy explicitly: importing under a stored ID now
        // returns that memory instead of duplicating it.
        saved = boundElsewhere
            ? (await api.importWorld({ ...best.alignment.world, id: '' })).world
            : (await api.saveWorld({ ...best.alignment.world, id: world.id, revision: world.revision,
                name: world.name, createdAt: world.createdAt })).world;
    } catch (error) {
        if (error.status !== 409 || !current()) throw error;
        // Another tab saved first. Respect its newer revision; never overwrite
        // it using the recovery candidate's older snapshot.
        const latest = (await api.getWorld(world.id)).world;
        if (current()) updateRuntime({ world: latest });
        return latest;
    }
    if (!current()) return world;
    bindCurrentChat(saved.id);
    updateRuntime({ world: saved, lastError: '' });
    await embedWorldInChat(saved, { force: true });
    // Successful background recovery is silent and stays on the saved binding.
    return saved;
}

async function reconcileBoundWorldSource(world) {
    const chatKey = getChatKey();
    const epoch = runtime.generation;
    const current = () => getSettings().enabled && getChatKey() === chatKey
        && getBoundWorldId() === world?.id && runtime.generation === epoch;
    const sourceKeys = Object.keys(world?.sources || {});
    if (!current() || !world || !chatKey || !sourceKeys.length || (sourceKeys.length === 1 && world.sources?.[chatKey])) return world;

    const alignment = alignWorldToChat(world, collectFingerprintMessages(getContext().chat || []), chatKey);
    const { world: ignored, ...diagnostic } = alignment;
    updateRuntime({ importAlignment: diagnostic });
    if (!alignment.ok || !alignment.sourceChatKey) {
        throw new Error(`The bound memory belongs to a different chat or branch and was not attached: ${alignment.message}`);
    }

    const saved = (await api.saveWorld(alignment.world)).world;
    if (!current()) return world;
    updateRuntime({ world: saved, lastError: '' });
    await embedWorldInChat(saved);
    toast('info', `Verified and updated this imported memory for the current chat (${alignment.matched} messages matched).`);
    return saved;
}

async function recoverStoredWorldForCurrentChat(missingBoundWorldId) {
    const context = getContext();
    const chatKey = getChatKey();
    const epoch = runtime.generation;
    const boundWorldId = getBoundWorldId();
    const current = () => getSettings().enabled && getChatKey() === chatKey
        && getBoundWorldId() === boundWorldId && runtime.generation === epoch;
    if (!current()) return { world: null, ambiguous: false };
    const exact = resolveMissingWorldBinding(worlds, missingBoundWorldId || '__unbound__', {
        characterName: context.name2,
        chatId: context.chatId,
    }).world;
    // Message fingerprints alone cannot distinguish fresh chats sharing a card's
    // greeting. Limit automatic recovery to this conversation's identity before
    // reading memory files; unrelated chats must never become candidates.
    const expectedName = `${context.name2 || 'Chat'} · ${context.chatId || 'Memory'}`;
    const candidates = worlds.filter(world => world.id === missingBoundWorldId || world.name === expectedName);
    const ordered = exact
        ? [exact, ...candidates.filter(world => world.id !== exact.id)]
        : candidates;
    const messages = collectFingerprintMessages(context.chat || []);
    const matches = [];
    for (const summary of ordered) {
        if (summary.corrupt || getSettings().deletedWorldIds?.includes(summary.id)) continue;
        try {
            const stored = (await api.getWorld(summary.id)).world;
            if (!current()) return { world: null, ambiguous: false };
            const alignment = alignWorldToChat(stored, messages, chatKey);
            if (alignment.ok && (alignment.matched > 0 || (alignment.code === 'empty' && exact?.id === summary.id))) {
                matches.push({ stored, alignment });
            }
        } catch (error) {
            if (error.status !== 404) console.warn('[Continuity] Could not inspect a recovery candidate.', error);
        }
    }
    if (matches.length !== 1) return { world: null, ambiguous: matches.length > 1 };
    if (!current()) return { world: null, ambiguous: false };

    const { stored, alignment } = matches[0];
    const boundElsewhere = isWorldBoundToOtherConversation(getSettings().chatWorlds, stored.id, chatKey, alignment, context.name2);
    // Ask for the copy explicitly: importing under a stored ID now returns
    // that memory instead of duplicating it.
    const saved = boundElsewhere
        ? (await api.importWorld({ ...alignment.world, id: '' })).world
        : alignment.changed || (alignment.sourceChatKey && alignment.sourceChatKey !== getChatKey())
            ? (await api.saveWorld(alignment.world)).world
            : stored;
    if (!current()) return { world: null, ambiguous: false };
    bindCurrentChat(saved.id);
    updateRuntime({ world: saved, lastError: '' });
    await embedWorldInChat(saved);
    return { world: saved, ambiguous: false };
}

async function recoverTruncatedPortableMemory(world, isCurrent) {
    const chatKey = getChatKey();
    const epoch = runtime.generation;
    const messages = collectFingerprintMessages(getContext().chat || []);
    const signature = JSON.stringify(messages);
    const current = () => isCurrent() && JSON.stringify(collectFingerprintMessages(getContext().chat || [])) === signature;
    const recovery = recoverTruncatedChatPrefix(world, messages, chatKey);
    if (!recovery.ok || !current()) return null;

    // Never overwrite the original world or the rejected portable snapshot
    // without first persisting and reading back an independent full backup.
    const backup = (await api.importWorld({ ...structuredClone(world), id: '', name: `${world.name || 'Memory'} · Before tail recovery` })).world;
    if (!current()) return null;
    const verifiedBackup = (await api.getWorld(backup.id)).world;
    if (!current()) return null;
    const fields = ['schemaVersion', 'createdAt', 'sources', 'scene', 'entities', 'facts', 'beliefs', 'states', 'relationships', 'events', 'capsules', 'arcs', 'eras', 'chronicle', 'extractions', 'threads', 'backgrounds', 'corrections', 'continuation', 'storySoFar'];
    for (const key of fields) {
        if (JSON.stringify(verifiedBackup?.[key] ?? null) !== JSON.stringify(world[key] ?? null)) {
            throw new Error('The pre-recovery memory backup could not be verified; the original memory was not replaced.');
        }
    }
    let stored = null;
    let missing = false;
    try { stored = (await api.getWorld(world.id)).world; }
    catch (error) {
        if (Number(error.status) === 404) missing = true;
        else if (Number(error.status) !== 503) throw error;
    }
    if (!current()) return null;
    const shared = isWorldBoundToOtherConversation(getSettings().chatWorlds, world.id, chatKey, recovery, getContext().name2);
    const sameSnapshot = stored?.id === world.id && Number(stored.revision) === Number(world.revision)
        && fields.every(key => JSON.stringify(stored[key] ?? null) === JSON.stringify(world[key] ?? null));
    // Preserve the paid vector collection's ID when the exact original is
    // backed up and unshared. A competing/newer canonical copy stays untouched.
    const recovered = sameSnapshot && !shared
        ? (await api.saveWorld({ ...recovery.world, revision: stored.revision })).world
        : (await api.importWorld({ ...recovery.world, id: missing && !shared ? world.id : '' })).world;
    if (!current()) return null;
    const alignment = alignWorldToChat(recovered, collectFingerprintMessages(getContext().chat || []), chatKey);
    if (!alignment.ok || !alignment.matched) throw new Error('The recovered memory prefix could not be verified.');
    bindCurrentChat(recovered.id);
    const { world: ignored, ...diagnostic } = recovery;
    updateRuntime({ world: recovered, importAlignment: diagnostic, lastError: '', status: 'idle' });
    let metadataWarning = '';
    try {
        if (getSettings().embedMemoryInChat) {
            if (!await embedWorldInChat(recovered, { force: true })) metadataWarning = ' The portable chat backup was not saved; refresh memory to retry.';
        } else await clearPortableSnapshot();
    } catch (error) {
        metadataWarning = ` The portable chat backup could not be saved: ${error.message}. Refresh memory to retry.`;
    }
    // The separate world and binding are already committed. A failed metadata
    // save must not turn successful recovery back into a missing-world error.
    if (!getSettings().enabled || getChatKey() !== chatKey || runtime.generation !== epoch || getBoundWorldId() !== recovered.id) return null;
    toast('warning', recovery.message + metadataWarning);
    return recovered;
}

export async function ensureCurrentChatMemory(createIfMissing = false, recoverStaleBinding = false) {
    if (!getSettings().enabled) return null;
    if (attachmentSwitchBusy) return null;
    syncAttachmentSelection();
    const boundWorldId = getBoundWorldId();
    const chatKey = getChatKey();
    const epoch = runtime.generation;
    const current = () => getSettings().enabled && getChatKey() === chatKey
        && getBoundWorldId() === boundWorldId && runtime.generation === epoch;
    if (boundWorldId && !recoverStaleBinding) {
        // A saved binding does not mean its world has finished loading. Wait
        // for the shared load instead of treating every chat message as new.
        if (runtime.world?.id === boundWorldId) return runtime.world;
        try {
            return await loadBoundWorldOnce(boundWorldId);
        } catch (error) {
            if (![404, 503].includes(Number(error.status))) throw error;
            const switched = attachmentSelection(readAttachmentHistory(getContext()), boundWorldId) === boundWorldId;
            if (switched && getPortableSnapshot()?.world.id !== boundWorldId) return null;
            console.warn('[Continuity] Bound memory is unavailable; attempting verified chat recovery.', error);
            return await ensureCurrentChatMemory(false, true);
        }
    }
    if (!getChatKey()) return null;
    if (creatingChatMemory) {
        const pending = creatingChatMemory;
        const result = await pending;
        if (!getSettings().enabled || getChatKey() !== chatKey || runtime.generation !== epoch) return null;
        if (result?.id === getBoundWorldId()) return result;
        if (!createIfMissing) return null;
        if (creatingChatMemory === pending) creatingChatMemory = null;
        return await ensureCurrentChatMemory(true, recoverStaleBinding);
    }
    creatingChatMemory = (async () => {
        const context = getContext();
        const parentChatKey = branchParentChatKey();
        const reuseBranchEmbeddings = async (alignment, parentWorldId, importedWorld) => {
            if (alignment.code !== 'branch-prefix-reused' || !current()) return;
            try {
                await inheritBranchEmbeddings(parentWorldId, importedWorld, getRequestHeaders());
            } catch (error) {
                console.warn('[Continuity] Could not reuse the parent branch’s embeddings.', error);
                if (current()) toast('warning', `Structured memory was copied, but parent embeddings could not be reused: ${error.message}`);
            }
        };
        const portable = getPortableSnapshot();
        if (portable && !(getSettings().deletedWorldIds || []).includes(portable.world.id)) {
            let alignment;
            let verifiedStored = null;
            let existing = worlds.find(item => item.id === portable.world.id) || null;
            let inherited = portable.world;
            if (parentChatKey && existing && !existing.corrupt) {
                // Borrow the parent's undo history, so that a branch near the
                // end does not have to merge every earlier Digest again.
                try { inherited = withMatchingReplayJournal(portable.world, (await api.getWorld(existing.id)).world); }
                catch (error) { console.warn('[Continuity] The parent’s undo history is unavailable; replaying its Digests.', error); }
                if (!current()) return null;
            }
            try {
                alignment = verifyMemoryAlignment(inherited, {
                    allowBranchReuse: Boolean(parentChatKey),
                    sourceChatKey: parentChatKey,
                });
            } catch (error) {
                // An incomplete embedded copy must not prevent recovery from
                // the canonical copy. Verify it independently, and never
                // replace a newer portable revision with older stored data.
                if (existing && !existing.corrupt) {
                    try {
                        const stored = (await api.getWorld(existing.id)).world;
                        if (!current()) return null;
                        if (stored?.id === portable.world.id
                            && Number(stored.revision) >= Number(portable.world.revision)) {
                            alignment = verifyMemoryAlignment(stored);
                            if (alignment.matched > 0) verifiedStored = stored;
                        }
                    } catch (recoveryError) {
                        console.warn('[Continuity] Could not verify the stored replacement for an invalid embedded memory.', recoveryError);
                    }
                }
                if (!current()) return null;
                if (!verifiedStored) {
                    let recoveryFailure = '';
                    try {
                        const recovered = await recoverTruncatedPortableMemory(portable.world, current);
                        if (recovered) return recovered;
                    } catch (recoveryError) {
                        recoveryFailure = ` Safe tail recovery stopped: ${recoveryError.message}`;
                    }
                    if (!current()) return null;
                    const reason = `${error.message} The embedded memory was not attached. No equally recent verified stored copy was available; restore a complete memory backup or use Start continuation arc for a different conversation.${recoveryFailure}`;
                    updateRuntime({ lastError: reason });
                    toast('error', reason);
                    return null;
                }
            }
            // The listed worlds can lag storage that arrived by sync. Before this
            // memory is treated as absent, ask the server: importing it again
            // would give it a new ID, and with it a new, empty vector collection.
            // Storage that cannot answer is not a missing memory.
            let storedOnServer = null;
            if (!existing && alignment.code !== 'branch-prefix-reused') {
                try { storedOnServer = (await api.getWorld(portable.world.id)).world || null; }
                catch (error) {
                    if (Number(error.status) !== 404) throw error;
                }
                if (!current()) return null;
                if (storedOnServer) existing = { id: storedOnServer.id, name: storedOnServer.name, updatedAt: storedOnServer.updatedAt };
            }
            // Attach to a memory that keeps its ID, so its vector collection is
            // reused, and repair only what the verified alignment changed.
            const attachStored = async stored => {
                const storedAlignment = verifyMemoryAlignment(stored);
                const saved = storedAlignment.changed || (storedAlignment.sourceChatKey && storedAlignment.sourceChatKey !== getChatKey())
                    ? (await api.saveWorld(storedAlignment.world)).world
                    : storedAlignment.world;
                if (!current()) return null;
                bindCurrentChat(saved.id);
                updateRuntime({ world: saved });
                if (getSettings().embedMemoryInChat) await embedWorldInChat(saved, { force: Boolean(verifiedStored) });
                else await clearPortableSnapshot();
                return saved;
            };
            const boundElsewhere = alignment.code === 'branch-prefix-reused'
                || (existing && isWorldBoundToOtherConversation(getSettings().chatWorlds, existing.id, chatKey, alignment, context.name2));
            if (existing?.corrupt && !boundElsewhere) {
                const recovered = await api.recoverWorld(alignment.world);
                if (!current()) return null;
                bindCurrentChat(recovered.world.id);
                updateRuntime({ world: recovered.world, lastError: '' });
                if (getSettings().embedMemoryInChat) await embedWorldInChat(recovered.world, { force: true });
                else await clearPortableSnapshot();
                toast('success', 'Recovered this chat’s Continuity memory from its verified embedded copy.');
                return recovered.world;
            }
            if (existing && !boundElsewhere) {
                const stored = verifiedStored || storedOnServer || (await api.getWorld(existing.id)).world;
                if (!current()) return null;
                return await attachStored(stored);
            }
            // A copy is wanted only for a memory that belongs to a different
            // conversation on this device, or for a new branch. Ask for it
            // explicitly: importing under a stored ID now returns that memory.
            const copy = alignment.code === 'branch-prefix-reused' || Boolean(boundElsewhere);
            const imported = await api.importWorld(copy ? { ...alignment.world, id: '' } : alignment.world);
            if (!current()) return null;
            if (imported?.existing && imported.world?.id === portable.world.id) {
                // The stored memory appeared between the lookup and the import,
                // for example because a sync finished. Attach to it instead of a
                // duplicate so its vector collection is kept.
                const saved = await attachStored(imported.world);
                if (saved) toast('info', 'This chat’s memory was already stored on the server and was attached as is; its embedding index is kept.');
                return saved;
            }
            await reuseBranchEmbeddings(alignment, portable.world.id, imported.world);
            if (!current()) return null;
            bindCurrentChat(imported.world.id);
            updateRuntime({ world: imported.world });
            if (getSettings().embedMemoryInChat) await embedWorldInChat(imported.world);
            else await clearPortableSnapshot();
            toast('success', alignment.code === 'branch-prefix-reused'
                ? alignment.message
                : 'Restored this chat’s embedded Continuity memory.');
            return imported.world;
        }
        if (portable) await clearPortableSnapshot();
        const parentWorldId = parentChatKey ? getSettings().chatWorlds?.[parentChatKey] : '';
        if (parentWorldId && !(getSettings().deletedWorldIds || []).includes(parentWorldId)) {
            try {
                const parentWorld = (await api.getWorld(parentWorldId)).world;
                if (!current()) return null;
                const alignment = verifyMemoryAlignment(parentWorld, {
                    allowBranchReuse: true,
                    sourceChatKey: parentChatKey,
                });
                const imported = await api.importWorld({ ...alignment.world, id: '' });
                await reuseBranchEmbeddings(alignment, parentWorldId, imported.world);
                if (!current()) return null;
                bindCurrentChat(imported.world.id);
                updateRuntime({ world: imported.world });
                await embedWorldInChat(imported.world);
                toast('success', alignment.message);
                return imported.world;
            } catch (error) {
                console.warn('[Continuity] Could not reuse the parent branch’s verified Digest prefix.', error);
            }
        }
        if (!createIfMissing) return null;
        if (!current()) return null;
        const response = await api.createWorld(`${context.name2 || 'Chat'} · ${context.chatId || 'Memory'}`);
        if (!current()) return null;
        bindCurrentChat(response.world.id);
        updateRuntime({ world: response.world });
        await embedWorldInChat(response.world);
        return response.world;
    })();
    try { return await creatingChatMemory; }
    finally { creatingChatMemory = null; }
}

export function refreshModelProfiles() {
    const settings = getSettings();
    const selections = {
        extraction: $(DIRECT_PROFILE_SELECTORS.extraction).empty().append($('<option>').val('').text('Current active SillyTavern model')),
        retrieval: $(DIRECT_PROFILE_SELECTORS.retrieval).empty().append($('<option>').val('').text('Same as extraction model')),
        correction: $(DIRECT_PROFILE_SELECTORS.correction).empty().append($('<option>').val('').text('Same as extraction model')),
        summary: $(DIRECT_PROFILE_SELECTORS.summary).empty().append($('<option>').val('').text('Same as extraction model')),
    };
    for (const select of Object.values(selections)) {
        select
            .append($('<option>').val(DIRECT_CUSTOM_CHOICE).text('Direct OpenAI-compatible / proxy'))
            .append($('<option>').val(DIRECT_OPENROUTER_CHOICE).text('Direct OpenRouter'));
    }
    const unavailableProfiles = new Map();
    try {
        for (const profile of ConnectionManagerRequestService.getSupportedProfiles()) {
            const available = connectionProfileHasModel(profile);
            const model = available ? ` — ${String(profile.model).trim()}` : ' — model not set';
            if (!available) unavailableProfiles.set(profile.id, profile.name || 'Unnamed profile');
            for (const select of Object.values(selections)) {
                $('<option>').val(profile.id).text(`${profile.name}${model}`).prop('disabled', !available).appendTo(select);
            }
        }
    } catch (error) {
        console.warn('[Continuity] Could not list connection profiles', error);
    }
    let repaired = false;
    const repairedProfiles = [];
    for (const kind of DIRECT_KINDS) {
        const setting = DIRECT_PROFILE_SETTINGS[kind];
        const profileId = String(settings[setting] || '').trim();
        const exists = profileId === DIRECT_PROFILE_ID || [...selections[kind][0].options].some(option => option.value === profileId && !option.disabled);
        if (!exists && profileId) {
            if (unavailableProfiles.has(profileId)) repairedProfiles.push(`${directLabel(kind)}: ${unavailableProfiles.get(profileId)}`);
            settings[setting] = '';
            repaired = true;
        }
        selections[kind].val(directProfileChoice(settings[setting], settings[`${kind}DirectProvider`]));
    }
    if (repaired) saveSettings();
    if (repairedProfiles.length) {
        toast('warning', `Profiles without model IDs cannot make requests. Reset to extraction/default: ${repairedProfiles.join(', ')}. Add a model in Connection Manager or choose a Direct option.`);
    }
}

function bindModelProfileSelector(kind, onChange) {
    $(DIRECT_PROFILE_SELECTORS[kind]).on('change', function () {
        const selected = parseProfileChoice($(this).val());
        const settings = getSettings();
        settings[DIRECT_PROFILE_SETTINGS[kind]] = selected.profileId;
        if (selected.provider) settings[`${kind}DirectProvider`] = selected.provider;
        saveSettings();
        renderRuntime();
        onChange?.(settings);
    });
}

async function saveDirectApiKey(kind) {
    if (!DIRECT_KINDS.includes(kind)) throw new Error('Unknown direct API category.');
    const settings = getSettings();
    const input = directControl(kind, 'key');
    const value = String($(input).val() || '').trim();
    const context = directCredentialContext(settings, kind, SECRET_KEYS);
    if (value) credentialMemory.set(context, value);
    const saved = await credentialMemory.save(context);
    renderRuntime();
    return saved;
}

async function fetchDirectModels(kind) {
    if (!DIRECT_KINDS.includes(kind)) throw new Error('Unknown direct API category.');
    const keyInput = directControl(kind, 'key');
    if (String($(keyInput).val() || '').trim()) await saveDirectApiKey(kind);
    const settings = getSettings();
    const provider = settings[`${kind}DirectProvider`] === 'openrouter' ? 'openrouter' : 'custom';
    const urlInput = directControl(kind, 'url');
    const modelInput = directControl(kind, 'model');
    const selectId = directControl(kind, 'model_select');
    const statusId = directControl(kind, 'models_status');
    const url = String($(urlInput).val() || '').trim() || (provider === 'openrouter' ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1');
    const secretId = settings[provider === 'openrouter' ? `${kind}OpenRouterSecretId` : `${kind}DirectSecretId`] || '';
    $(statusId).text('Fetching models…');
    const models = await fetchDirectModelIds({ source: provider, apiUrl: url, secretId }, getRequestHeaders());
    const current = String($(modelInput).val() || '').trim();
    if (current && !models.includes(current)) models.unshift(current);
    if (!models.length) throw new Error('The endpoint returned no model IDs. Manual model entry remains available.');
    const select = $(selectId).empty();
    for (const model of models) $('<option>').val(model).text(model).appendTo(select);
    select.val(current && models.includes(current) ? current : models[0]).show();
    $(modelInput).val(select.val()).trigger('change');
    $(statusId).text(`${models.length} model option(s) loaded. You may still type a model ID manually.`);
    return models;
}

function formatRanges(ranges) {
    if (!ranges.length) return 'none';
    const shown = ranges.slice(0, 4).map(range => range.from === range.to ? `${range.from}` : `${range.from}–${range.to}`);
    return `${shown.join(', ')}${ranges.length > shown.length ? `, +${ranges.length - shown.length} more` : ''}`;
}

function updateTailLimitUI(settings) {
    const tokens = settings.rawTailMode !== 'turns';
    $('#continuity_tail_value')
        .attr('max', tokens ? 100000 : 100)
        .attr('step', tokens ? 1000 : 1);
    $('#continuity_tail_help').text(tokens
        ? 'Tokens only. 0 = dynamic: 25% of context, from 8k up to 25k.'
        : 'User/AI pairs only. 0 = dynamic: 8–30 turns based on context size.');
}

function updateInjectionPlacementUI(settings) {
    $('.continuity_in_chat_setting').toggle(settings.injectionPosition === 'at-depth');
}

function updateEmbeddingProviderUI(settings) {
    const provider = ['openrouter', 'voyage'].includes(settings.embeddingProvider) ? settings.embeddingProvider : 'proxy';
    renderCredentialInput('#continuity_embedding_api_key', embeddingCredentialContext(settings, SECRET_KEYS));
    $('#continuity_embedding_provider_choice').val(provider);
    const keyText = provider === 'openrouter'
        ? ['OpenRouter API key', 'Leave blank to keep the saved OpenRouter key']
        : provider === 'voyage'
            ? ['Voyage AI API key', 'Leave blank to keep the saved Voyage AI key']
            : ['Proxy password / embedding API key', 'Leave blank to keep the saved proxy password'];
    $('#continuity_embedding_key_label').text(keyText[0]);
    $('#continuity_embedding_api_key').attr('placeholder', keyText[1]);
    $('.continuity-embedding-proxy-setting').toggle(provider === 'proxy');
    $('.continuity-embedding-openrouter-setting').toggle(provider === 'openrouter');
    $('.continuity-embedding-voyage-setting').toggle(provider === 'voyage');
    $('#continuity_embedding_proxy_url').val(settings.embeddingProxyUrl);
    $('#continuity_embedding_openrouter_url').val(settings.embeddingOpenRouterUrl);
    $('#continuity_embedding_voyage_url').val(settings.embeddingVoyageUrl);
    setEmbeddingModelValue('#continuity_embedding_proxy_model', settings.embeddingProxyModel);
    setEmbeddingModelValue('#continuity_embedding_openrouter_model', settings.embeddingOpenRouterModel);
    setEmbeddingModelValue('#continuity_embedding_voyage_model', settings.embeddingVoyageModel);
    const slot = provider === 'openrouter' ? SECRET_KEYS.OPENROUTER
        : provider === 'voyage' ? SECRET_KEYS.CUSTOM : SECRET_KEYS.VLLM;
    const entries = Array.isArray(secret_state[slot]) ? secret_state[slot] : [];
    const stored = provider === 'voyage'
        ? Boolean(settings.embeddingVoyageSecretId)
            && entries.some(secret => secret?.id === settings.embeddingVoyageSecretId)
        : entries.length > 0;
    $('#continuity_embedding_key_status').text(stored ? 'A password/key is saved for this provider.' : 'No password/key is saved for this provider.');
}

function setEmbeddingModelValue(selector, model) {
    syncModelSelector(document.querySelector(selector), document.querySelector(`${selector}_select`), model);
}

async function saveEmbeddingKey(showToast = true) {
    const value = String($('#continuity_embedding_api_key').val() || '').trim();
    const context = embeddingCredentialContext(getSettings(), SECRET_KEYS);
    if (value) credentialMemory.set(context, value);
    const saved = await credentialMemory.save(context);
    renderRuntime();
    if (showToast) toast(saved ? 'success' : 'info', saved
        ? 'Embedding API key saved securely.' : 'No new key entered; existing saved key kept unchanged.');
    return saved;
}

function populateEmbeddingModels(selector, models, selected) {
    const choices = $(`${selector}_choices`).empty();
    for (const model of models) $('<option>').val(model).appendTo(choices);
    populateModelSelector(document.querySelector(selector), document.querySelector(`${selector}_select`), models, selected);
}

async function fetchEmbeddingModels() {
    await saveEmbeddingKey(false);
    const settings = getSettings();
    const provider = ['openrouter', 'voyage'].includes(settings.embeddingProvider) ? settings.embeddingProvider : 'proxy';
    const ids = await fetchEmbeddingModelIds(resolveEmbeddingConnection(settings), getRequestHeaders());
    const current = provider === 'openrouter' ? settings.embeddingOpenRouterModel
        : provider === 'voyage' ? settings.embeddingVoyageModel : settings.embeddingProxyModel;
    const models = embeddingModelChoices(ids, current);
    populateEmbeddingModels(`#continuity_embedding_${provider}_model`, models, current);
    $('#continuity_embedding_models_status').text(`${models.length} model option(s) loaded. Select a model above, or type a missing embedding model ID manually.`);
    return models;
}

function renderMemoryViewer(force = false) {
    const world = runtime.world;
    if (memoryEditSession) {
        if (memoryEditSession.worldId === world?.id && memoryEditSession.chatKey === getChatKey()) return;
        memoryEditSession = null;
        viewerSignature = '';
        $('#continuity_viewer_category, #continuity_viewer_search').prop('disabled', false);
    }
    const coverage = getProcessingCoverage(world);
    const signature = `${world?.id || ''}:${world?.revision ?? ''}:${getChatKey()}:${viewerCategory}:${viewerSearch}:${viewerPage}:${coverage.latestIndex}:${coverage.pending}`;
    if (!force && signature === viewerSignature) return;
    viewerSignature = signature;
    const result = memoryViewerPage(world, viewerCategory, viewerSearch, viewerPage, 30, getChatKey());
    viewerPage = result.page;
    $('#continuity_viewer_category').val(result.category);
    const checkpointStatus = result.category === 'scene' && coverage.pending
        ? ` · ${coverage.pending} newer or changed message(s) pending; this checkpoint is not injected as current state`
        : '';
    const storyCoverageStatus = result.category === 'story' && result.total
        ? ' · showing the complete active Chronicle frontier; source layers remain retained'
        : '';
    $('#continuity_viewer_status').text(world
        ? `${result.total} ${MEMORY_VIEW_CATEGORIES.find(item => item.key === result.category)?.label || 'memory'} record(s)${viewerSearch ? ' matching search' : ''} · page ${result.page + 1}/${result.pages}${checkpointStatus}${storyCoverageStatus}`
        : 'No memory loaded.');
    $('#continuity_viewer_previous').prop('disabled', !world || result.page <= 0);
    $('#continuity_viewer_next').prop('disabled', !world || result.page >= result.pages - 1);
    const container = $('#continuity_memory_viewer').empty();
    if (!world || !result.items.length) {
        $('<div>').addClass('continuity-viewer-item').text(world ? 'Nothing in this category.' : 'Open a chat to browse its memory.').appendTo(container);
        return;
    }
    for (const item of result.items) {
        const card = $('<article>').addClass('continuity-viewer-item').appendTo(container);
        const heading = $('<div>').addClass('continuity-viewer-heading').appendTo(card);
        $('<h5>').text(item.title || 'Untitled memory').appendTo(heading);
        if (item.editTarget) {
            $('<button>').attr({ type: 'button', title: 'Edit memory', 'aria-label': `Edit ${item.title || 'memory'}` })
                .addClass('menu_button continuity-memory-edit-button').append($('<i>').addClass('fa-solid fa-pencil').attr('aria-hidden', 'true'))
                .on('click', () => openStoredMemoryEditor(item, card)).appendTo(heading);
            if (item.editTarget.category === 'capsules') {
                const digest = world.capsules.find(record => record.id === item.editTarget.id);
                if (digest) $('<button>').attr({ type: 'button', title: 'Review a targeted repair in Correct memory' })
                    .addClass('menu_button continuity-memory-edit-button').text('Repair Digest')
                    .on('click', () => {
                        pendingCorrection = null;
                        $('#continuity_correction_preview_panel').prop('hidden', true);
                        const input = $('#continuity_correction_input').val(digestRepairInstruction(digest));
                        input.closest('details').prop('open', true);
                        $('#continuity_correction_status').text('Digest selected. Refine the request if needed, then Review correction. Nothing has been changed.');
                        input[0]?.scrollIntoView({ block: 'center' });
                        input.trigger('focus');
                    }).appendTo(heading);
            }
        }
        for (const field of item.fields) {
            const row = $('<div>').addClass('continuity-viewer-field').appendTo(card);
            $('<b>').text(`${field.label}: `).appendTo(row);
            $('<span>').text(field.value).appendTo(row);
        }
        const meta = $('<div>').addClass('continuity-viewer-meta').appendTo(card);
        if (item.importance !== null) $('<span>').text(`Importance ${item.importance}/5`).appendTo(meta);
        for (const source of item.sources) $('<span>').text(source).appendTo(meta);
        if (!meta.children().length) meta.remove();
    }
}

function openStoredMemoryEditor(item, card) {
    if (memoryEditSession) return;
    try {
        const world = runtime.world;
        const descriptor = describeMemoryEdit(world, item.editTarget);
        const session = { worldId: world.id, baseRevision: world.revision, chatKey: getChatKey(), target: descriptor.target };
        const close = () => {
            if (memoryEditSession !== session) return;
            memoryEditSession = null;
            $('#continuity_viewer_category, #continuity_viewer_search').prop('disabled', false);
            renderMemoryViewer(true);
        };
        const form = createMemoryEditForm({ descriptor,
            onCancel: close,
            onSave: async patch => {
                if (memoryEditSession !== session || session.chatKey !== getChatKey()) throw new Error('This editor belongs to a different chat.');
                await commitManualMemoryEdit({ worldId: session.worldId, baseRevision: session.baseRevision, target: session.target, patch });
                if (memoryEditSession !== session || session.chatKey !== getChatKey()) return;
                clearRetrievalExpansionCache();
                pendingCorrection = null;
                close();
                toast('success', 'Memory updated.');
            },
        });
        memoryEditSession = session;
        $('#continuity_viewer_category, #continuity_viewer_search, #continuity_viewer_previous, #continuity_viewer_next').prop('disabled', true);
        $('.continuity-memory-edit-button').prop('disabled', true);
        card[0].append(form);
        form.querySelector('textarea, input, select')?.focus();
    } catch (error) { toast('error', error.message); }
}

function renderHealthStatus(coverage = lastHealthCoverage) {
    lastHealthCoverage = coverage;
    const settings = getSettings();
    const health = continuityHealth(runtime, settings, coverage, Date.now(), getChatKey());
    const problems = (settings.healthProblemHistory || []).filter(problem => problem.chatKey === getChatKey());
    for (const id of ['continuity_health_card', 'continuity_header_health']) {
        const element = document.getElementById(id);
        if (element) element.dataset.level = health.level;
    }
    setElementText('#continuity_health_title', health.label);
    setElementText('#continuity_health_message', health.message);
    setElementText('#continuity_health_backlog', health.backlog);
    setElementText('#continuity_health_versions', health.versions);
    setElementText('#continuity_header_health', health.label);
    setElementText('#continuity_health_details', `Recent problems (${problems.length})`);
    const clearButton = document.getElementById('continuity_health_clear');
    if (clearButton) clearButton.disabled = !getChatKey() || (!problems.length && !health.hasProblem);
    if (healthDialogContent) {
        healthDialogContent.textContent = `${health.label}\n${health.message}\n\n${health.backlog}\n${health.versions}\n\nRecent problems for this chat\n${problems.length
            ? problems.map(problem => `${new Date(problem.time).toLocaleString()} · ${problem.source}${problem.count > 1 ? ` · ${problem.count} occurrences` : ''}\n${problem.message}`).join('\n\n')
            : 'No problems have been recorded for this chat.'}`;
    }
}

function clearCurrentHealthProblems() {
    const chatKey = getChatKey();
    if (!chatKey) return;
    clearHealthProblemHistory(getSettings(), chatKey);
    dismissHealthProblems(runtime, chatKey);
    saveSettings();
    renderHealthStatus();
}

async function openHealthDetails() {
    if (healthDialogContent) return;
    const content = document.createElement('pre');
    content.className = 'continuity-health-history';
    healthDialogContent = content;
    renderHealthStatus();
    try {
        await new Popup(content, POPUP_TYPE.TEXT, '', { okButton: 'Close', wide: true, leftAlign: true,
            customButtons: [{ text: 'Clear this chat’s log', action: clearCurrentHealthProblems,
                tooltip: 'Clear this chat’s problem log and dismiss displayed errors. Saved memory and recovery work are preserved.' }],
        }).show();
    } finally {
        if (healthDialogContent === content) healthDialogContent = null;
    }
}

function initHealthDisplay() {
    captureHealthProblems = createHealthProblemTracker({
        getChatKey,
        getHistory: () => getSettings().healthProblemHistory || [],
        getClearedAt: chatKey => getSettings().healthProblemClearedAt?.[chatKey] || 0,
        saveHistory: history => { getSettings().healthProblemHistory = history; saveSettings(); },
        isCancellation: isRuntimeCancellation,
        onProblem: message => notifyHealthProblem(message, { chatKey: getChatKey(),
            enabled: getSettings().showNotifications, toastr: window.toastr, options: { onclick: openHealthDetails } }),
    });
    document.getElementById('continuity_health_details')?.addEventListener('click', openHealthDetails);
    document.getElementById('continuity_health_clear')?.addEventListener('click', clearCurrentHealthProblems);
    captureHealthProblems(runtime);
    globalThis.setInterval(() => {
        if (document.hidden) return;
        renderHealthStatus();
        renderChronicleTokenCount();
        const silentRetry = (pendingStorageRetry?.chatKey === getChatKey() && pendingStorageRetry?.epoch === runtime.generation)
            || (typeof pendingEmbeddingRetry !== 'undefined' && pendingEmbeddingRetry?.chatKey === getChatKey() && pendingEmbeddingRetry?.epoch === runtime.generation);
        if ((runtime.storageError || silentRetry) && getSettings().enabled) recoverLiveUiAfterResume(true);
    }, 10000);
}

// The storage review is a list of checkboxes. Every label is a text node,
// because memory names are user content. Only what the user selects is sent
// back, after a confirmation that names the amount.
function openStorageCleanupDialog(plan, { remove }) {
    const content = document.createElement('div');
    content.className = 'continuity-cleanup';
    const rows = [];
    const group = (title, note, kind, items, describe) => {
        if (!items.length) return;
        const heading = document.createElement('h4');
        heading.textContent = title;
        const hint = document.createElement('div');
        hint.className = 'continuity-cleanup-hint';
        hint.textContent = note;
        content.append(heading, hint);
        for (const item of items) {
            const row = document.createElement('label');
            row.className = 'continuity-cleanup-item';
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.checked = Boolean(item.suggested);
            box.disabled = Boolean(item.inUse);
            const text = document.createElement('span');
            text.className = 'continuity-cleanup-text';
            const name = document.createElement('span');
            const detail = document.createElement('small');
            describe(item, name, detail);
            const size = document.createElement('span');
            size.className = 'continuity-cleanup-size';
            size.textContent = formatBytes(item.bytes);
            text.append(name, detail);
            row.append(box, text, size);
            content.append(row);
            rows.push({ item, row, box, kind });
        }
    };
    const when = value => value ? new Date(value).toLocaleString() : 'an unknown time';
    group('Memories that no chat uses', 'A deleted memory takes its embedding indexes with it. Only memories without any stored record are selected for you.', 'memories', plan.memories,
        (memory, name, detail) => {
            name.textContent = memory.name;
            detail.textContent = memory.broken ? `Damaged, so not selected: ${memory.error || 'it cannot be opened'}`
                : memory.inUse ? 'A memory job is still running, so it cannot be deleted now.'
                    : `${memory.records} stored record${memory.records === 1 ? '' : 's'} · revision ${memory.revision} · last saved ${when(memory.updatedAt)}`;
        });
    group('Embedding data without a memory', 'Left behind by a memory that was deleted or replaced. Nothing reads it.', 'orphaned', plan.orphaned,
        (orphan, name, detail) => {
            name.textContent = orphan.collection.replace(/^continuity_/u, '');
            detail.textContent = `${orphan.models} embedding index folder${orphan.models === 1 ? '' : 's'}${orphan.kinds.includes('detached') ? ' and an older cached copy' : ''}`;
        });
    group('Embedding folders of other models', 'An index keeps the model it was built with, so its other folders are never read. They are selected only where the index itself names the model in use; the others would be used again if you configure their model later.', 'superseded', plan.superseded,
        (folder, name, detail) => {
            name.textContent = folder.model === 'undefined' ? '(no model name)' : folder.model;
            detail.textContent = `of “${folder.worldName}”, which uses ${folder.keptModel}`;
        });
    const result = document.createElement('div');
    result.className = 'continuity-cleanup-result';
    result.setAttribute('role', 'status');
    content.append(result);
    let busy = false;
    const dialog = new Popup(content, POPUP_TYPE.TEXT, '', {
        okButton: false, cancelButton: 'Close', large: true, leftAlign: true, allowVerticalScrolling: true,
        customButtons: [{
            text: 'Delete selected',
            action: async () => {
                if (busy) return;
                const selection = { memories: [], orphaned: [], superseded: [] };
                for (const { item, box, kind } of rows) if (box.checked && !box.disabled) selection[kind].push(item);
                const count = selectionCount(selection);
                if (!count) {
                    result.textContent = 'Select at least one item first.';
                    return;
                }
                if (!window.confirm(`Permanently delete ${count} selected item${count === 1 ? '' : 's'} (${formatBytes(selectionBytes(selection))})? `
                    + 'This cannot be undone. Chat files are not changed, and a chat will not bring back a memory deleted here.')) return;
                busy = true;
                result.textContent = 'Deleting…';
                try {
                    const outcome = await remove(selection);
                    const gone = new Set(outcome.removed.map(item => item.kind === 'memory'
                        ? `memory|${item.id}` : `vectors|${item.collection}|${item.model || ''}`));
                    for (const { item, row, kind } of rows) {
                        if (gone.has(kind === 'memories' ? `memory|${item.id}` : `vectors|${item.collection}|${kind === 'superseded' ? item.model : ''}`)) row.remove();
                    }
                    result.textContent = describeCleanup(outcome);
                } catch (error) {
                    result.textContent = `Storage cleanup failed: ${error.message}`;
                } finally {
                    busy = false;
                }
            },
        }],
    });
    return dialog.show();
}

const measureChronicleTokens = createChronicleTokenMeter(getTokenCountAsync, renderChronicleTokenCount);

export function renderChronicleTokenCount() {
    if (!document.getElementById('continuity_chronicle_size')) return;
    const chatKey = getChatKey();
    const worldId = getBoundWorldId();
    const world = runtime.world?.id === worldId ? runtime.world : null;
    const text = world ? renderChronicleFrontier(world, chatKey) : '';
    let tokenizer;
    if (text) {
        try { tokenizer = getTokenizerModel(); } catch { /* No tokenizer available for the current connection. */ }
    }
    const measurement = measureChronicleTokens({ chatKey, tokenizer, text });
    setElementText('#continuity_chronicle_size', world || !worldId
        ? formatChronicleTokenStatus(measurement, chronicleTokenTarget(getSettings()))
        : 'Stored Story so far: loading saved memory…');
}

export function renderRuntime(refreshSettings = true) {
    const settings = getSettings();
    if (refreshSettings) {
        $('#continuity_enabled').prop('checked', settings.enabled);
        $('#continuity_notifications').prop('checked', settings.showNotifications);
        $('#continuity_retrieval_mode').val(settings.retrievalMode);
        $('#continuity_story_so_far').prop('checked', settings.storySoFarEnabled);
        $('#continuity_summary_thinking').val(settings.summaryThinkingMode);
        $('.continuity-embedding-setting').toggle(settings.retrievalMode === 'embedding-hybrid');
        $('.continuity-ai-setting').toggle(settings.retrievalMode === 'ai-expanded');
        $('#continuity_retrieval_messages').val(settings.retrievalQueryMessages);
        $('#continuity_embedding_top_k').val(settings.embeddingTopK);
        $('#continuity_embedding_threshold').val(settings.embeddingThreshold);
        updateEmbeddingProviderUI(settings);
        $('#continuity_embedding_provider').text(`Provider: ${embeddingProviderDescription()}`);
    }
    const rollingStory = runtime.world?.storySoFar?.[getChatKey()];
    const storyTo = Number(rollingStory?.to ?? -1);
    const chatKey = getChatKey();
    const chronicleNodes = (runtime.world?.chronicle || []).filter(node => node.chatKey === chatKey);
    const activeNodes = rollingStory?.sourceMode === 'chronicle' ? (rollingStory.nodeIds || []).length : 0;
    $('#continuity_story_progress').removeClass('continuity-error').text('Every completed Digest creates a source-linked C0 entry. Eligible older entries are promoted recursively without deleting their sources.');
    $('#continuity_story_status').text(rollingStory?.text
        ? `Chronicle stored through message ${storyTo + 1}: ${chronicleNodes.length} retained node(s), ${activeNodes} on the active frontier. The complete active frontier is included without token clipping.`
        : `No Chronicle is stored for this chat yet. Build memory to create C0 entries with Digest.`);
    const embedding = runtime.embeddingIndex;
    const embeddingTotal = Math.max(0, Number(embedding?.total) || 0);
    const embeddingIndexed = Math.min(embeddingTotal, Math.max(0, Number(embedding?.indexed) || 0));
    const embeddingPercent = embeddingTotal ? Math.floor((embeddingIndexed / embeddingTotal) * 100) : 0;
    const embeddingStatus = !embedding
        ? 'The optional index has not been checked.'
        : embedding.status === 'ready'
            ? `Ready: ${embedding.total || 0} records (${embedding.added || 0} added, ${embedding.removed || 0} removed).`
            : embedding.status === 'checking'
                ? embedding.phase
                : embedding.status === 'incomplete'
                    ? `Index update available: ${embeddingIndexed}/${embeddingTotal} records are stored; ${embedding.missing || 0} are missing.`
            : embedding.status === 'syncing'
                ? `${embedding.phase || 'Indexing'}: ${embeddingIndexed}/${embeddingTotal} records (${embeddingPercent}%)${embedding.batches ? ` · batch ${embedding.batch || 0}/${embedding.batches}` : ''}.`
                : embedding.status === 'pausing'
                    ? `${embedding.phase || 'Pausing'}: ${embeddingIndexed}/${embeddingTotal} records completed.`
                    : embedding.status === 'paused' || embedding.status === 'stopped'
                        ? `${embedding.phase}: ${embeddingIndexed}/${embeddingTotal} records completed.`
                : embedding.status === 'empty'
                    ? 'The derived embedding index is empty.'
                    : `Index interrupted: ${embedding.error || 'unknown error'} Completed vectors were preserved; use Resume index to continue.`;
    $('#continuity_embedding_status').text(embeddingStatus);
    $('#continuity_embedding_progress')
        .attr('max', Math.max(1, embeddingTotal))
        .val(embeddingIndexed)
        .toggle(['checking', 'incomplete', 'syncing', 'pausing', 'paused', 'stopped', 'error'].includes(embedding?.status));
    const embeddingActive = ['syncing', 'pausing'].includes(embedding?.status);
    const embeddingCanResume = ['paused', 'stopped', 'error'].includes(embedding?.status);
    const embeddingBuildLabel = embedding?.status === 'incomplete' || embeddingCanResume ? 'Continue index' : embedding?.status === 'ready' ? 'Update index' : 'Build index';
    $('#continuity_embedding_build')
        .toggle(!embeddingActive && !embeddingCanResume)
        .html(`<i class="fa-solid fa-hammer"></i> ${embeddingBuildLabel}`);
    $('#continuity_embedding_pause')
        .toggle(embeddingActive || embeddingCanResume)
        .prop('disabled', embedding?.status === 'pausing')
        .html(embeddingCanResume ? '<i class="fa-solid fa-play"></i> Resume index' : '<i class="fa-solid fa-pause"></i> Pause index');
    $('#continuity_embedding_stop').toggle(embeddingActive);
    if (refreshSettings) {
        $('#continuity_embedding_auto_sync').prop('checked', settings.embeddingAutoSync);
        $('#continuity_auto').prop('checked', settings.autoExtract);
        $('#continuity_review_extractions').prop('checked', settings.reviewBeforeCommit);
        $('#continuity_jb_enabled').prop('checked', settings.jbEnabled);
        $('#continuity_summary_prefill_enabled').prop('checked', settings.summaryPrefillEnabled);
        setControlValue('#continuity_summary_prefill', settings.summaryPrefill);
    }
    const rollback = getTailRollbackStatus();
    $('#continuity_repair_rollback')
        .toggle(rollback.detected)
        .html(`<i class="fa-solid fa-clock-rotate-left"></i> Repair rollback${rollback.detected ? ` (${rollback.removedMessages})` : ''}`);
    const latestDigest = getLatestDigestUndoStatus();
    $('#continuity_undo_latest_digest')
        .prop('disabled', runtime.processing || !latestDigest.available || !latestDigest.replayable)
        .attr('title', !latestDigest.available
            ? 'There is no saved Digest memory to undo for this chat.'
            : !latestDigest.replayable
                ? LEGACY_DIGEST_RESCAN_MESSAGE
                : `Undo Digest messages ${latestDigest.from}–${latestDigest.to}; chat messages will remain.`);
    if (refreshSettings) {
        $('#continuity_embed_chat').prop('checked', settings.embedMemoryInChat);
        $('#continuity_context_reduction').prop('checked', settings.contextReductionEnabled);
        $('#continuity_tail_mode').val(settings.rawTailMode);
        $('#continuity_tail_value').val(settings.rawTailValue);
        updateTailLimitUI(settings);
        $('#continuity_detail').val(settings.detail);
        $('#continuity_budget').val(settings.injectionBudgetTokens);
        $('#continuity_injection_position').val(settings.injectionPosition);
        $('#continuity_injection_depth').val(settings.injectionDepth);
        $('#continuity_injection_role').val(settings.injectionRole);
        updateInjectionPlacementUI(settings);
        $('#continuity_batch').val(settings.extractionBatchMessages);
        $('#continuity_chunk').val(settings.extractionChunkTokens);
        $('#continuity_extraction_output_tokens').val(settings.extractionOutputTokens);
        $('#continuity_idle_timeout').val(settings.requestIdleTimeoutSeconds);
        $('#continuity_retrieval_output_tokens').val(settings.retrievalOutputTokens);
        $('#continuity_correction_tokens').val(resolveCorrectionResponseTokens(settings.correctionResponseTokens));
        $('#continuity_hierarchy_mode').val(settings.hierarchyMode);
        $('#continuity_chronicle_capacity').val(settings.chronicleLayerCapacity);
        $('#continuity_chronicle_fan_in').val(settings.chroniclePromotionSize);
        $('#continuity_chronicle_token_target').val(chronicleTokenTarget(settings));
        $('#continuity_chronicle_context_share').val(chronicleContextShare(settings));
        $('#continuity_chronicle_source_tokens').val(Math.max(0, Math.round(Number(settings.chronicleSourceTokens) || 0)));
        $('#continuity_chronicle_output_tokens').val(Math.max(0, Math.round(Number(settings.chronicleOutputTokens) || 0)));
        $('#continuity_chronicle_parent_mode').val(settings.chronicleParentMode === 'narrative' ? 'narrative' : 'compact');
        $('#continuity_thinking').val(settings.thinkingMode);
        $('#continuity_retrieval_thinking').val(settings.retrievalThinkingMode);
        setControlValue('#continuity_retrieval_prompt', settings.retrievalSystemPrompt);
        setControlValue('#continuity_retrieval_template', settings.retrievalQueryTemplate);
        for (const kind of DIRECT_KINDS) renderDirectCategory(settings, kind);
        // These fields can contain tens of thousands of characters. Reassigning an
        // unchanged textarea value forces browsers to redo selection and layout work.
        setControlValue('#continuity_extraction_prompt', settings.extractionSystemPrompt);
        setControlValue('#continuity_jb_prompt', settings.jbPrompt);
        setControlValue('#continuity_extraction_template', settings.extractionTaskTemplate);
        setControlValue('#continuity_injection_prompt', settings.injectionInstruction);
        setControlValue('#continuity_chronicle_prompt', settings.chronicleSystemPrompt);
        setControlValue('#continuity_chronicle_template', settings.chronicleTaskTemplate);
    }
    $('#continuity_memory_name').text(runtime.world?.name || (getChatKey() ? 'No stored memory yet; it will be created when processing begins.' : 'Open a chat to begin.'));
    const attachment = runtime.world?.continuation;
    const attached = Boolean(attachment?.originWorldId);
    $('#continuity_attachment_status')
        .prop('hidden', !attached)
        .text(attached
            ? `ATTACHED CONTINUATION MEMORY · Source: “${attachment.originName || attachment.originWorldId}” · Source ID: ${attachment.originWorldId}. This chat is using a separate attached copy; destructive actions will not delete the source memory.`
            : '');
    $('#continuity_detach').prop('hidden', !attached);
    const history = readAttachmentHistory(getContext());
    const previous = attachmentSelection(history, getBoundWorldId()) ? history.previous : null;
    $('#continuity_restore_attachment').prop('hidden', !previous).prop('disabled', attachmentSwitchBusy);
    $('#continuity_previous_attachment').prop('hidden', !previous).text(previous
        ? (attachmentRestoreNotice?.chatKey === getChatKey() ? attachmentRestoreNotice.text
            : `Previous stored memory: “${previous.name || previous.id}”. Restoring keeps the current memory as a separate copy.`)
        : '');

    const queueText = runtime.queue.length ? ` · ${runtime.queue.length} queued` : '';
    const storyText = runtime.storyProcessing ? ` · Story ${runtime.storyStatus}` : '';
    $('#continuity_status').text(`${runtime.paused ? 'Paused' : runtime.status}${queueText}${storyText}`);
    const progress = runtime.progress;
    $('#continuity_progress').text(progress?.phase === 'pending'
        ? `Pending: ${progress.label || 'preparing work'} · messages ${Number(progress.from ?? 0) + 1}–${Number(progress.to ?? 0) + 1}`
        : progress
        ? `Processing chunk ${progress.current}/${progress.total} · messages ${progress.from}–${progress.to} · ~${progress.inputTokens || '?'} source tokens`
        : runtime.lastError ? `Last error: ${runtime.lastError}` : runtime.lastCompletedAt ? `Last completed: ${new Date(runtime.lastCompletedAt).toLocaleString()}` : 'Idle');
    const extractionReview = runtime.pendingExtractionReview;
    syncExtractionReviewPopup(extractionReview);
    $('#continuity_arc_status').text(runtime.arcError ? `Chronicle promotion deferred: ${runtime.arcError}` : runtime.arcStatus || 'Chronicle parents are derived non-destructively when a layer exceeds its capacity.');
    $('#continuity_retry_status').text(runtime.retryStatus || 'No manual build running.');
    const coverage = getProcessingCoverage();
    renderChronicleTokenCount();
    renderHealthStatus(coverage);
    $('#continuity_coverage').text(!runtime.world
        ? (getChatKey() ? 'Loading saved memory coverage…' : 'Open a chat to inspect memory coverage.')
        : coverage.total
        ? `${coverage.processed}/${coverage.total} messages processed · ${coverage.pending} pending (${coverage.buffered} protected buffer, ${coverage.changed} changed, ${coverage.outdated} need narrative upgrade) · ranges: ${formatRanges(coverage.pendingRanges)}`
        : 'No processable chat messages.');
    const reduction = runtime.contextReduction || {};
    const tailTurns = Math.max(0, Math.round(Number(reduction.tailTurns) || 0));
    const tailTokens = Math.max(0, Math.round(Number(reduction.tailTokens) || 0));
    const fixedPromptTokens = reduction.fixedPromptTokens == null ? null : Math.max(0, Math.round(Number(reduction.fixedPromptTokens) || 0));
    const totalPromptTokens = reduction.totalPromptTokens == null ? null : Math.max(0, Math.round(Number(reduction.totalPromptTokens) || 0));
    const safetyTokens = Math.max(0, Math.round(Number(reduction.safetyTokens) || 0));
    setElementHtml('#continuity_context_stats', String(reduction.mode || '').startsWith('active')
        ? `<span class="continuity-context-stat"><strong>Last request:</strong> kept ${tailTurns} recent turn(s) / ~${tailTokens} tokens</span>${fixedPromptTokens === null
            ? '<span class="continuity-context-stat"><strong>Other prompts:</strong> learning card/lorebook overhead</span>'
            : `<span class="continuity-context-stat"><strong>Other prompts:</strong> ~${fixedPromptTokens} tokens</span><span class="continuity-context-stat"><strong>Total sent:</strong> ${totalPromptTokens === null ? 'measuring' : `~${totalPromptTokens} tokens (history + all prompts)`}</span><span class="continuity-context-stat"><strong>Safety reserve:</strong> ${safetyTokens} tokens</span>`}`
        : `Context reduction: ${reduction.mode || 'waiting'}.`);

    const counts = worldCounts(runtime.world);
    setElementHtml('#continuity_counts', runtime.world
        ? Object.entries(counts).map(([name, count]) => `<span class="continuity-count">${name}: ${count}</span>`).join('')
        : 'No chat memory loaded.');
    // A large world can contain thousands of records. Build the viewer only
    // when the user explicitly opens it, not when settings itself opens.
    if ($('#continuity_memory_viewer_details').prop('open')) renderMemoryViewer();
    setElementText('#continuity_preview', runtime.lastInjection || runtime.injectionStatus || 'Checking memory injection…');
    setElementText(
        '#continuity_last_generation',
        runtime.lastGenerationRetrieval?.injection
            || 'No roleplay generation has been prepared since this chat was opened.',
    );
    setElementText(
        '#continuity_last_generation_status',
        runtime.lastGenerationRetrieval
            ? `Captured ${new Date(runtime.lastGenerationRetrieval.capturedAt).toLocaleString()} · ${runtime.lastGenerationRetrieval.injectionTokens} tokens actually prepared for generation.`
            : 'Waiting for the next roleplay generation.',
    );
    setElementText('#continuity_raw', runtime.lastRawResponse || 'No extraction yet.');
    let memoryProfile = null;
    if (settings.memoryProfileId) {
        if (settings.memoryProfileId === DIRECT_PROFILE_ID) {
            const openRouter = settings.extractionDirectProvider === 'openrouter';
            memoryProfile = { name: `Direct ${openRouter ? 'OpenRouter' : 'custom'} API`, model: openRouter ? settings.extractionOpenRouterModel : settings.extractionDirectModel };
        } else {
            try {
                const profile = ConnectionManagerRequestService.getProfile(settings.memoryProfileId);
                memoryProfile = { name: profile.name, model: profile.model, api: profile.api };
            } catch { memoryProfile = { missingProfileId: settings.memoryProfileId }; }
        }
    }
    const diagnostic = {
        health: continuityHealth(runtime, settings, coverage, Date.now(), getChatKey()),
        recentProblems: (settings.healthProblemHistory || []).filter(problem => problem.chatKey === getChatKey()),
        memoryJob: runtime.memoryJob || null,
        engine: runtime.status,
        storyEngine: runtime.storyStatus,
        storyProcessing: runtime.storyProcessing,
        storyProgress: runtime.storyProgress,
        storyLastError: runtime.storyLastError,
        paused: runtime.paused,
        queue: runtime.queue.length,
        activeApi: getContext().mainApi || null,
        activeModel: (() => { try { return getContext().getChatCompletionModel?.() || null; } catch { return null; } })(),
        extractionConnection: memoryProfile || 'Current active SillyTavern model',
        thinkingMode: settings.thinkingMode,
        thinkingControl: runtime.thinkingControl || null,
        lastGenerationRetrieval: retrievalSnapshotDiagnostics(runtime.lastGenerationRetrieval),
        nextRetrievalPreview: retrievalSnapshotDiagnostics(runtime.nextRetrievalPreview),
        embeddingIndex: runtime.embeddingIndex || null,
        chatMemory: runtime.world?.name || null,
        memoryRevision: runtime.world?.revision ?? null,
        currentChatLastProcessed: runtime.world?.sources?.[getChatKey()]?.lastProcessedIndex ?? null,
        processingCoverage: {
            processed: coverage.processed,
            pending: coverage.pending,
            extractable: coverage.extractable,
            buffered: coverage.buffered,
            changed: coverage.changed,
            outdated: coverage.outdated,
            neverProcessed: coverage.neverProcessed,
            pendingRanges: coverage.pendingRanges,
        },
        lastImportAlignment: runtime.importAlignment || null,
        injectionTokens: runtime.lastInjectionTokens,
        injectionStatus: runtime.injectionStatus,
        injectionPlacement: {
            position: settings.injectionPosition,
            depth: settings.injectionPosition === 'at-depth' ? settings.injectionDepth : null,
            role: settings.injectionRole,
        },
        contextReduction: runtime.contextReduction,
        lastStarted: runtime.lastStartedAt,
        lastCompleted: runtime.lastCompletedAt,
        validation: runtime.lastValidation || null,
        error: runtime.lastError || null,
        storage: runtime.health,
    };
    setElementText('#continuity_diagnostics', JSON.stringify(diagnostic, null, 2));
}

// Runtime status can update many times per second during extraction/indexing.
// Rendering at most four times per second keeps the settings panel responsive.
const scheduleRuntimeRender = createRenderScheduler(() => renderRuntime(false), undefined, { minInterval: 250 });

async function exportWorld() {
    if (!runtime.world) throw new Error('Open a chat and prepare its memory first.');
    verifySnapshotAlignment(runtime.world, 'export');
    const blob = new Blob([`${JSON.stringify(runtime.world, null, 2)}\n`], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `continuity-${runtime.world.id}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function downloadJson(value, filename) {
    const blob = new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function exportContinuationArc(includeRecap, verbatimCount) {
    const world = runtime.world;
    const chatKey = getChatKey();
    if (!world) throw new Error('Open a chat and prepare its memory first.');
    verifySnapshotAlignment(world, 'create a continuation arc');
    const revision = world.revision;
    let recap, dialogue;
    if (includeRecap) {
        const messages = () => {
            const chat = getContext().chat || [];
            return collectFingerprintMessages(chat).map(message => ({ ...message, rawText: String(chat[message.index].mes) }));
        };
        const source = messages();
        toast('info', 'Preparing the continuation recap…');
        const rawTailStart = await continuationRawTailStart(source, chatKey, getMaxContextSize());
        const recent = selectContinuationDialogue(world, chatKey, source, rawTailStart);
        dialogue = selectContinuationVerbatim(recent, verbatimCount);
        const transcriptIdentity = JSON.stringify(recent);
        const prompt = continuationRecapPrompt(world, chatKey, recent);
        const assertSource = () => {
            if (getChatKey() !== chatKey || runtime.world?.id !== world.id) {
                throw new Error('The source chat changed while preparing the recap. Return to it and try again.');
            }
            verifySnapshotAlignment(runtime.world, 'create a continuation arc');
            const current = selectContinuationDialogue(runtime.world, chatKey, messages(), rawTailStart);
            if (revision !== runtime.world.revision || transcriptIdentity !== JSON.stringify(current)
                || prompt !== continuationRecapPrompt(runtime.world, chatKey, current)) {
                throw new Error('The chat or its memory changed while preparing the recap. Export again for the latest context.');
            }
        };
        recap = await generateContinuationRecap(prompt, CONTINUATION_RECAP_SYSTEM, assertSource);
        assertSource();
    }
    const value = createContinuationPackage(runtime.world, undefined, recap, dialogue);
    downloadJson(value, `continuity-continuation-${world.id}.json`);
    return value;
}

function verifySnapshotAlignment(world, action) {
    const alignment = alignWithAttachmentHistory(world, getContext());
    if (alignment.ok) return alignment;
    const detail = String(alignment.message || 'The memory does not match the open chat.').replace(/^Import blocked:\s*/i, '');
    throw new Error(`Cannot ${action}: memory is still updating or is stale. ${detail}`);
}

async function importWorld(file) {
    const parsed = JSON.parse(await file.text());
    const alignment = verifyMemoryAlignment(parsed);
    if (!window.confirm(`${alignment.message}\n\nImport and attach this memory to the open chat?`)) return null;
    const previousWorldId = getBoundWorldId();
    const previousAttached = previousWorldId && runtime.world?.id === previousWorldId && Boolean(runtime.world?.continuation);
    const previousSharedElsewhere = worldIsSharedElsewhere(previousWorldId);
    const response = await api.importWorld(alignment.world);
    if (response?.existing) {
        // A memory that keeps its ID is never duplicated. Attach the stored
        // copy only if it verifies as this chat's memory.
        verifySnapshotAlignment(response.world, 'attach the stored copy of this memory');
    }
    bindCurrentChat(response.world.id);
    updateRuntime({ world: response.world });
    const resetHistory = forgetAttachmentSelection(response.world.id);
    const embedded = await embedWorldInChat(response.world);
    if (resetHistory && !embedded) await saveChatConditional();
    if (previousWorldId && previousWorldId !== response.world.id && !previousAttached && !previousSharedElsewhere) {
        try { await purgeEmbeddingIndex(previousWorldId); }
        catch (error) { console.warn('[Continuity] Could not remove the replaced memory’s derived embedding index.', error); }
        await api.deleteWorld(previousWorldId);
        markWorldDeleted(previousWorldId);
    }
    await refreshWorlds();
    if (response?.existing) {
        toast('info', `“${response.world.name}” is already stored on this server. The stored copy was attached; nothing was duplicated or replaced.`);
    } else toast('success', `Imported “${response.world.name}”. ${alignment.message}`);
    return response.world;
}

async function startContinuationArc(file) {
    const chatKey = getChatKey();
    if (!chatKey) throw new Error('Open the destination chat before starting a continuation arc.');
    const destinationWorldId = getBoundWorldId();
    if (runtime.processing || runtime.queue.length || runtime.storyProcessing) throw new Error('Stop or finish current memory processing first.');
    const parsed = JSON.parse(await file.text());
    const recap = parsed?.recap === undefined ? '' : validateContinuationRecap(parsed.recap);
    const dialogue = parsed?.recentDialogue === undefined ? [] : validateContinuationDialogue(parsed.recentDialogue);
    if (dialogue.length && !recap) throw new Error('This continuation file contains recent dialogue but is missing its recap.');
    const assertDestination = () => {
        if (getChatKey() !== chatKey || getBoundWorldId() !== destinationWorldId) {
            throw new Error('The destination chat changed. Open the intended chat and select the file again.');
        }
        if (recap && !canAddContinuationRecap(getContext().chat || [])) {
            throw new Error('This continuation includes a recap. Open a fresh chat with no messages other than its greeting.');
        }
    };
    assertDestination();
    if (parsed?.source?.worldId && parsed.source.worldId === destinationWorldId) {
        throw new Error('This is still the source chat. Open or create the new destination chat, then select Start continuation arc there.');
    }
    const prepared = prepareContinuationWorld(parsed, { chatKey });
    const inherited = [
        prepared.entities, prepared.facts, prepared.states,
        prepared.relationships, prepared.events, prepared.threads, prepared.backgrounds,
    ].reduce((total, records) => total + (records?.length || 0), 0);
    const warning = getBoundWorldId()
        ? '\n\nThis destination chat already has Continuity memory. Starting the arc will replace that destination memory after importing the continuation.'
        : '';
    const recapNotice = recap
        ? `\n\nThe generated recap${dialogue.length ? ` and ${dialogue.length} verbatim source message(s)` : ''} will be added together as the first user message without generating a reply.` : '';
    if (!window.confirm(`Start a new continuation arc from “${prepared.continuation.originName}”?\n\n${inherited} structured record(s), plus its Recursive Chronicle, will be inherited. Old source messages will not be replayed as separate turns.${recapNotice}${warning}`)) return null;

    const previousWorldId = getBoundWorldId();
    const previousAttached = previousWorldId && runtime.world?.id === previousWorldId && Boolean(runtime.world?.continuation);
    const previousSharedElsewhere = previousWorldId && Object.entries(getSettings().chatWorlds || {})
        .some(([boundChatKey, worldId]) => boundChatKey !== chatKey && worldId === previousWorldId);
    // The arc is this chat's own memory, never the source chat's: ask for a
    // copy explicitly instead of importing under the source memory's ID.
    const response = await api.importWorld({ ...prepared, id: '' });
    assertDestination();
    bindCurrentChat(response.world.id);
    const context = getContext();
    if (recap) {
        const message = createContinuationRecapMessage(recap, context.name1, undefined, dialogue);
        context.chat.push(message);
        if (context.chatMetadata) context.chatMetadata.tainted = true;
        context.addOneMessage(message);
    }
    updateRuntime({ world: response.world, importAlignment: { code: 'continuation-baseline', matched: 0, pending: (getContext().chat || []).length } });
    const resetHistory = forgetAttachmentSelection(response.world.id);
    const embedded = await embedWorldInChat(response.world, { force: true });
    if ((recap || resetHistory) && !embedded && getChatKey() === chatKey) await saveChatConditional();
    if (previousWorldId && previousWorldId !== response.world.id && !previousAttached && !previousSharedElsewhere) {
        try { await purgeEmbeddingIndex(previousWorldId); }
        catch (error) { console.warn('[Continuity] Could not remove the replaced destination memory’s derived embedding index.', error); }
        await api.deleteWorld(previousWorldId);
        markWorldDeleted(previousWorldId);
    }
    await refreshWorlds();
    toast('success', `Started a continuation arc from “${prepared.continuation.originName}”. ${dialogue.length ? 'Recap and verbatim dialogue added.' : recap ? 'Recap added to the chat.' : 'New chat messages remain pending for normal extraction.'}`);
    return response.world;
}

async function cleanChatExport(file) {
    const result = sanitizeChatExport(await file.text(), file.name);
    const blob = new Blob([result.text], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    const dot = file.name.lastIndexOf('.');
    const stem = dot > 0 ? file.name.slice(0, dot) : file.name;
    const extension = dot > 0 ? file.name.slice(dot) : (result.format === 'jsonl' ? '.jsonl' : '.json');
    link.download = `${stem}.cleaned${extension}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    return result.removed;
}

function worldIsSharedElsewhere(worldId, chatKey = getChatKey()) {
    return Boolean(worldId && chatKey && Object.entries(getSettings().chatWorlds || {})
        .some(([boundChatKey, boundWorldId]) => boundChatKey !== chatKey && boundWorldId === worldId));
}

function forgetAttachmentSelection(worldId) {
    const context = getContext();
    const history = readAttachmentHistory(context);
    if (!history || history.activeId === worldId) return false;
    assertAttachmentMetadataWritable(context, getContext());
    delete context.chatMetadata[ATTACHMENT_HISTORY_KEY];
    return true;
}

function alignWithAttachmentHistory(world, context) {
    const messages = collectFingerprintMessages(context.chat || []);
    const chatKey = getChatKey();
    const alignment = alignWorldToChat(world, messages, chatKey);
    if (!alignment.ok && world?.id && readAttachmentHistory(context)?.activeId === world.id) {
        try { return verifyAttachmentRestore(world, messages, chatKey); }
        catch { /* Keep the original alignment diagnostic. */ }
    }
    return alignment;
}

function syncAttachmentSelection() {
    if (attachmentSwitchBusy || runtime.processing || runtime.storyProcessing || runtime.queue.length) return;
    const boundId = getBoundWorldId();
    const active = attachmentSelection(readAttachmentHistory(getContext()), boundId);
    if (!active || active === boundId) return;
    stopEmbeddingIndexing({ resumeAutomatically: true });
    invalidateRuntimeWork('Loaded this chat’s synced attachment selection.');
    bindCurrentChat(active);
    updateRuntime({ world: null, lastInjection: '', lastInjectionTokens: 0, lastGenerationRetrieval: null, nextRetrievalPreview: null });
}

async function withAttachmentSwitch(run) {
    if (attachmentSwitchBusy || runtime.processing || runtime.storyProcessing || runtime.queue.length || runtime.pendingExtractionReview) {
        throw new Error('Finish or stop the current Continuity work before switching attachments.');
    }
    const context = getContext();
    const chatKey = getChatKey();
    const boundId = getBoundWorldId();
    if (!chatKey || !boundId) throw new Error('Open a chat with stored memory first.');
    assertAttachmentMetadataWritable(context, getContext());
    invalidateRuntimeWork('Switching this chat’s attachment.');
    const epoch = runtime.generation;
    const assertCurrent = () => {
        if (getChatKey() !== chatKey || getBoundWorldId() !== boundId || runtime.generation !== epoch
            || runtime.processing || runtime.storyProcessing || runtime.queue.length || runtime.pendingExtractionReview) {
            throw new Error('The chat or its memory changed while switching attachments. Try again from the intended chat.');
        }
        assertAttachmentMetadataWritable(context, getContext());
    };
    attachmentSwitchBusy = true;
    attachmentRestoreNotice = null;
    try {
        return await run(context, assertCurrent);
    } finally {
        attachmentSwitchBusy = false;
        renderRuntime();
    }
}

async function commitAttachmentSwitch(context, assertCurrent, world, previous, retryStatus) {
    assertCurrent();
    await saveAttachmentSwitch(context, getContext, world, previous, getSettings().embedMemoryInChat, async captured => {
        const character = characters[captured.characterId];
        const response = await fetch(captured.groupId ? '/api/chats/group/get' : '/api/chats/get', {
            method: 'POST',
            headers: getRequestHeaders(),
            cache: 'no-cache',
            body: JSON.stringify(captured.groupId ? { id: captured.chatId } : {
                file_name: captured.chatId, ch_name: character?.name, avatar_url: character?.avatar, character_id: character?.id,
            }),
        });
        if (!response.ok) throw new Error('SillyTavern could not verify the saved attachment link. The current memory was not switched.');
        const chat = await response.json();
        return Array.isArray(chat) ? chat[0]?.chat_metadata : null;
    });
    assertCurrent();
    stopEmbeddingIndexing({ resumeAutomatically: true });
    clearRetrievalExpansionCache();
    invalidateRuntimeWork(retryStatus);
    bindCurrentChat(world.id);
    updateRuntime({
        world, importAlignment: null, lastError: '', embeddingIndex: null,
        lastInjection: '', lastInjectionTokens: 0, lastGenerationRetrieval: null, nextRetrievalPreview: null,
        retryStatus,
    });
}

async function restorePreviousAttachment() {
    const context = getContext();
    const history = readAttachmentHistory(context);
    const chatKey = getChatKey();
    const currentId = getBoundWorldId();
    if (!history || history.activeId !== currentId) throw new Error('No previous attachment is available for this chat. Refresh its memory and try again.');
    return await withAttachmentSwitch(async (captured, assertCurrent) => {
        const previous = await loadPreviousAttachment(history, api.getWorld);
        assertCurrent();
        const { world: current } = await api.getWorld(currentId);
        assertCurrent();
        if (current?.id !== currentId) throw new Error('The current memory is not available to preserve. Wait for its files to finish syncing.');
        const aligned = verifyAttachmentRestore(previous, collectFingerprintMessages(captured.chat || []), chatKey);
        if (!window.confirm(`Restore “${previous.name || previous.id}” for this chat? The current memory will be kept separately and can be switched back to. Chat messages will not change.`)) return { cancelled: true };
        assertCurrent();
        const restored = aligned.changed ? (await api.saveWorld(aligned.world)).world : previous;
        assertCurrent();
        if (restored?.id !== previous.id) throw new Error('The stored memory changed unexpectedly and was not attached.');
        await commitAttachmentSwitch(captured, assertCurrent, restored, current, 'Previous memory restored. Current memory was retained separately.');
        return { world: restored };
    });
}

async function detachToEmptyMemory({ confirm = true } = {}) {
    const world = runtime.world;
    const chatKey = getChatKey();
    if (!world || !chatKey) throw new Error('Open a chat with attached memory first.');
    if (runtime.processing || runtime.storyProcessing) throw new Error('Stop memory and Story processing before detaching memory.');
    const attachment = world.continuation;
    const sharedElsewhere = worldIsSharedElsewhere(world.id, chatKey);
    if (!attachment && !sharedElsewhere) throw new Error('This chat is not using attached or shared memory.');
    const sourceName = attachment?.originName || attachment?.originWorldId || world.name;
    if (confirm && !window.confirm(`Detach “${sourceName}” from this chat? The attached stored memory and its source will not be changed or deleted. This chat will receive new, verified-empty memory.`)) return { cancelled: true };

    return await withAttachmentSwitch(async (context, assertCurrent) => {
        if (getBoundWorldId() !== world.id) throw new Error('The active memory has not finished loading.');
        const { world: retained } = await api.getWorld(world.id);
        assertCurrent();
        if (retained?.id !== world.id) throw new Error('The attached memory could not be verified in storage.');
        const replacement = (await api.createWorld(`${context.name2 || 'Chat'} · ${context.chatId || 'Memory'}`)).world;
        assertCurrent();
        const residuals = freshResetResiduals(replacement);
        if (residuals.length) throw new Error(`The detached replacement was not empty (${residuals.join(', ')}).`);
        await commitAttachmentSwitch(context, assertCurrent, replacement, retained,
            'Attached memory was detached without modifying it. Use Restore previous attachment to reconnect it.');
        blockSyncedRecovery(replacement.id);
        return { detached: true, retainedWorldId: world.id, world: replacement };
    });
}

async function deleteScope() {
    const world = runtime.world;
    if (!world) throw new Error('Open a chat and prepare its memory first.');
    if (runtime.processing || runtime.storyProcessing) throw new Error('Stop memory and Story processing before deleting memory.');
    if (world.continuation || worldIsSharedElsewhere(world.id)) {
        const result = await detachToEmptyMemory();
        if (!result.cancelled) toast('success', 'Attached memory retained and detached. This chat now has verified-empty memory.');
        return result;
    }
    if (!window.confirm(`Erase every Continuity record in “${world.name}” and leave this chat with verified-empty memory? This is the same purge used by Erase everything & start over, without rebuilding afterward.`)) return { cancelled: true };
    stopEmbeddingIndexing({ resumeAutomatically: true });
    clearRetrievalExpansionCache();
    try { await purgeEmbeddingIndex(world.id); }
    catch (error) { console.warn('[Continuity] Could not remove the deleted memory’s derived embedding index.', error); }
    const result = await eraseAllMemory();
    if (!getSettings().embedMemoryInChat) await clearPortableSnapshot();
    await refreshWorlds();
    toast('success', 'All memory was erased and verified empty.');
    return result;
}

async function continueFailedDigest() {
    const groupSize = resolveDigestGroupSize(getSettings().extractionBatchMessages);
    if (!getSettings().enabled) throw new Error('Continuity is disabled. Enable it before building memory.');
    // Build Memory is an explicit request to process pending work, so it also
    // serves as Resume after Stop, Pause, or an automatic rate-limit pause.
    if (runtime.paused) resumeRuntime();
    let confirmed = false;
    const completed = { continued: 0, chunks: 0, pendingMessages: 0, chroniclePromotions: 0, pendingTail: 0, bufferedMessages: 0 };
    while (true) {
        if (runtime.processing) throw new Error('Wait for current processing to finish.');
        const coverage = getProcessingCoverage();
        const eligible = completeDigestMessageCount(coverage.extractable, groupSize);
        completed.pendingTail = coverage.pending - eligible;
        completed.bufferedMessages = coverage.buffered;
        if (!eligible) return completed;
        if (!confirmed && eligible > 50) {
            if (!window.confirm(`Continue ${eligible} eligible Digest messages? This may make several extraction requests.`)) {
                return { ...completed, cancelled: true };
            }
            confirmed = true;
        }
        const result = await maybeAutoExtract(true);
        if (result?.cancelled) return { ...completed, cancelled: true };
        const updated = getProcessingCoverage();
        const remaining = completeDigestMessageCount(updated.extractable, groupSize);
        if (!result) {
            if (remaining < eligible) continue;
            throw new Error(`The Digest scheduler is busy and ${remaining} eligible message(s) remain pending.`);
        }
        completed.chunks += Number(result.chunks) || 0;
        completed.continued += Number(result.chunks) || (Number(result.messages) > 0 ? 1 : 0);
        completed.pendingMessages += Number(result.messages) || 0;
        completed.chroniclePromotions += Number(result.chroniclePromotions) || 0;
        if (remaining >= eligible) {
            throw new Error(`Digest processing made no progress; ${remaining} eligible message(s) remain pending.`);
        }
    }
}

function manualBuildStopped() {
    return new Error('Build stopped. Saved progress was kept.');
}

async function waitForExistingMemoryWork(stopSequence, chatKey = getChatKey()) {
    const current = () => runtime.stopSequence === stopSequence && getChatKey() === chatKey;
    if (!current()) throw manualBuildStopped();
    if (runtime.paused) resumeRuntime();
    continueQueue();
    if (!runtime.processing && !runtime.queue.length) return;
    updateRuntime({ retryStatus: 'Build is waiting for existing memory work to finish…' });
    await new Promise((resolve, reject) => {
        let unsubscribe = () => {};
        const inspect = state => {
            if (!current()) {
                unsubscribe();
                reject(manualBuildStopped());
                return;
            }
            if (state.paused) {
                resumeRuntime();
                continueQueue();
                return;
            }
            if (state.processing || state.queue.length) return;
            unsubscribe();
            resolve();
        };
        unsubscribe = onRuntimeChange(inspect);
        inspect(runtime);
    });
}

async function finishHierarchy(digest, clearRetrieval = false) {
    let chroniclePromotions = Number(digest.chroniclePromotions) || 0;
    const epoch = runtime.generation;
    updateRuntime({ processing: true, status: 'building', retryStatus: 'Digest complete. Promoting eligible Recursive Chronicle layers…' });
    try {
        while (await buildNextChronicle(undefined, epoch)) chroniclePromotions++;
        const cacheEntries = clearRetrieval ? clearRetrievalExpansionCache() : 0;
        updateRuntime({ status: 'idle', retryStatus: `Build complete: Digest ${digest.continued || digest.chunks || 0}, Chronicle promotions ${chroniclePromotions}${digest.pendingTail ? `; ${digest.pendingTail} recent message(s) remain raw (${digest.bufferedMessages || 0} protected by the stability buffer)` : ''}${clearRetrieval ? `, retrieval cache ${cacheEntries} cleared` : ''}.` });
        return { ...digest, chroniclePromotions, cacheEntries };
    } catch (error) {
        if (runtime.paused && isRuntimeCancellation(error)) {
            updateRuntime({ status: 'paused', lastError: '', retryStatus: runtime.retryStatus || 'Processing paused safely.' });
            return { ...digest, cancelled: true, chroniclePromotions };
        }
        if (error.code === 'CONTINUITY_INVALID_RESPONSE') {
            const hierarchyDeferred = `Chronicle promotion pending. ${error.message}`;
            updateRuntime({ status: 'idle', lastError: '', arcError: '', arcStatus: hierarchyDeferred, retryStatus: hierarchyDeferred, chronicleBlocked: true, chronicleDeferred: true });
            return { ...digest, chroniclePromotions, hierarchyDeferred };
        }
        updateRuntime({ status: 'error', retryStatus: `Build stopped safely: ${error.message}` });
        throw error;
    } finally {
        updateRuntime({ processing: false });
        if (!runtime.paused) continueQueue();
    }
}

async function withMemoryBuildIndexHold(run) {
    const stopSequence = runtime.stopSequence;
    const chatKey = getChatKey();
    const hold = holdEmbeddingIndexingForMemoryBuild();
    let result;
    try {
        await hold.settled;
        if (runtime.stopSequence !== stopSequence || getChatKey() !== chatKey) return { cancelled: true };
        result = await run();
    } finally {
        hold.release();
    }
    if (!result?.cancelled && !result?.hierarchyDeferred && runtime.stopSequence === stopSequence && getChatKey() === chatKey
        && !runtime.paused && getSettings().embeddingAutoSync && runtime.world?.id) {
        scheduleEmbeddingIndexSync(runtime.world);
    }
    return result;
}

async function buildMemory(stopSequence, chatKey) {
    if (restorePendingExtractionReview()) return { cancelled: true, reviewPending: true };
    await waitForExistingMemoryWork(stopSequence, chatKey);
    await ensureCurrentChatMemory(true);
    await waitForExistingMemoryWork(stopSequence, chatKey);
    // A version upgrade makes every older Digest range divergent. Remove those
    // contributions before the first replacement chunk is prompted, so old
    // future ranges cannot leak into earlier rebuilt ranges or donate stale IDs.
    while (true) {
        const repair = await repairDivergedBranch();
        if (!repair.deferred) break;
        await waitForExistingMemoryWork(stopSequence, chatKey);
    }
    if (runtime.stopSequence !== stopSequence || getChatKey() !== chatKey) throw manualBuildStopped();
    const digest = await continueFailedDigest();
    if (digest.cancelled || runtime.stopSequence !== stopSequence || getChatKey() !== chatKey) return { ...digest, cancelled: true };
    return finishHierarchy(digest, false);
}

function waitForBuildRestart(delay, isCurrent) {
    return new Promise((resolve, reject) => {
        let unsubscribe = () => {};
        const timer = globalThis.setTimeout(() => {
            unsubscribe();
            if (isCurrent()) resolve();
            else reject(manualBuildStopped());
        }, delay);
        const inspect = () => {
            if (!isCurrent()) {
                globalThis.clearTimeout(timer);
                unsubscribe();
                reject(manualBuildStopped());
            }
        };
        unsubscribe = onRuntimeChange(inspect);
        inspect(runtime);
    });
}

function buildFailureCanRetry(error) {
    return isTransientApiError(error)
        || /wait for current processing|already running|processing lock|scheduler is busy|processing made no progress|source message changed|revision conflict|\b409\b/iu.test(String(error?.message || error || ''));
}

async function runMemoryBuildWithRestart() {
    const stopSequence = runtime.stopSequence;
    const chatKey = getChatKey();
    const current = () => runtime.stopSequence === stopSequence && getChatKey() === chatKey;
    let failures = 0;
    const maxFailures = 5;
    if (runtime.paused) resumeRuntime();
    try {
        while (true) {
            if (!current()) return { cancelled: true };
            if (runtime.paused) resumeRuntime();
            try {
                const result = await buildMemory(stopSequence, chatKey);
                if (!current()) return { cancelled: true };
                if (result.cancelled || result.hierarchyDeferred) return result;
                updateRuntime({ processing: false, status: 'idle', lastError: '' });
                return result;
            } catch (error) {
                if (!current() || isRuntimeCancellation(error)) return { cancelled: true };
                updateRuntime({ processing: false });
                if (!buildFailureCanRetry(error)) {
                    updateRuntime({ status: 'error', lastError: error.message, retryStatus: `Build stopped safely: ${error.message}` });
                    throw error;
                }
                failures++;
                if (failures >= maxFailures) {
                    const message = `Build stopped after ${failures} temporary failures to limit repeated API requests. Saved progress was kept.`;
                    updateRuntime({ status: 'error', lastError: error.message, retryStatus: message });
                    throw new Error(message, { cause: error });
                }
                const delay = Math.min(20000, 2000 * (2 ** Math.min(4, failures - 1)));
                const message = `Build activity failed (${error.message}). Restarting in ${Math.round(delay / 1000)}s (attempt ${failures + 1})…`;
                updateRuntime({ processing: true, status: 'building', lastError: '', retryStatus: message });
                try { await waitForBuildRestart(delay, current); }
                catch (error) { if (!current()) return { cancelled: true }; throw error; }
                finally { if (current()) updateRuntime({ processing: false }); }
            }
        }
    } finally {
        if (current() && runtime.status === 'building') {
            updateRuntime({ processing: false });
        }
    }
}

function buildMemoryWithRestart() {
    if (activeMemoryBuild) return activeMemoryBuild;
    $('#continuity_build').prop('disabled', true);
    activeMemoryBuild = withMemoryBuildIndexHold(runMemoryBuildWithRestart).finally(() => {
        activeMemoryBuild = null;
        $('#continuity_build').prop('disabled', false);
    });
    return activeMemoryBuild;
}

async function repairRollback() {
    if (restorePendingExtractionReview()) return { cancelled: true, reviewPending: true };
    const rollback = getTailRollbackStatus();
    if (!rollback.detected) return { cancelled: true };
    if (!window.confirm(`Repair memory after removing ${rollback.removedMessages} tail message(s)? Unaffected Digest extraction results will be replayed locally; only a partially cut range may call the model.`)) return { cancelled: true };
    const repaired = await repairTailRollback();
    return finishHierarchy({ continued: repaired.reextracted, ...repaired }, true);
}

async function undoLatestDigestMemory() {
    const latest = getLatestDigestUndoStatus();
    if (!latest.available) throw new Error('There is no saved Digest memory to undo for this chat.');
    if (!latest.replayable) throw new Error(LEGACY_DIGEST_RESCAN_MESSAGE);
    const dependent = [
        latest.dependentChronicle ? `${latest.dependentChronicle} dependent Chronicle node(s)` : '',
    ].filter(Boolean).join(' and ');
    if (!window.confirm(`Undo the latest Digest for messages ${latest.from}–${latest.to}?\n\nThe chat messages will stay, but this Digest, facts, states, relationships, events, threads, and backgrounds established by it${dependent ? `, plus ${dependent}` : ''} will be removed. These messages become incomplete memory and will be rebuilt before the next roleplay reply.`)) return { cancelled: true };
    clearRetrievalExpansionCache();
    const result = await undoLatestDigest();
    scheduleEmbeddingIndexSync(result.world, 0);
    renderMemoryViewer(true);
    return result;
}

async function restartBuild() {
    if (restorePendingExtractionReview()) return { cancelled: true, reviewPending: true };
    await ensureCurrentChatMemory(true);
    const messageCount = getContext().chat?.length || 0;
    const attached = Boolean(runtime.world?.continuation || worldIsSharedElsewhere(runtime.world?.id));
    const attachmentNotice = runtime.world?.continuation
        ? `\n\nATTACHED MEMORY: “${runtime.world.continuation.originName || runtime.world.continuation.originWorldId}” will be detached and retained unchanged. Only this chat’s messages will be rebuilt into a new owned memory.`
        : attached
            ? '\n\nSHARED MEMORY: the shared world will be detached and retained unchanged. Only this chat’s messages will be rebuilt into a new owned memory.'
            : '';
    if (!window.confirm(`Rebuild Continuity from the beginning for all ${messageCount} chat messages? Delete All and Start Over use the same verified-empty purge; Start Over then rebuilds Digest and Recursive Chronicle automatically. Reviewed corrections, Chronicle nodes, extraction records, retrieval cache, and vectors belonging to this chat are cleared.${attachmentNotice}`)) return { cancelled: true };
    return withMemoryBuildIndexHold(async () => {
        clearRetrievalExpansionCache();
        if (attached) {
            await detachToEmptyMemory({ confirm: false });
        } else {
            try { await purgeEmbeddingIndex(runtime.world?.id); }
            catch (error) { console.warn('[Continuity] Could not purge the old derived embedding index before Start Over.', error); }
        }
        const digest = await restartDigestFromScratch();
        return digest.cancelled ? digest : finishHierarchy(digest, true);
    });
}

async function rebuildHierarchy() {
    if (restorePendingExtractionReview()) return { cancelled: true, reviewPending: true };
    await ensureCurrentChatMemory(true);
    const digestCount = runtime.world?.capsules?.length || 0;
    if (!digestCount) throw new Error('There are no Digest records to build Chronicle parents from. Use Build or erase everything and start over.');
    if (!window.confirm(`Rebuild every Recursive Chronicle layer from the ${digestCount} existing Digest record(s)? Every C0 will be recreated locally; eligible C1+ parents will be regenerated. Digest, structured memory books, and extraction records will remain untouched.`)) return { cancelled: true };
    return withMemoryBuildIndexHold(async () => {
        const reset = await restartHierarchyFromDigest();
        if (reset.cancelled || reset.hierarchyDeferred) return reset;
        return finishHierarchy(reset, true);
    });
}

async function reviewCorrection() {
    const instruction = String($('#continuity_correction_input').val() || '').trim();
    pendingCorrection = null;
    $('#continuity_correction_preview_panel').prop('hidden', true);
    $('#continuity_correction_status').text('Reviewing matching stored memory…');
    const proposal = await reviewMemoryCorrection(instruction);
    pendingCorrection = proposal;
    $('#continuity_correction_preview').text(formatCorrectionPreview(proposal));
    $('#continuity_correction_preview_panel').prop('hidden', false);
    $('#continuity_correction_status').text(`${proposal.operations.length} proposed change(s). Nothing has been saved yet.`);
    return proposal;
}

async function applyReviewedCorrection() {
    if (!pendingCorrection) throw new Error('Review a correction before applying it.');
    const result = await commitMemoryCorrection(pendingCorrection);
    pendingCorrection = null;
    $('#continuity_correction_input').val('');
    $('#continuity_correction_preview').text('');
    $('#continuity_correction_preview_panel').prop('hidden', true);
    $('#continuity_correction_status').text(result.hierarchyError
        ? `Correction saved, but hierarchy rebuilding stopped: ${result.hierarchyError}`
        : `Applied ${result.changed} change(s); created ${result.chroniclePromotions || 0} replacement Chronicle parent(s).`);
    clearRetrievalExpansionCache();
    scheduleEmbeddingIndexSync(result.world, 0);
    renderMemoryViewer(true);
    return result;
}

let pendingRecheck = null;
let recheckUndo = null;
let recheckBusy = false;
let recheckPanelScope = null;

function renderRecheckControls() {
    const worldId = getBoundWorldId(), chatKey = getChatKey();
    const sameChat = value => value?.worldId === worldId && value?.chatKey === chatKey;
    const busy = recheckBusy || runtime.processing || runtime.storyProcessing || Boolean(runtime.pendingExtractionReview) || runtime.queue.length > 0;
    if (recheckPanelScope && !sameChat(recheckPanelScope)) {
        pendingRecheck = null;
        recheckPanelScope = null;
        $('#continuity_recheck_preview').text('').prop('hidden', true);
        $('#continuity_recheck_status').text('Chat changed; run a new recheck for this memory.');
    }
    $('#continuity_recheck_start').prop('disabled', busy || !worldId);
    $('#continuity_recheck_apply').prop('disabled', busy || !sameChat(pendingRecheck) || !pendingRecheck?.changes.length);
    $('#continuity_recheck_discard').prop('disabled', busy);
    $('#continuity_recheck_undo').prop('disabled', busy || !sameChat(recheckUndo));
    if (recheckBusy) $('#continuity_recheck_status').text(runtime.retryStatus || 'Rechecking continuity…');
}

async function reviewRecheck() {
    pendingRecheck = null;
    recheckPanelScope = { worldId: getBoundWorldId(), chatKey: getChatKey() };
    $('#continuity_recheck_preview').text('').prop('hidden', true);
    recheckBusy = true;
    renderRecheckControls();
    try {
        pendingRecheck = await reviewContinuityAlignment();
        $('#continuity_recheck_preview').text(formatRecheckPreview(pendingRecheck)).prop('hidden', false);
        $('#continuity_recheck_status').text(`Review complete. ${pendingRecheck.changes.length} repair(s), ${pendingRecheck.issues.length} unresolved issue(s). Memory has not changed.`);
    } finally { recheckBusy = false; renderRecheckControls(); }
}

async function applyRecheck() {
    if (!pendingRecheck?.changes.length) return;
    recheckBusy = true;
    renderRecheckControls();
    try {
        const result = await commitContinuityAlignment(pendingRecheck);
        recheckUndo = result.undo || null;
        pendingRecheck = null;
        $('#continuity_recheck_preview').text('').prop('hidden', true);
        if (recheckUndo && (recheckUndo.worldId !== getBoundWorldId() || recheckUndo.chatKey !== getChatKey())) return;
        clearRetrievalExpansionCache();
        scheduleEmbeddingIndexSync(result.world, 0);
        renderMemoryViewer(true);
        $('#continuity_recheck_status').text(`Saved ${result.changed} selective repair(s).${result.hierarchyError ? ` Follow-up needs attention: ${result.hierarchyError}` : ' Original chat and unrelated memory were preserved.'}`);
    } finally { recheckBusy = false; renderRecheckControls(); }
}

function cancelCorrection() {
    pendingCorrection = null;
    $('#continuity_correction_preview').text('');
    $('#continuity_correction_preview_panel').prop('hidden', true);
    $('#continuity_correction_status').text('Correction cancelled; nothing was changed.');
}

export function initUI({ scheduleMemoryMaintenance = null } = {}) {
    scheduleResumedMemoryMaintenance = scheduleMemoryMaintenance;
    const settings = getSettings();
    initHealthDisplay();
    installNativeChatExportBridge();
    installReviewRecoveryListeners();
    installLiveUiRecoveryListeners();
    initSectionToggle();
    document.getElementById('continuity_settings')?.addEventListener('inline-drawer-toggle', () => {
        // SillyTavern emits the toggle before the drawer becomes visible.
        // Refresh on the next frame so the real enabled state is displayed.
        requestAnimationFrame(() => setTimeout(() => renderRuntime(true), 50));
    });
    document.getElementById('continuity_memory_viewer_details')?.addEventListener('toggle', event => {
        if (event.currentTarget.open) renderMemoryViewer(true);
    });
    $('#continuity_reset_defaults').on('click', async () => {
        if (!window.confirm('Reset all Continuity settings and prompts to their built-in defaults? Stored memory and chat bindings will not be changed.')) return;
        resetConfigurationSettings();
        await refreshWorlds();
        refreshModelProfiles();
        renderRuntime();
        scheduleMemoryMaintenance?.();
        toast('success', 'Continuity configuration reset. Stored memory was not changed.');
    });
    setSetting('#continuity_enabled', 'enabled', Boolean, () => scheduleMemoryMaintenance?.());
    setSetting('#continuity_notifications', 'showNotifications', Boolean);
    bindStorageConversionControls({ api,
        panel: document.getElementById('continuity_storage_upkeep'),
        button: document.getElementById('continuity_check_storage'),
        status: document.getElementById('continuity_storage_conversion_status'),
    });
    bindStorageCleanupControls({ api,
        button: document.getElementById('continuity_review_storage'),
        status: document.getElementById('continuity_storage_review_status'),
        getSettings, saveSettings, refreshWorlds,
        review: (plan, tools) => openStorageCleanupDialog(plan, tools),
    });
    document.getElementById('continuity_storage_upkeep')?.addEventListener('toggle', async event => {
        if (!event.currentTarget.open) return;
        $('#continuity_save_storage_policy').prop('disabled', true);
        try {
            const { policy } = await api.getStoragePolicy();
            $('#continuity_shard_retention').val(policy.shardRetentionDays);
            $('#continuity_save_storage_policy').prop('disabled', false);
            $('#continuity_storage_policy_status').text('Server policy loaded. Applies to all this user’s worlds.');
        } catch (error) {
            $('#continuity_storage_policy_status').text(error.status === 404
                ? 'Restart SillyTavern to load the server plugin with storage upkeep support.' : error.message);
        }
    });
    $('#continuity_save_storage_policy').on('click', async () => {
        $('#continuity_save_storage_policy').prop('disabled', true);
        try {
            const { policy } = await api.saveStoragePolicy({ shardRetentionDays: Number($('#continuity_shard_retention').val()) });
            $('#continuity_storage_policy_status').text(policy.shardRetentionDays
                ? `Saved: superseded shards become eligible after ${policy.shardRetentionDays} full day(s) observed unreferenced; backup versions expire after the same period.`
                : 'Saved: automatic shard pruning is disabled. Old versions will accumulate indefinitely.');
        } catch (error) { $('#continuity_storage_policy_status').text(error.message); }
        finally { $('#continuity_save_storage_policy').prop('disabled', false); }
    });
    setSetting('#continuity_retrieval_mode', 'retrievalMode', value => ['ai-expanded', 'embedding-hybrid'].includes(value) ? value : 'local');
    setSetting('#continuity_story_so_far', 'storySoFarEnabled', Boolean);
    setSetting('#continuity_summary_thinking', 'summaryThinkingMode');
    $('#continuity_retrieval_mode').on('change', () => {
        scheduleEmbeddingIndexSync(runtime.world, 0);
    });
    setSetting('#continuity_retrieval_messages', 'retrievalQueryMessages', value => Math.min(50, Math.max(2, Number(value) || 6)));
    setSetting('#continuity_embedding_provider_choice', 'embeddingProvider', value => ['openrouter', 'voyage'].includes(value) ? value : 'proxy');
    bindCredentialInput('#continuity_embedding_api_key');
    setSetting('#continuity_embedding_proxy_url', 'embeddingProxyUrl', value => String(value || '').trim());
    setSetting('#continuity_embedding_openrouter_url', 'embeddingOpenRouterUrl', value => String(value || '').trim());
    setSetting('#continuity_embedding_voyage_url', 'embeddingVoyageUrl', value => String(value || '').trim());
    setSetting('#continuity_embedding_proxy_model', 'embeddingProxyModel', value => String(value || '').trim());
    setSetting('#continuity_embedding_openrouter_model', 'embeddingOpenRouterModel', value => String(value || '').trim());
    setSetting('#continuity_embedding_voyage_model', 'embeddingVoyageModel', value => String(value || '').trim());
    for (const [selector, setting] of [
        ['#continuity_embedding_proxy_url', 'embeddingProxyUrl'],
        ['#continuity_embedding_openrouter_url', 'embeddingOpenRouterUrl'],
        ['#continuity_embedding_voyage_url', 'embeddingVoyageUrl'],
        ['#continuity_embedding_proxy_model', 'embeddingProxyModel'],
        ['#continuity_embedding_openrouter_model', 'embeddingOpenRouterModel'],
        ['#continuity_embedding_voyage_model', 'embeddingVoyageModel'],
    ]) rememberTextInput(selector, setting);
    for (const provider of ['proxy', 'openrouter', 'voyage']) {
        const selector = `#continuity_embedding_${provider}_model`;
        bindModelSelector(document.querySelector(selector), document.querySelector(`${selector}_select`));
    }
    setSetting('#continuity_embedding_top_k', 'embeddingTopK', value => Math.min(200, Math.max(10, Number(value) || 100)));
    setSetting('#continuity_embedding_threshold', 'embeddingThreshold', value => Math.min(1, Math.max(0, Number(value) || 0)));
    setSetting('#continuity_embedding_auto_sync', 'embeddingAutoSync', Boolean);
    $('#continuity_embedding_auto_sync').on('change', () => {
        if (getSettings().embeddingAutoSync && runtime.world) scheduleEmbeddingIndexSync(runtime.world, 0);
    });
    $('#continuity_embedding_provider_choice, #continuity_embedding_proxy_url, #continuity_embedding_openrouter_url, #continuity_embedding_voyage_url, #continuity_embedding_proxy_model, #continuity_embedding_openrouter_model, #continuity_embedding_voyage_model').on('change', () => {
        if (runtime.world) scheduleEmbeddingIndexSync(runtime.world, 0);
    });
    $('#continuity_embedding_save_key').on('click', () => {
        saveEmbeddingKey().then(() => {
            if (runtime.world) scheduleEmbeddingIndexSync(runtime.world, 0);
        }).catch(error => toast('error', error.message));
    });
    $('#continuity_embedding_fetch_models').on('click', () => {
        $('#continuity_embedding_models_status').text('Fetching embedding models…');
        fetchEmbeddingModels()
            .then(models => toast('success', `Fetched ${models.length} embedding model option(s).`))
            .catch(error => {
                $('#continuity_embedding_models_status').text(error.message);
                toast('error', error.message);
            });
    });
    setSetting('#continuity_auto', 'autoExtract', Boolean, () => scheduleMemoryMaintenance?.());
    setSetting('#continuity_review_extractions', 'reviewBeforeCommit', Boolean);
    setSetting('#continuity_jb_enabled', 'jbEnabled', Boolean);
    setSetting('#continuity_summary_prefill_enabled', 'summaryPrefillEnabled', Boolean);
    setSetting('#continuity_summary_prefill', 'summaryPrefill', String);
    $('#continuity_embed_chat').on('change', async function () {
        const enabled = $(this).prop('checked');
        getSettings().embedMemoryInChat = enabled;
        saveSettings();
        try {
            if (enabled) {
                const world = runtime.world
                    || (getBoundWorldId() ? await loadBoundWorld() : await ensureCurrentChatMemory(true));
                if (world) await embedWorldInChat(world, { force: true });
            } else {
                await clearPortableSnapshot();
            }
            toast('info', enabled ? 'Portable memory embedding is enabled for all chats.' : 'Embedding is off globally. This chat is clean; other chats are cleaned when opened.');
        } catch (error) {
            toast('error', `Could not save the chat-file embedding change: ${error.message}`);
        } finally {
            renderRuntime();
        }
    });
    setSetting('#continuity_context_reduction', 'contextReductionEnabled', Boolean);
    setSetting('#continuity_tail_mode', 'rawTailMode', value => value === 'turns' ? 'turns' : 'tokens');
    setSetting('#continuity_tail_value', 'rawTailValue', value => {
        const maximum = getSettings().rawTailMode === 'turns' ? 100 : 100000;
        return Math.min(maximum, Math.max(0, Number(value) || 0));
    });
    setSetting('#continuity_detail', 'detail');
    setSetting('#continuity_budget', 'injectionBudgetTokens', value => Math.max(0, Number(value) || 0));
    setSetting('#continuity_injection_position', 'injectionPosition');
    setSetting('#continuity_injection_depth', 'injectionDepth', value => Math.min(100, Math.max(0, Number(value) || 0)));
    setSetting('#continuity_injection_role', 'injectionRole');
    $('#continuity_batch').on('change', function () {
        const result = validateDigestGroupSize($(this).val());
        $(this).val(result.value);
        getSettings().extractionBatchMessages = result.value;
        saveSettings();
        renderRuntime();
        scheduleMemoryMaintenance?.();
        if (!result.valid) settingWarning(`Messages per Digest must be a whole number from 2 to 50. Adjusted to ${result.value}.`);
    });
    setSetting('#continuity_chunk', 'extractionChunkTokens', value => Math.max(0, Number(value) || 0));
    setSetting('#continuity_extraction_output_tokens', 'extractionOutputTokens', normalizeExtractionOutputTokens);
    setSetting('#continuity_idle_timeout', 'requestIdleTimeoutSeconds', value => Math.max(1, Math.floor(Number(value) || 600)));
    setSetting('#continuity_retrieval_output_tokens', 'retrievalOutputTokens', normalizeExtractionOutputTokens);
    setSetting('#continuity_correction_tokens', 'correctionResponseTokens', resolveCorrectionResponseTokens);
    const scheduleChronicleMaintenance = () => {
        updateRuntime({ chronicleBlocked: false, chronicleRetryAt: 0 });
        scheduleMemoryMaintenance?.();
    };
    setSetting('#continuity_hierarchy_mode', 'hierarchyMode', value => value === 'off' ? 'off' : 'chronicle', scheduleChronicleMaintenance);
    setSetting('#continuity_chronicle_parent_mode', 'chronicleParentMode', value => value === 'narrative' ? 'narrative' : 'compact', scheduleChronicleMaintenance);
    setSetting('#continuity_chronicle_capacity', 'chronicleLayerCapacity', normalizeChronicleLayerCapacity, scheduleChronicleMaintenance);
    setSetting('#continuity_chronicle_token_target', 'chronicleTokenTarget', value => chronicleTokenTarget({ chronicleTokenTarget: value }), scheduleChronicleMaintenance);
    setSetting('#continuity_chronicle_context_share', 'chronicleContextShare', value => chronicleContextShare({ chronicleContextShare: value }), scheduleChronicleMaintenance);
    setSetting('#continuity_chronicle_source_tokens', 'chronicleSourceTokens', value => Math.min(200000, Math.max(0, Math.round(Number(value) || 0))), scheduleChronicleMaintenance);
    setSetting('#continuity_chronicle_output_tokens', 'chronicleOutputTokens', value => Math.min(65536, Math.max(0, Math.round(Number(value) || 0))));
    setSetting('#continuity_chronicle_fan_in', 'chroniclePromotionSize', value => {
        // An automatic capacity is smaller than 10 on a small context, so the
        // ceiling has to be the size in effect, never the stored 0.
        const capacity = chronicleLayerCapacity({ ...getSettings(), contextSize: getContext().maxContext });
        return Math.min(capacity, Math.max(3, Number(value) || 10));
    }, scheduleChronicleMaintenance);
    setSetting('#continuity_thinking', 'thinkingMode');
    setSetting('#continuity_retrieval_thinking', 'retrievalThinkingMode');
    setSetting('#continuity_retrieval_prompt', 'retrievalSystemPrompt', String);
    setSetting('#continuity_retrieval_template', 'retrievalQueryTemplate', String);
    for (const kind of DIRECT_KINDS) {
        bindModelProfileSelector(kind, settings => {
            if (kind === 'summary' || (kind === 'extraction' && !settings.arcProfileId)) scheduleChronicleMaintenance();
        });
        $(directControl(kind, 'provider')).on('change', function () {
            const settings = getSettings();
            settings[`${kind}DirectProvider`] = $(this).val() === 'openrouter' ? 'openrouter' : 'custom';
            $(directControl(kind, 'model_select')).empty().hide();
            $(directControl(kind, 'models_status')).text('Model list not fetched yet.');
            saveSettings();
            renderRuntime();
        });
        bindCredentialInput(directControl(kind, 'key'));
        $(`${directControl(kind, 'url')}, ${directControl(kind, 'model')}`).on('input change', function (event) {
            const settings = getSettings();
            const model = this.id.endsWith('_model');
            const openRouter = settings[`${kind}DirectProvider`] === 'openrouter';
            const key = openRouter
                ? `${kind}OpenRouter${model ? 'Model' : 'Url'}`
                : `${kind}Direct${model ? 'Model' : 'Url'}`;
            settings[key] = String($(this).val() || '').trim();
            saveSettings();
            if (event.type === 'change') {
                renderRuntime();
                if (model && (kind === 'summary' || (kind === 'extraction' && !settings.arcProfileId))) scheduleChronicleMaintenance();
            }
        });
        $(directControl(kind, 'save_key')).on('click', () => saveDirectApiKey(kind)
            .then(saved => toast(saved ? 'success' : 'info', saved
                ? `${directLabel(kind)} API password saved securely.`
                : 'No new password entered; existing saved key kept unchanged.'))
            .catch(error => toast('error', error.message)));
        $(directControl(kind, 'fetch_models')).on('click', () => fetchDirectModels(kind)
            .then(models => toast('success', `Fetched ${models.length} ${directLabel(kind)} model(s).`))
            .catch(error => {
                $(directControl(kind, 'models_status')).text(error.message);
                toast('error', error.message);
            }));
        bindModelSelector(document.querySelector(directControl(kind, 'model')),
            document.querySelector(directControl(kind, 'model_select')));
    }
    setSetting('#continuity_extraction_prompt', 'extractionSystemPrompt', String);
    setSetting('#continuity_jb_prompt', 'jbPrompt', String);
    setSetting('#continuity_extraction_template', 'extractionTaskTemplate', String);
    setSetting('#continuity_injection_prompt', 'injectionInstruction', String);
    setSetting('#continuity_chronicle_prompt', 'chronicleSystemPrompt', String);
    setSetting('#continuity_chronicle_template', 'chronicleTaskTemplate', String);

    $('#continuity_reset_prompts').on('click', () => {
        if (!window.confirm('Reset all Continuity prompt instructions to their built-in defaults?')) return;
        resetPromptSettings();
        renderRuntime();
        toast('success', 'Continuity prompts reset to defaults.');
    });

    $('#continuity_refresh').on('click', () => refreshWorlds()
        .then(() => scheduleMemoryMaintenance?.())
        .catch(error => toast('error', error.message)));
    onRuntimeChange(renderRecheckControls);
    renderRecheckControls();
    $('#continuity_recheck').on('click', () => {
        const panel = $('#continuity_recheck_panel');
        const open = panel.prop('hidden');
        panel.prop('hidden', !open);
        $('#continuity_recheck').attr('aria-expanded', String(open));
        renderRecheckControls();
    });
    const recheckError = error => { $('#continuity_recheck_status').text(error.message); toast('error', error.message); };
    $('#continuity_recheck_start').on('click', () => reviewRecheck().catch(recheckError));
    $('#continuity_recheck_apply').on('click', () => applyRecheck().catch(recheckError));
    $('#continuity_recheck_discard').on('click', () => {
        pendingRecheck = null;
        $('#continuity_recheck_preview').text('').prop('hidden', true);
        $('#continuity_recheck_status').text('Review discarded; no repairs were applied. Completed checks can still resume in this tab.');
        renderRecheckControls();
    });
    $('#continuity_recheck_undo').on('click', async () => {
        const snapshot = recheckUndo;
        recheckPanelScope = { worldId: getBoundWorldId(), chatKey: getChatKey() };
        recheckBusy = true;
        renderRecheckControls();
        try {
            const result = await undoContinuityAlignment(snapshot);
            recheckUndo = null;
            pendingRecheck = null;
            if (result.world.id !== getBoundWorldId() || snapshot.chatKey !== getChatKey()) return;
            clearRetrievalExpansionCache();
            scheduleEmbeddingIndexSync(result.world, 0);
            renderMemoryViewer(true);
            $('#continuity_recheck_preview').text('').prop('hidden', true);
            $('#continuity_recheck_status').text('Recheck undone; previous saved memory and Chronicle hierarchy restored.');
        } catch (error) { recheckError(error); }
        finally { recheckBusy = false; renderRecheckControls(); }
    });
    $('#continuity_detach').on('click', () => detachToEmptyMemory()
        .then(result => !result.cancelled && toast('success', 'Attached memory retained unchanged and detached from this chat.'))
        .catch(error => toast('error', error.message)));
    $('#continuity_restore_attachment').on('click', () => {
        const chatKey = getChatKey();
        void restorePreviousAttachment()
            .then(result => !result.cancelled && toast('success', 'Previous memory restored. Chat messages were not changed.'))
            .catch(error => {
                if (getChatKey() !== chatKey) return;
                attachmentRestoreNotice = { chatKey, text: error.message };
                renderRuntime();
                toast('error', error.message);
            });
    });
    $('#continuity_stop').on('click', () => {
        const hold = holdEmbeddingIndexingForMemoryBuild();
        stopRuntime();
        void hold.settled.then(hold.release);
        toast('info', 'Memory processing stopped and its queue was cleared. Saved Chronicle progress was kept.');
    });
        $('#continuity_build').on('click', () => buildMemoryWithRestart()
            .then(result => {
                if (result.cancelled) return;
                if (result.hierarchyDeferred) return toast('warning', result.hierarchyDeferred);
                const changed = Boolean(result.continued || result.chroniclePromotions);
                toast(changed ? 'success' : 'info', changed ? 'Memory build completed; Digest also updated the Recursive Chronicle.' : 'Memory and Chronicle are already up to date.');
            })
        .catch(error => toast('error', error.message)));
    $('#continuity_undo_latest_digest').on('click', () => undoLatestDigestMemory()
        .then(result => {
            if (result.cancelled) return;
            scheduleMemoryMaintenance?.();
            toast('success', `Undid Digest messages ${result.from}–${result.to}${result.removedChronicle ? `; removed ${result.removedChronicle} dependent Chronicle node(s)` : ''}. The range will rebuild automatically when it is outside the stability buffer.`);
        })
        .catch(error => toast('error', error.message)));
    $('#continuity_repair_rollback').on('click', () => repairRollback()
        .then(result => !result.cancelled && toast('success', `Rollback repaired: removed memory from ${result.removedMessages || 0} deleted message(s).`))
        .catch(error => toast('error', error.message)));
        $('#continuity_restart_build').on('click', () => restartBuild()
            .then(result => !result.cancelled && (result.hierarchyDeferred
                ? toast('warning', result.hierarchyDeferred)
                : toast('success', `Fresh build complete: ${result.messages || 0} structured-memory messages, ${result.chroniclePromotions || 0} Chronicle promotion(s).`)))
            .catch(error => toast('error', error.message)));
    $('#continuity_rebuild_hierarchy').on('click', () => rebuildHierarchy()
        .then(result => !result.cancelled && (result.hierarchyDeferred
            ? toast('warning', result.hierarchyDeferred)
            : toast('success', `Chronicle rebuilt: ${result.chroniclePromotions || 0} parent promotion(s).`)))
        .catch(error => toast('error', error.message)));
    $('#continuity_correction_review').on('click', () => reviewCorrection()
        .catch(error => { $('#continuity_correction_status').text(error.message); toast('error', error.message); }));
    $('#continuity_correction_apply').on('click', () => applyReviewedCorrection()
        .then(result => toast(result.hierarchyError ? 'warning' : 'success', result.hierarchyError
            ? `Correction saved; hierarchy rebuild needs attention: ${result.hierarchyError}`
            : `Corrected ${result.changed} stored memory record(s) and rebuilt affected hierarchy.`))
        .catch(error => { $('#continuity_correction_status').text(error.message); toast('error', error.message); }));
    $('#continuity_correction_cancel').on('click', cancelCorrection);
    $('#continuity_test_storage').on('click', async () => {
        try { updateRuntime({ health: await api.health(), lastError: '' }); toast('success', 'Storage is healthy.'); }
        catch (error) { updateRuntime({ health: null, lastError: error.message }); toast('error', error.message); }
    });
    $('#continuity_test_extractor').on('click', () => testExtractor().then(() => toast('success', 'The active API produced valid structured memory.')).catch(error => toast('error', error.message)));
    $('#continuity_embedding_build').on('click', () => {
        if (!runtime.world) return toast('error', memoryUnavailableMessage());
        resumeEmbeddingIndexing(runtime.world)
            .then(result => result.status === 'ready'
                ? toast('success', `Embedding index ready with ${result.total || 0} records.`)
                : toast('info', result.phase || 'Embedding indexing did not finish.'))
            .catch(error => toast('error', error.message));
    });
    $('#continuity_embedding_rebuild').on('click', () => {
        if (!runtime.world) return toast('error', memoryUnavailableMessage());
        rebuildEmbeddingIndex(runtime.world)
            .then(result => result.status === 'ready'
                ? toast('success', `Embedding index rebuilt with ${result.total || 0} records.`)
                : toast('info', result.phase || 'Embedding indexing did not finish.'))
            .catch(error => toast('error', error.message));
    });
    $('#continuity_embedding_pause').on('click', () => {
        if (!runtime.world) return toast('error', memoryUnavailableMessage());
        if (['paused', 'stopped', 'error'].includes(runtime.embeddingIndex?.status)) {
            resumeEmbeddingIndexing(runtime.world).catch(error => toast('error', error.message));
        } else {
            pauseEmbeddingIndexing();
        }
        renderRuntime();
    });
    $('#continuity_embedding_stop').on('click', () => {
        stopEmbeddingIndexing();
        renderRuntime();
        toast('info', 'Vector indexing stopped; completed vectors were preserved.');
    });
    $('#continuity_embedding_delete').on('click', () => {
        if (!runtime.world) return toast('error', memoryUnavailableMessage());
        if (!window.confirm('Delete this memory’s derived embedding index? Structured Continuity memory will not be changed.')) return;
        purgeEmbeddingIndex(runtime.world.id)
            .then(() => toast('success', 'Derived embedding index deleted.'))
            .catch(error => toast('error', error.message));
    });
    $('#continuity_export').on('click', () => exportWorld().catch(error => toast('error', error.message)));
    $('#continuity_import').on('change', function () {
        const file = this.files?.[0];
        if (file) importWorld(file)
            .then(world => { if (world) scheduleMemoryMaintenance?.(); })
            .catch(error => toast('error', error.message));
        this.value = '';
    });
    $('#continuity_export_continuation').on('click', function () {
        this.disabled = true;
        exportContinuationArc($('#continuity_continuation_recap').prop('checked'), $('#continuity_continuation_verbatim_count').val())
            .then(() => toast('success', 'Continuation-arc file downloaded. Open the destination chat and select Start continuation arc.'))
            .catch(error => toast('error', error.message))
            .finally(() => { this.disabled = false; });
    });
    $('#continuity_import_continuation').on('change', function () {
        const file = this.files?.[0];
        if (file) {
            this.disabled = true;
            startContinuationArc(file)
                .then(world => { if (world) scheduleMemoryMaintenance?.(); })
                .catch(error => toast('error', error.message))
                .finally(() => { this.disabled = false; });
        }
        this.value = '';
    });
    $('#continuity_clean_chat').on('change', function () { const file = this.files?.[0]; if (file) cleanChatExport(file).then(count => toast('success', `Downloaded a clean chat copy with ${count} embedded Continuity block(s) removed.`)).catch(error => toast('error', error.message)); this.value = ''; });
    $('#continuity_viewer_category').on('change', function () { viewerCategory = String($(this).val() || 'digest'); viewerPage = 0; renderMemoryViewer(true); });
    $('#continuity_viewer_search').on('input', function () { viewerSearch = String($(this).val() || ''); viewerPage = 0; renderMemoryViewer(true); });
    $('#continuity_viewer_previous').on('click', () => { viewerPage = Math.max(0, viewerPage - 1); renderMemoryViewer(true); });
    $('#continuity_viewer_next').on('click', () => { viewerPage++; renderMemoryViewer(true); });
    $('#continuity_delete').on('click', () => deleteScope().catch(error => toast('error', error.message)));

    // Runtime updates often arrive in bursts while extraction or indexing is
    // progressing. One paint-aligned refresh preserves every final state while
    // preventing a burst from blocking SillyTavern's main browser thread.
    onRuntimeChange(state => {
        captureHealthProblems(state);
        scheduleRuntimeRender();
    });
    refreshModelProfiles();
    renderRuntime();
    void refreshWorlds({ background: true }).then(() => {
        lastLiveUiRecoveryAt = Date.now();
    }).catch(() => {
        renderRuntime(false);
    });
    return {};
}

export async function previewInjection() {
    const context = getContext();
    const settings = getSettings();
    const recent = (context.chat || []).filter(message => !message?.is_system)
        .slice(-Math.min(50, Math.max(2, Number(settings.retrievalQueryMessages) || 6)));
    const budget = resolveInjectionBudget(settings.injectionBudgetTokens, context.maxContext);
    const coverage = getProcessingCoverage(runtime.world);
    const world = runtime.world;
    const chatKey = getChatKey();
    const sourceMessages = collectMemoryEligibleMessages(context.chat || []);
    const invalidSourceRanges = findInvalidExtractionRanges(world, sourceMessages, chatKey);
    const { ranks, terms } = await resolveRetrievalAssist({ mode: settings.retrievalMode, phase: 'preview',
        world, messages: recent, query: queryEmbeddingMemory, expand: expandRetrievalTerms });
    return buildMemoryPrompt(world, recent, budget.tokens, chatKey, terms, settings.injectionInstruction, ranks, {
        includeSceneCheckpoint: coverage.pending === 0, includeStorySoFar: settings.storySoFarEnabled,
        invalidSourceRanges,
    });
}
