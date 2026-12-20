import {
    CONTENT_CATEGORIES, PRIVATE_LIBRARY_ID, canInstallCompendiumContent, installCompendiumContent, previewCompendiumContent
} from "./compendium-content-installer-logic.js";

let Installer;
let activeWindow;
const INTRO_FLAG = "privateLibraryInstallerOffered";

function installerDependencies() {
    return {itemClass: CONFIG.Item.documentClass, folderClass: CONFIG.Folder.documentClass};
}

export function openCompendiumContentInstaller() {
    if (!canInstallCompendiumContent(game.user) || !Installer) return null;
    activeWindow ??= new Installer();
    return activeWindow.render({force: true});
}

export function registerCompendiumContentInstaller() {
    const {ApplicationV2, HandlebarsApplicationMixin} = foundry.applications.api;
    Installer = class extends HandlebarsApplicationMixin(ApplicationV2) {
        static DEFAULT_OPTIONS = {
            id: "scrpg-private-content-installer",
            window: {title: "Install SCRPG Content", icon: "fa-solid fa-box-open", resizable: true},
            position: {width: 630, height: "auto"},
            actions: {install: InstallerInstall, refresh: InstallerRefresh}
        };

        static PARTS = {
            preview: {template: "systems/scrpg/templates/apps/compendium-content-installer.hbs", scrollable: [""]}
        };

        selected = new Set(CONTENT_CATEGORIES.map(({id}) => id));
        preview = null;
        installing = false;
        outcome = null;

        async _prepareContext(options) {
            const context = await super._prepareContext(options);
            if (!canInstallCompendiumContent(game.user)) return {...context, gm: false};
            if (!this.preview) await this.refresh();
            const preview = this.preview;
            return {...context, gm: true, enabled: preview.enabled, installing: this.installing,
                categories: preview.categories.map(category => ({...category, selected: this.selected.has(category.id)})),
                pending: this.selectedCount(), errors: preview.errors, outcome: this.outcome};
        }

        _onRender(context, options) {
            super._onRender(context, options);
            for (const input of this.element.querySelectorAll("[data-category]")) {
                input.addEventListener("change", () => {
                    if (input.checked) this.selected.add(input.value);
                    else this.selected.delete(input.value);
                    this.updateSelection();
                });
            }
        }

        selectedCount() {
            return this.preview?.categories.reduce((sum, category) =>
                sum + (this.selected.has(category.id) ? category.pending : 0), 0) ?? 0;
        }

        updateSelection() {
            const count = this.selectedCount();
            const counter = this.element.querySelector("[data-selected-count]");
            const button = this.element.querySelector('[data-action="install"]');
            if (counter) counter.textContent = String(count);
            if (button) button.disabled = !count || this.installing;
        }

        async refresh() {
            try {
                this.preview = await previewCompendiumContent(game);
            } catch (error) {
                this.preview = {enabled: false, categories: [], errors: [error.message]};
            }
        }

        async install() {
            if (!canInstallCompendiumContent(game.user) || this.installing || !this.selectedCount()) return;
            this.installing = true;
            this.outcome = null;
            try {
                await this.render();
                this.outcome = await installCompendiumContent(game, installerDependencies(), this.selected);
            } catch (error) {
                this.outcome = {created: 0, errors: [error?.message ?? String(error)]};
            } finally {
                this.installing = false;
                await this.refresh();
                await this.render();
            }
        }

        _onClose(options) {
            if (activeWindow === this) activeWindow = undefined;
            super._onClose(options);
        }
    };

    game.settings.registerMenu("scrpg", "installPrivateContent", {
        name: "SCRPG Private Library",
        label: "Preview Content Installer",
        hint: "Review and copy available character creation Items into this world. Game Masters only.",
        icon: "fa-solid fa-box-open", type: Installer, restricted: true
    });

    Hooks.once("ready", async () => {
        if (!canInstallCompendiumContent(game.user) || !game.modules.get(PRIVATE_LIBRARY_ID)?.active || game.user.getFlag("scrpg", INTRO_FLAG)) return;
        try {
            await openCompendiumContentInstaller();
            await game.user.setFlag("scrpg", INTRO_FLAG, true);
        } catch (error) {
            console.warn("SCRPG | Could not open the private content installer welcome screen.", error);
        }
    });
}

function InstallerInstall() {
    return this.install();
}

async function InstallerRefresh() {
    if (!canInstallCompendiumContent(game.user) || this.installing) return;
    this.outcome = null;
    await this.refresh();
    return this.render();
}
