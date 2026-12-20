import {
    CHALLENGE_TYPES, ROW_KINDS, MAX_CHALLENGE_MARKS, MAX_CHALLENGE_ROWS,
    challengeRows, challengeResolutionState, challengeRowUpdate, effectiveChallengeType, editChallengeRow,
    isChallengeResolved, moveOrRemoveChallengeRow, toggleChallengeMark, validChallengeTarget
} from "../challenge-resolution.js";

const SHEET = "systems/scrpg/templates/sheets/challenge-planner.hbs";
const ROW_EDITOR = "systems/scrpg/templates/apps/challenge-row-editor.hbs";
const bound = new WeakSet();
const warn = err => ui.notifications.warn(err?.message ?? String(err));

async function openChallengeSheet(sheet) {
    await sheet.render(sheet.isV2 ? {force: true} : true);
    // V1 render queues work and returns immediately. Do not close the source
    // until the next sheet becomes visible, and leave it open on a failed render.
    if (sheet.isV2 || typeof sheet.rendered !== "boolean") return;
    for (let i = 0; !sheet.rendered && i < 30; i++) {
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (!sheet.rendered) throw Error("The next Challenge did not open; the current sheet was left open.");
}

function actorReader(id) {
    return fromUuid(id).catch(() => null);
}

async function challengeTarget(actor, user) {
    const id = actor.system.nextChallengeUuid;
    const target = id ? await actorReader(id) : null;
    return validChallengeTarget(actor, target, user) ? target : null;
}

function markRows(data) {
    return data.map((row,index) => ({...row, title: row.label || ROW_KINDS[row.kind], divider: row.kind === "or",
        timer: row.kind === "timer", complete: row.kind !== "or" && !row.useSceneTracker && row.checked >= row.count, canMoveUp: index > 0, canMoveDown: index < data.length - 1,
        canRemove: data.length > 1,
        marks: Array.from({length: row.useSceneTracker ? 0 : row.count}, (_, idx) => ({number: idx + 1, marked: idx < row.checked}))}));
}

export function bindChallengeRowEditor(root) {
    const kind = root.querySelector('select[name="kind"]');
    const tracker = root.querySelector('input[name="useSceneTracker"]');
    if (!kind || !tracker) return;
    const count = root.querySelector('input[name="count"]');
    const note = root.querySelector('textarea[name="trackerNote"]');
    const update = () => {
        const timer = kind.value === "timer";
        const linked = timer && tracker.checked;
        const showCount = kind.value !== "or" && !linked;
        tracker.closest("label").hidden = !timer;
        tracker.disabled = !timer;
        count.closest("label").hidden = !showCount;
        count.disabled = !showCount;
        note.closest("label").hidden = !linked;
        note.disabled = !linked;
    };
    kind.addEventListener("change",update);
    tracker.addEventListener("change",update);
    update();
}

function options(dictionary, value) {
    return Object.entries(dictionary).map(([id,label]) => ({id,label,selected: id === value}));
}

export const withChallengeSheet = Base => class extends Base {
    _challengeTab = "challenge";
    _challengeWriting = false;
    _challengeLinkSetup = undefined;

    get template() {
        return this.actor.type === "challenge" ? SHEET : super.template;
    }

    async getData(opts) {
        const data = await super.getData(opts);
        if (this.actor.type !== "challenge") return data;
        const sys = this.actor.system;
        const challengeType = effectiveChallengeType(sys);
        const next = await challengeTarget(this.actor, game.user);
        const rows = challengeRows(sys);
        return {...data, challengeType, choices: options(CHALLENGE_TYPES, challengeType),
            rows: markRows(rows), oneSuccessPerRound: sys.oneSuccessPerRound === true, maxRows: rows.length >= MAX_CHALLENGE_ROWS,
            doomsday: challengeType === "doomsday", resolutionState: challengeResolutionState(sys),
            challengeComplete: isChallengeResolved(sys),
            onGuidelines: this._challengeTab === "guidelines",
            nextName: next?.name, hasNext: Boolean(sys.nextChallengeUuid),
            linkSetup: this._challengeLinkSetup ?? (Boolean(sys.nextChallengeUuid) || challengeType === "linked"),
            editable: this.isEditable && this.actor.isOwner};
    }

    activateListeners(html) {
        super.activateListeners(html);
        if (this.actor.type !== "challenge") return;
        const root = html?.[0] ?? html;
        if (!root?.addEventListener || bound.has(root)) return;
        bound.add(root);
        root.addEventListener("click", event => {
            const control = event.target.closest("[data-challenge-action]");
            if (!control) return;
            event.preventDefault();
            void this._runChallengeAction(control).catch(warn);
        });
        if (!this.isEditable || !this.actor.isOwner) return;
        root.addEventListener("change", event => {
            const input = event.target.closest("[data-challenge-link-toggle]");
            if (!input) return;
            this._challengeLinkSetup = input.checked;
            void this.render(false);
        });
        root.addEventListener("dragover", event => {
            if (!event.target.closest("[data-challenge-drop]")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "link";
        });
        root.addEventListener("drop", event => {
            if (!event.target.closest("[data-challenge-drop]")) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
            void this._linkDroppedChallenge(data).catch(warn);
        }, true);
    }

    async _challengeWrite(fn) {
        if (!this.isEditable || !this.actor.isOwner || this._challengeWriting) return;
        this._challengeWriting = true;
        try { return await fn(); }
        finally { this._challengeWriting = false; }
    }

    async _linkDroppedChallenge(data) {
        return this._challengeWrite(async () => {
            const target = data.type === "Actor" && typeof data.uuid === "string" ? await actorReader(data.uuid) : null;
            if (!validChallengeTarget(this.actor, target, game.user)) {
                throw Error("Drop another accessible Challenge Actor here.");
            }
            if (this.actor.system.nextChallengeUuid === target.uuid) return;
            return this.actor.update({"system.nextChallengeUuid": target.uuid});
        });
    }

    async _changeChallengeRows(change) {
        return this._challengeWrite(async () => {
            const rows = change(challengeRows(this.actor.system));
            if (rows) return this.actor.update(challengeRowUpdate(rows));
        });
    }

    async _editChallengeRow(id) {
        const rows = challengeRows(this.actor.system);
        const row = id ? rows.find(row => row.id === id) : {kind: "success", label: "", count: 1};
        if (!row || (!id && rows.length >= MAX_CHALLENGE_ROWS)) return;
        const content = await foundry.applications.handlebars.renderTemplate(ROW_EDITOR, {
            ...row, kinds: options(ROW_KINDS, row.kind), maxMarks: MAX_CHALLENGE_MARKS,
            timer:row.kind === "timer", showCount:row.kind !== "or" && !row.useSceneTracker
        });
        const answer = await foundry.applications.api.DialogV2.input({
            window: {title: id ? "Edit Resolution Row" : "Add Resolution Row"}, content, rejectClose: false,
            ok: {label: id ? "Save Row" : "Add Row"},
            render: (_event,dialog) => bindChallengeRowEditor(dialog.element)
        });
        if (!answer || !Object.hasOwn(ROW_KINDS, answer.kind)) return;
        const useSceneTracker = answer.kind === "timer" &&
            (answer.useSceneTracker === true || answer.useSceneTracker === "on");
        if (!useSceneTracker && answer.kind !== "or" && (!Number.isInteger(Number(answer.count)) ||
            Number(answer.count) < 1 || Number(answer.count) > MAX_CHALLENGE_MARKS)) {
            throw Error(`Checkbox count must be from 1 to ${MAX_CHALLENGE_MARKS}.`);
        }
        await this._changeChallengeRows(latest => {
            if (id && !latest.some(row => row.id === id)) return null;
            return editChallengeRow(latest, id || foundry.utils.randomID(), {...answer,useSceneTracker});
        });
    }

    async _chooseChallengeArt() {
        const Picker = foundry.applications.apps.FilePicker.implementation;
        const picker = new Picker({type: "image", current: this.actor.system.visualization,
            callback: path => { void this._challengeWrite(() => this.actor.update({"system.visualization": path})).catch(warn); }});
        return picker.browse(this.actor.system.visualization || undefined);
    }

    async _openNextChallenge(handoff) {
        if (handoff && (!this.isEditable || !this.actor.isOwner || !isChallengeResolved(this.actor.system))) return;
        const target = await challengeTarget(this.actor, game.user);
        if (!target?.sheet) throw Error("The linked Challenge was deleted or is unavailable.");
        const sheet = target.sheet;
        await openChallengeSheet(sheet);
        if (handoff) await this.close();
    }

    async _runChallengeAction(control) {
        const {challengeAction: action, challengeId: id, challengeMark: mark} = control.dataset;
        if (action === "challenge" || action === "guidelines") {
            this._challengeTab = action;
            return this.render(false);
        }
        if (action === "open-next" || action === "handoff") return this._openNextChallenge(action === "handoff");
        if (!this.isEditable || !this.actor.isOwner) return;
        if (action === "edit" || action === "add") return this._editChallengeRow(id);
        if (action === "mark") return this._changeChallengeRows(rows => toggleChallengeMark(rows,id,Number(mark)));
        if (["up","down","remove"].includes(action)) return this._changeChallengeRows(rows => moveOrRemoveChallengeRow(rows,id,action));
        if (action === "clear-next") return this._challengeWrite(() => this.actor.update({"system.nextChallengeUuid": ""}));
        if (action === "choose-art") return this._chooseChallengeArt();
        if (action === "clear-art") return this._challengeWrite(() => this.actor.update({"system.visualization": ""}));
    }
};
