export function canActivateFoundryScene(scene) {
    return Boolean(scene?.documentName==="Scene" && /^Scene\.[A-Za-z0-9_-]+$/.test(scene.uuid ?? "") &&
        !scene.pack && !scene.parent && typeof scene.activate==="function");
}

export function refreshLinkedFoundryScenes(activeUuid = game.scenes?.active?.uuid) {
    for (const button of document.querySelectorAll("[data-foundry-scene-activate]")) {
        const active = button.dataset.foundrySceneActivate === activeUuid;
        button.disabled = active;
        button.textContent = active ? "Active" : "Activate";
    }
}

export async function activateLinkedFoundryScene(uuid, button, allowed) {
    if (!game.user.isGM || !allowed() || button.disabled) return;
    button.disabled = true;
    let activeUuid;
    try {
        const scene = await fromUuid(uuid);
        if (!game.user.isGM || !allowed()) return;
        if (!canActivateFoundryScene(scene)) return ui.notifications.warn("That scene is not available in this world.");
        if (!scene.active) await scene.activate();
        if (scene.active) activeUuid = scene.uuid;
    } finally {
        button.disabled = false;
        refreshLinkedFoundryScenes(activeUuid);
    }
}
