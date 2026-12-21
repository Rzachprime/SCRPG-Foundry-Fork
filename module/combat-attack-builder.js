export const effectRowLabels=Object.freeze({damage:"Attack",boost:"Boost",hinder:"Hinder",defend:"Defend",overcome:"Overcome",recover:"Recover (Heal)"});
const resultAmount=(kind,total)=>total<=0 ? 0 : kind==="boost" || kind==="hinder" ? total>=12 ? 4 : total>=8 ? 3 : total>=4 ? 2 : 1 : total;
const rankedKeys = ["max", "mid", "min"];
export const effectRankKeys = ranked => ranked?.length===1 ? ["result"] : rankedKeys;
export const validEffectDice = ranked => Array.isArray(ranked) && [1,3].includes(ranked.length) &&
    ranked.every(die=>Number.isInteger(die) && die>=1 && die<=12);
const maxAttacks = 12;
const chipMime = "application/x-scrpg-attack-modifier";
const validNumber = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

export function attackModifiers(items) {
    const mods = new Map();
    for (const item of Array.isArray(items) ? items : []) {
        if (mods.size >= 100) break;
        const id = item.id;
        const value = Number(item.system?.value ?? item.value);
        if (!/^[\w-]{1,80}$/.test(id ?? "") || !validNumber(value,-99,99) || !value || mods.has(id)) continue;
        const name = String(item.name ?? "").slice(0, 100) || (value > 0 ? "Bonus" : "Penalty");
        const exclusive = item.system?.exclusive === true || item.exclusive === true;
        const persistent = item.system?.persistent === true || item.persistent === true;
        mods.set(id,{id,value,name,display:(value > 0 ? "+" : "")+value,...(exclusive ? {exclusive} : {}),...(persistent ? {persistent} : {})});
    }
    return [...mods.values()];
}

const sceneAction = kind => kind==="damage" ? "attack" : kind;
export function effectBuilderModifiers(draft) {
    const scene = Array.isArray(draft?.sceneMods) ? draft.sceneMods.filter(mod=>typeof mod?.id==="string" &&
        mod.id.startsWith("scene-") && ["all",...Object.keys(effectRowLabels).map(sceneAction)].includes(mod.action)) : [];
    const own = attackModifiers(draft?.modifiers).filter(mod=>!scene.some(row=>row.id===mod.id));
    return [...own,...attackModifiers(scene).map(mod=>({...mod,action:scene.find(row=>row.id===mod.id).action}))];
}

export function initialAttackModifierRows(modifiers, selectedIds = [], borneExtraAttacks = null) {
    const all = attackModifiers(modifiers);
    const ids = new Set(Array.isArray(selectedIds) ? selectedIds : []);
    const chosen = all.filter(item => ids.has(item.id));
    const size = Number.isSafeInteger(borneExtraAttacks) && borneExtraAttacks >= 0 ? Math.min(maxAttacks,1+borneExtraAttacks) : 1;
    const rows = Array.from({length:size},()=>[]);
    let extra = 1;
    for (const item of chosen) {
        // Borne: place distinct bonuses on extra Mid attacks. Penalties remain movable.
        const index = item.value > 0 && extra < size ? extra++ : 0;
        rows[index].push(item.id);
    }
    return rows;
}

function parseRows(fields,draft,mixed) {
    if (typeof fields?.attackRows !== "string" || fields.attackRows.length > 15000) return null;
    let rows;
    try { rows = JSON.parse(fields?.attackRows ?? ""); } catch { return null; }
    if (!Array.isArray(rows) || !rows.length || rows.length > maxAttacks || !validEffectDice(draft?.ranked)) return null;
    const ranks=effectRankKeys(draft.ranked);
    const mods = new Map(effectBuilderModifiers(draft).map(mod => [mod.id, mod]));
    const alreadyAllocated = new Set(rows.flatMap(row=>Array.isArray(row?.modifiers) ? row.modifiers : []));
    const required = new Map();
    if (mixed) for (const mod of mods.values()) {
        if (!mod.action || alreadyAllocated.has(mod.id)) continue;
        const match=rows.find(row=>mod.action==="all" || mod.action===sceneAction(row?.kind ?? "damage"));
        if (match) required.set(match,[...(required.get(match)??[]),mod.id]);
    }
    const exclusiveSigns = new Set();
    const used = new Set();
    const results = [];
    for (const row of rows) {
        if (!row || !Array.isArray(row.ranks) || !row.ranks.length || !Array.isArray(row.modifiers)
            || row.ranks.some(rank => !ranks.includes(rank)) || new Set(row.ranks).size !== row.ranks.length
            || !validNumber(row.adjustment,-10000,10000)) return null;
        const kind = mixed && Object.hasOwn(row,"kind") ? row.kind : "damage";
        if (!Object.hasOwn(effectRowLabels,kind)) return null;
        let total = row.ranks.reduce((sum,rank) => sum + draft.ranked[ranks.indexOf(rank)],0) + row.adjustment;
        for (const id of [...row.modifiers,...(required.get(row)??[])]) {
            if (used.has(id) || !mods.has(id)) return null;
            const mod = mods.get(id);
            if (mod.action && mod.action!=="all" && mod.action!==sceneAction(kind)) return null;
            const sign = Math.sign(mod.value);
            if (mod.exclusive && exclusiveSigns.has(sign)) return null;
            if (mod.exclusive) exclusiveSigns.add(sign);
            used.add(id);
            total += mod.value;
        }
        if (total > 10000) return null;
        results.push({number:results.length+1,ranks:ranks.filter(rank => row.ranks.includes(rank)),amount:resultAmount(kind,total),...(mixed ? {kind,persistent:(kind==="boost" || kind==="hinder") && row.persistent===true,exclusive:(kind==="boost" || kind==="hinder") && row.exclusive===true} : {})});
    }
    return {rows:results,modifierIds:[...used].filter(id=>!mods.get(id).action)};
}

export const attacksFromFields=(fields,draft)=>parseRows(fields,draft,false)?.rows ?? null;
export const effectsFromFields=(fields,draft)=>parseRows(fields,draft,true)?.rows ?? null;

export function effectCommitFromFields(fields,draft) {
    const parsed=parseRows(fields,draft,true);
    if (!parsed) return {reason:"invalid"};
    const assigned=new Set(parsed.modifierIds);
    const missing=(draft.requiredModifierIds ?? []).filter(id=>!assigned.has(id));
    return missing.length ? {reason:"missing-hinders",missing} : parsed;
}

export function bindAttackBuilder(root) {
    const builder = root.querySelector("[data-effect-builder]");
    if (!builder) return;
    const list = builder.querySelector("[data-attack-list]");
    const payload = builder.querySelector("[data-attack-payload]");
    const template = builder.querySelector("[data-attack-row-template] > [data-attack-row]");
    const add = builder.querySelector("[data-attack-add]");
    const pool = builder.querySelector("[data-attack-pool]");
    if (!list || !payload || !template || !add || !pool) return;
    const choices = new Map([...pool.querySelectorAll("[data-attack-chip]")].map(chip => [chip.dataset.attackChip,chip]));
    let next = 0;
    const rows = () => [...list.children];
    const rowById = id => rows().find(row => row.dataset.attackRow === id);
    const accepts = (chip,row) => {
        const action=chip.dataset.sceneAction;
        return !row || !action || action==="all" || action===sceneAction(row.querySelector("[data-effect-row-kind]").value);
    };
    const move = (chip,row) => {
        if (!accepts(chip,row)) return sync();
        (row?.querySelector("[data-attack-tray]") ?? pool).append(chip);
        sync();
    };

    function sync() {
        const all = rows();
        for (const chip of choices.values()) {
            if (!chip.dataset.sceneAction || chip.closest("[data-attack-row]")) continue;
            const match=all.find(row=>accepts(chip,row));
            if (match) match.querySelector("[data-attack-tray]").append(chip);
        }
        add.disabled = all.length >= maxAttacks;
        payload.value = JSON.stringify(all.map((row,index) => {
            const kind=row.querySelector("[data-effect-row-kind]").value;
            row.querySelector("legend").textContent = "Effect #"+(index+1);
            const modifiers=row.querySelector("[data-effect-row-modifiers]");
            modifiers.hidden=kind!=="boost" && kind!=="hinder";
            row.querySelector("[data-attack-remove]").disabled = all.length===1;
            const dice = [...row.querySelectorAll("[data-attack-rank]:checked")];
            const chips = [...row.querySelectorAll("[data-attack-chip]")];
            const adjustment = row.querySelector("[data-attack-adjustment]").valueAsNumber;
            const total = dice.reduce((sum,die)=>sum+Number(die.dataset.amount),0)
                + chips.reduce((sum,chip)=>sum+Number(chip.dataset.amount),0) + adjustment;
            row.querySelector("output").value = dice.length && Number.isFinite(total) ? (total > 0 ? String(resultAmount(kind,total)) : "No effect") : "-";
            return {kind,persistent:row.querySelector("[data-effect-row-persistent]").checked,exclusive:row.querySelector("[data-effect-row-exclusive]").checked,ranks:dice.map(die=>die.dataset.attackRank),modifiers:chips.map(chip=>chip.dataset.attackChip),adjustment};
        }));
        for (const chip of choices.values()) {
            const select = chip.querySelector("select");
            const assignedTo = chip.closest("[data-attack-row]")?.dataset.attackRow;
            const options=all.map((row,index)=>({row,index})).filter(({row})=>accepts(chip,row));
            const needsAssignment=chip.dataset.sceneAction && options.length;
            select.replaceChildren(...(needsAssignment ? [] : [new Option("Unassigned","")]));
            for (const {row,index} of options) select.add(new Option("Effect #"+(index+1),row.dataset.attackRow));
            select.value = assignedTo ?? "";
        }
    }

    function addRow() {
        if (rows().length >= maxAttacks) return;
        const row = template.cloneNode(true);
        row.dataset.attackRow = String(++next);
        const action = row.querySelector("[data-effect-row-kind]");
        action.value = rows().length ? "damage" : builder.dataset.initialEffectKind || "damage";
        list.append(row);
        sync();
        return row;
    }

    let initial = [[]];
    try { initial = JSON.parse(builder.dataset.initialModifierRows ?? "[[]]"); }
    catch { /* An older roll has no initial assignments. */ }
    let initialKinds=[];
    try { initialKinds=JSON.parse(builder.dataset.initialEffectKinds ?? "[]"); } catch { /* Older roll. */ }
    for (const [index,ids] of initial.slice(0,maxAttacks).entries()) {
        const row = addRow();
        if (Object.hasOwn(effectRowLabels,initialKinds[index])) row.querySelector("[data-effect-row-kind]").value=initialKinds[index];
        for (const id of ids) {
            const chip = choices.get(id);
            if (chip) row.querySelector("[data-attack-tray]").append(chip);
        }
    }
    if (!rows().length) addRow();
    sync();
    builder.addEventListener("click",event=>{
        if (event.target.closest("[data-attack-add]")) addRow()?.querySelector("[data-attack-rank]:checked")?.focus();
        const remove = event.target.closest("[data-attack-remove]");
        if (!remove || rows().length < 2) return;
        const row = remove.closest("[data-attack-row]");
        for (const chip of row.querySelectorAll("[data-attack-chip]")) pool.append(chip);
        row.remove();
        sync();
        add.focus();
    });
    builder.addEventListener("input",event=>{
        if (event.target.matches("[data-attack-adjustment],[data-attack-rank]")) sync();
    });
    builder.addEventListener("change",event=>{
        if (event.target.matches("[data-effect-row-kind]")) {
            const row=event.target.closest("[data-attack-row]");
            for (const chip of row.querySelectorAll("[data-attack-chip]")) if (!accepts(chip,row)) pool.append(chip);
            return sync();
        }
        if (event.target.matches("[data-effect-row-persistent],[data-effect-row-exclusive]")) return sync();
        if (!event.target.matches("[data-attack-assign]")) return;
        move(event.target.closest("[data-attack-chip]"),rowById(event.target.value));
        if (event.isTrusted) event.target.focus();
    });
    builder.addEventListener("dragstart",event=>{
        const chip = event.target.closest("[data-attack-chip-handle]")?.closest("[data-attack-chip]");
        if (!chip || !event.dataTransfer) return;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(chipMime,chip.dataset.attackChip);
    });
    const tray = event => event.target.closest("[data-attack-tray],[data-attack-pool]");
    builder.addEventListener("dragover",event=>{
        if (tray(event) && [...(event.dataTransfer?.types ?? [])].includes(chipMime)) event.preventDefault();
    });
    builder.addEventListener("drop",event=>{
        const target = tray(event);
        const chip = choices.get(event.dataTransfer?.getData(chipMime));
        if (!target || !chip) return;
        event.preventDefault();
        move(chip,target.closest("[data-attack-row]"));
    });
}
