import {applyLibraryUpdates, previewLibraryUpdates} from "./compendium-content-updater.js";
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
            actions: {install: InstallerInstall, refresh: InstallerRefresh,
                showUpdates: InstallerShowUpdates, showInstall: InstallerShowInstall, applyUpdates: InstallerApplyUpdates,
                selectVerified: InstallerSelectVerified, clearUpdates: InstallerClearUpdates}
        };

        static PARTS = {
            preview: {template: "systems/scrpg/templates/apps/compendium-content-installer.hbs", scrollable: ["", ".scrpg-installer-update-scroll"]}
        };

        selected = new Set(CONTENT_CATEGORIES.map(({id}) => id));
        preview = null;
        installing = false;
        outcome = null;
        updating = false;
        updateMode = false;
        updatePreview = null;
        updateOutcome = null;
        chosenUpdates = new Set();

        async _prepareContext(options) {
            const context = await super._prepareContext(options);
            if (!canInstallCompendiumContent(game.user)) return {...context, gm: false};
            if (this.updateMode) {
                if (!this.updatePreview) await this.refreshUpdates();
                return {...context, gm:true, updateMode:true, updating:this.updating,
                    updateOutcome:this.updateOutcome, ...this.updatePreview,
                    rows:this.updatePreview.rows.map(row => ({...row, selected:this.chosenUpdates.has(row.id)})),
                    chosenUpdates:this.chosenUpdates.size,
                    verifiedCount:this.updatePreview.rows.filter(row => !row.needsCopy).length};
            }
            if (!this.preview) await this.refresh();
            const preview = this.preview;
            return {...context, gm: true, enabled: preview.enabled, installing: this.installing,
                categories: preview.categories.map(category => ({...category, selected: this.selected.has(category.id)})),
                pending: this.selectedCount(), errors: preview.errors, outcome: this.outcome};
        }

        _onRender(context, options) {
            super._onRender(context, options);
            for (const input of this.element.querySelectorAll("[data-update-id]")) {
                input.addEventListener("change", () => {
                    if (input.checked) this.chosenUpdates.add(input.value);
                    else this.chosenUpdates.delete(input.value);
                    const button = this.element.querySelector('[data-action="applyUpdates"]');
                    if (button) button.disabled = this.updating || !this.chosenUpdates.size;
                    const count = this.element.querySelector("[data-update-count]");
                    if (count) count.textContent = String(this.chosenUpdates.size);
                });
            }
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

        async refreshUpdates() {
            this.chosenUpdates.clear();
            try {
                this.updatePreview = await previewLibraryUpdates(game);
            } catch (error) {
                this.updatePreview = {enabled:false, rows:[], errors:[error.message]};
            }
        }

        async applyUpdates() {
            if (!canInstallCompendiumContent(game.user) || !this.updateMode || this.updating || !this.chosenUpdates.size) return;
            const rows = this.updatePreview.rows.filter(row => this.chosenUpdates.has(row.id));
            this.updating = true;
            this.updateOutcome = null;
            try {
                await this.render();
                this.updateOutcome = await applyLibraryUpdates(game, installerDependencies(), rows);
            } catch (error) {
                this.updateOutcome = {updated:0, preserved:0, errors:[error.message]};
            } finally {
                this.updating = false;
                await this.refreshUpdates();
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
        hint: "Install new character creation Items or review wording updates for previously imported copies. Game Masters only.",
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
    if (!this.updateMode && !this.updating) return this.install();
}

async function InstallerRefresh() {
    if (!canInstallCompendiumContent(game.user) || this.installing) return;
    this.outcome = null;
    await this.refresh();
    return this.render();
}

function InstallerShowUpdates() {
    if (!canInstallCompendiumContent(game.user) || this.installing || this.updating) return;
    this.updateMode = true;
    this.updatePreview = null;
    this.updateOutcome = null;
    return this.render();
}

function InstallerShowInstall() {
    if (!canInstallCompendiumContent(game.user) || this.updating) return;
    this.updateMode = false;
    this.updatePreview = null;
    this.chosenUpdates.clear();
    return this.render();
}

function InstallerApplyUpdates() {
    return this.applyUpdates();
}

function InstallerSelectVerified() {
    if (!canInstallCompendiumContent(game.user) || !this.updateMode || this.updating) return;
    for (const row of this.updatePreview.rows) if (!row.needsCopy) this.chosenUpdates.add(row.id);
    return this.render();
}

function InstallerClearUpdates() {
    if (!canInstallCompendiumContent(game.user) || !this.updateMode || this.updating) return;
    this.chosenUpdates.clear();
    return this.render();
}
