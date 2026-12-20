export const CHALLENGE_TYPES = Object.freeze({
    easy: "Easy", complex: "Complex", advanced: "Advanced",
    linked: "Linked Challenge", doomsday: "Doomsday Device"
});
export const ROW_KINDS = Object.freeze({success: "Successes", timer: "Timer", or: "OR Divider"});
export const MAX_CHALLENGE_ROWS = 24;
export const MAX_CHALLENGE_MARKS = 24;
const LEGACY_ROW_ID = "legacy-success";

function whole(value, lower, upper, fallback) {
    const number = Number(value);
    return Number.isSafeInteger(number) ? Math.max(lower, Math.min(upper, number)) : fallback;
}

export function effectiveChallengeType(system) {
    return Object.hasOwn(CHALLENGE_TYPES, system.challengeType) ? system.challengeType :
        ({moderate: "complex", difficult: "advanced"})[system.difficulty] ?? "easy";
}

export function cleanChallengeRow(row) {
    const kind = Object.hasOwn(ROW_KINDS, row.kind) ? row.kind : "success";
    const count = kind === "or" ? 0 : whole(row.count, 1, MAX_CHALLENGE_MARKS, 1);
    const clean = {id: row.id, kind, label: String(row.label ?? "").trim().slice(0, 120), count,
        checked: kind === "or" ? 0 : whole(row.checked, 0, count, 0)};
    if (kind === "timer" && row.useSceneTracker === true) clean.useSceneTracker = true;
    if (kind === "timer" && row.trackerNote) clean.trackerNote = String(row.trackerNote).trim().slice(0,240);
    return clean;
}

export function challengeRows(system) {
    if (system.resolutionRows?.length) return system.resolutionRows.map(cleanChallengeRow);
    return [cleanChallengeRow({id: LEGACY_ROW_ID, kind: "success", label: "", count: system.requiredSuccesses,
        checked: system.successes})];
}

export function isChallengeResolved(system) {
    if (!system.resolutionRows?.length) {
        return Number(system.successes ?? 0) >= Math.max(1, Number(system.requiredSuccesses ?? 1));
    }
    const routes = [[]];
    for (const row of challengeRows(system)) {
        if (row.kind === "or") routes.push([]);
        else if (row.kind === "success") routes.at(-1).push(row);
    }
    return routes.some(route => route.length && route.every(row => row.checked >= row.count));
}

export function challengeResolutionState(system) {
    if (isChallengeResolved(system)) return "Complete";
    return challengeRows(system).some(row => row.kind === "timer" && !row.useSceneTracker && row.checked >= row.count)
        ? "Timer Complete" : "In Progress";
}

export function toggleChallengeMark(rows, id, mark) {
    const row = rows.find(row => row.id === id);
    if (!row || row.kind === "or" || row.useSceneTracker || !Number.isInteger(mark) || mark < 1 || mark > row.count) return null;
    return rows.map(candidate => candidate !== row ? candidate : {...row, checked: row.checked >= mark ? mark - 1 : mark});
}

export function editChallengeRow(rows, id, patch) {
    const old = rows.find(row => row.id === id);
    if (!old && (!id || rows.length >= MAX_CHALLENGE_ROWS)) return null;
    const checked = patch.kind === old?.kind ? old.checked : 0;
    const row = cleanChallengeRow({...patch, id, checked,
        count:patch.count ?? old?.count, trackerNote:patch.trackerNote ?? old?.trackerNote});
    return old ? rows.map(candidate => candidate === old ? row : candidate) : [...rows, row];
}

export function moveOrRemoveChallengeRow(rows, id, action) {
    const idx = rows.findIndex(row => row.id === id);
    if (idx < 0) return null;
    const next = rows.slice();
    if (action === "remove") {
        if (next.length <= 1) return null;
        next.splice(idx, 1);
    } else {
        const target = idx + (action === "up" ? -1 : action === "down" ? 1 : 0);
        if (target === idx || target < 0 || target >= rows.length) return null;
        [next[idx],next[target]] = [next[target],next[idx]];
    }
    return next;
}

export function challengeRowUpdate(rows) {
    const first = rows.find(row => row.kind === "success");
    return {"system.resolutionRows": rows, "system.requiredSuccesses": first?.count ?? 1,
        "system.successes": first?.checked ?? 0};
}

export function validChallengeTarget(actor, target, user) {
    return Boolean(target?.uuid && target.uuid !== actor.uuid && target.documentName === "Actor" &&
        target.type === "challenge" && !target.isToken && target.testUserPermission(user, "LIMITED"));
}
