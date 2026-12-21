const PICKER = ".npc-current-die-picker";
const boundDocuments = new WeakSet();

function closePicker(picker, restoreFocus = false) {
    if (!picker?.open) return;
    picker.open = false;
    if (restoreFocus) picker.querySelector("summary")?.focus({preventScroll:true});
}

export function dismissCurrentDieChoice(button) {
    closePicker(button?.closest?.(PICKER), true);
}

export function bindCurrentDieDismissal(root) {
    const document = root?.ownerDocument;
    if (!document || boundDocuments.has(document) || !root.querySelector(PICKER)) return;
    boundDocuments.add(document);

    // The listener belongs to the document, not any one sheet render.
    // Find only currently open pickers so replaced sheets leave nothing behind.
    const dismissOutside = event => {
        for (const picker of document.querySelectorAll(PICKER + "[open]")) {
            if (!picker.contains(event.target)) closePicker(picker);
        }
    };
    for (const type of ["pointerdown", "click", "contextmenu", "focusin"]) {
        document.addEventListener(type, dismissOutside, true);
    }
    document.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;
        for (const picker of document.querySelectorAll(PICKER + "[open]")) {
            const inside = picker.contains(event.target);
            closePicker(picker, inside);
            if (inside) {
                event.preventDefault();
                event.stopPropagation();
            }
        }
    }, true);
}
