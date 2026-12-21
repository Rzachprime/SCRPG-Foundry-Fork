const TRAIT_TAGS = new Set(["Power", "Quality", "Power/Quality"]);

export function wireAbilityEditor(editor, toolbar, canEdit, Plugin = globalThis.foundry?.prosemirror?.state?.Plugin) {
    if (!editor || !toolbar || typeof Plugin !== "function") return;
    const buttons = [...toolbar.querySelectorAll("[data-ability-tag]")];
    let view;
    const ready = () => view?.dom.isConnected && view.editable && canEdit();
    function updateToolbar() {
        for (const button of buttons) button.disabled = !ready();
    }

    // Foundry's native editor publishes the ProseMirror plugin configuration.
    // Keep our view scoped to this input, not a global editor or editable DOM.
    editor.addEventListener("plugins", event => {
        if (event.target !== editor) return;
        event.plugins.scrpgAbilityTags = new Plugin({
            view(activeView) {
                view = activeView;
                updateToolbar();
                return { update: updateToolbar, destroy() {
                    if (view === activeView) view = undefined;
                    updateToolbar();
                } };
            }
        });
    });
    editor.addEventListener("open", event => {
        if (event.target !== editor) return;
        updateToolbar();
        const focused = editor.ownerDocument?.activeElement;
        if (ready() && (!focused || focused === editor.ownerDocument.body || editor.contains(focused))) view.focus();
    });
    editor.addEventListener("close", () => { view = undefined; updateToolbar(); });
    for (const button of buttons) {
        button.addEventListener("pointerdown", event => event.preventDefault());
        button.addEventListener("click", () => {
            const tag = button.dataset.abilityTag;
            if (!ready() || !TRAIT_TAGS.has(tag) || editor.querySelector(":scope > .source-editor")) return;
            view.dispatch(view.state.tr.insertText("[" + tag + "]").scrollIntoView());
            view.focus();
        });
    }
    updateToolbar();
}