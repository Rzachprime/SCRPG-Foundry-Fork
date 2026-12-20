import { describeAbilityBindings, traitBindingTag } from "../ability-bindings.js";
import { decorateInlineDice } from "./inline-dice.js";

const TEXT = /\[\[[\s\S]*?\]\]|@[\w.]+\[[^\]]*\](?:\{[^}]*\})?|\[(?<label>[^\[\]\r\n]{1,100})\]/g;
const EXCLUDED = "a, script, style, code, pre, kbd, textarea, select, button, [contenteditable=true], .scrpg-bound-trait, .scrpg-polymath-die";
const INLINE = "span, strong, b, em, i, u, s, del, ins, mark, small, sub, sup, abbr";

function textRuns(root) {
    const runs = [];
    let run = [];
    const flush = () => {
        if (run.length) runs.push(run);
        run = [];
    };
    function visit(node) {
        if (node.nodeType === 3) {
            if (node.data) run.push(node);
        } else if (node.nodeType === 1) {
            const inline = node.matches(INLINE);
            const excluded = node.matches(EXCLUDED);
            if (!inline || excluded) flush();
            if (!excluded) for (const child of node.childNodes) visit(child);
            if (!inline) flush();
        }
    }
    for (const child of root.childNodes) visit(child);
    flush();
    return runs;
}

function substituteTraitNames(root, names) {
    const doc = root.ownerDocument;
    for (const nodes of textRuns(root)) {
        const offsets = [0];
        for (const node of nodes) offsets.push(offsets.at(-1) + node.length);
        const text = nodes.map(node=>node.data).join("");
        // Work right to left to keep each earlier match's original offsets usable.
        for (const match of [...text.matchAll(TEXT)].reverse()) {
            const label = match.groups.label;
            const name = label && names.get(traitBindingTag(label)?.key);
            if (!name) continue;
            const end = match.index + match[0].length;
            const first = offsets.findIndex(offset=>offset > match.index) - 1;
            const last = offsets.findIndex(offset=>offset >= end) - 1;
            const range = doc.createRange();
            range.setStart(nodes[first], match.index - offsets[first]);
            range.setEnd(nodes[last], end - offsets[last]);
            range.deleteContents();
            const display = doc.createElement("span");
            display.className = "scrpg-bound-trait";
            display.textContent = `[${name}]`;
            range.insertNode(display);
        }
    }
}

/** Shared presentation: substitute labels without rewriting rules text. */
export function decorateTraitText(root,names) {
    if (names.size) substituteTraitNames(root,names);
    decorateInlineDice(root);
}

/** Decorate only rendered text. Neither the ability nor its ID-based bindings are updated. */
export function decorateAbilityText(root, actor, ability) {
    const names = new Map();
    if (ability?.id && !actor?.pack && actor?.items?.get?.(ability.id) === ability) {
        for (const tag of describeAbilityBindings(actor, ability)) if (tag.trait) names.set(tag.key,tag.trait);
    }
    decorateTraitText(root,names);
}

export function formatPostedAbility(ability, enrichedHTML) {
    const view = document.createElement("template");
    view.innerHTML = enrichedHTML;
    decorateAbilityText(view.content, ability.actor, ability);
    return view.innerHTML;
}
