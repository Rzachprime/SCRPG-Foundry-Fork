// Turn plain dice notation into font glyphs in rendered copy, never saved content.
const DICE_TEXT = /\[\[[^\]]*\]\]|@[\w.]+\[[^\]]*\](?:\{[^}]*\})?|(?<![\p{L}\p{N}_])(?<quantity>\d*)(?<die>d(?:12|10|8|6|4))(?![\p{L}\p{N}_])/giu;
const SKIP = ".scrpg-polymath-die, a, script, style, code, pre, kbd, textarea, select, button, [contenteditable=true]";

export function decorateInlineDice(root) {
    const doc = root.ownerDocument;
    const walker = doc.createTreeWalker(root, 4);
    const nodes = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.parentElement?.closest(SKIP)) nodes.push(node);
    }
    for (const node of nodes) {
        const value = node.data;
        const matches = [...value.matchAll(DICE_TEXT)].filter(match => match.groups.die);
        if (!matches.length) continue;
        const content = doc.createDocumentFragment();
        let offset = 0;
        for (const match of matches) {
            const {die, quantity} = match.groups;
            content.append(value.slice(offset, match.index), quantity);
            const icon = doc.createElement("span");
            icon.className = "scrpg-polymath-die scrpg-inline-die";
            icon.dataset.die = die.toLowerCase();
            icon.textContent = die;
            content.append(icon);
            offset = match.index + match[0].length;
        }
        content.append(value.slice(offset));
        node.replaceWith(content);
    }
}
