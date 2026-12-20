import {
    isBrowsablePack, buildBrowserIndex, filterBrowserEntries, browserOptions, browserDragData
} from "./compendium-browser-index.js";

import {canInstallCompendiumContent} from "./compendium-content-installer-logic.js";

const PAGE_SIZE = 50;
const FILTER_FIELDS = ["kind", "source", "supplement", "zone", "action", "basicActions"];
const TEMPLATE = "systems/scrpg/templates/apps/compendium-browser.hbs";
const LAUNCHER = "[data-scrpg-compendium-browser]";
const packageTitle = pack => game.modules.get(pack.metadata.packageName)?.title
    ?? (pack.metadata.packageType === "system" ? game.system.title : "");

function cell(row, text) {
    const target = row.insertCell();
    if (text) target.textContent = text;
    return target;
}

function appendEntry(tbody, entry) {
    const row = tbody.insertRow();
    const nameCell = cell(row);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "scrpg-compendium-entry";
    button.dataset.uuid = entry.uuid;
    if (entry.thumbnail) {
        const image = document.createElement("img");
        image.src = entry.thumbnail;
        image.alt = "";
        image.loading = "lazy";
        image.draggable = false;
        image.className = "scrpg-compendium-thumbnail";
        button.append(image);
    }
    const label = document.createElement("span");
    label.textContent = entry.name;
    button.append(label);
    button.draggable = true;
    button.title = "Open or drag to a compatible sheet or sidebar";
    nameCell.append(button);

    const detail = cell(row, entry.kind);
    const qualifiers = [entry.zone, entry.action, ...entry.basicActions].filter(Boolean);
    if (qualifiers.length) appendSubline(detail, qualifiers.join(" · "));

    const source = cell(row, entry.page ? entry.source + " · p. " + entry.page : entry.source);
    if (entry.supplement) appendSubline(source, ["Supplements", entry.supplement, entry.packName].join(" / "));
    else if (entry.packName !== entry.source) appendSubline(source, entry.packName);
}

function appendSubline(parent, text) {
    const sub = document.createElement("small");
    sub.textContent = text;
    parent.append(sub);
}

export function addBrowserLauncher(root, open) {
    const header = root?.querySelector?.(".directory-header .header-actions");
    if (!header || header.querySelector(LAUNCHER)) return;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.scrpgCompendiumBrowser = "";
    button.innerHTML = '<i class="fa-solid fa-book-open" aria-hidden="true"></i><span>Browse Compendiums</span>';
    button.addEventListener("click", open);
    header.append(button);
}

export function registerCompendiumBrowser({openContentInstaller} = {}) {
    const {ApplicationV2, HandlebarsApplicationMixin} = foundry.applications.api;
    class CompendiumBrowser extends HandlebarsApplicationMixin(ApplicationV2) {
        static DEFAULT_OPTIONS = {
            id: "scrpg-compendium-browser",
            classes: ["scrpg-compendium-browser"],
            window: {title: "Compendium Browser", icon: "fa-solid fa-book-open", resizable: true},
            position: {width: 825, height: 660}
        };

        static PARTS = { browser: {template: TEMPLATE} };

        #entries = [];
        #entryByUuid = new Map();
        #filters = {query: "", kind: "", source: "", supplement: "", zone: "", action: "", basicActions: ""};
        #page = 0;
        #generation = 0;
        #loading = false;
        #failed = 0;

        async _onRender(context, options) {
            await super._onRender(context, options);
            const root = this.element.querySelector(".scrpg-compendium-browser-content");
            if (root && !root.dataset.ready) {
                root.dataset.ready = "true";
                this.#connect(root);
                this.#rebuild(root);
                root.querySelector('input[name="query"]').focus();
            }
        }

        async _onClose(options) {
            ++this.#generation;
            this.#loading = false;
            await super._onClose(options);
        }

        #connect(root) {
            const installer = root.querySelector('[data-browser-command="import"]');
            installer.hidden = !(canInstallCompendiumContent(game.user) && typeof openContentInstaller === "function");
            const search = root.querySelector('input[name="query"]');
            search.value = this.#filters.query;
            search.addEventListener("input", () => this.#setFilter(root, "query", search.value));
            for (const field of FILTER_FIELDS) {
                root.querySelector('select[name="' + field + '"]').addEventListener("change", event =>
                    this.#setFilter(root, field, event.target.value));
            }

            root.addEventListener("click", event => {
                const button = event.target.closest("button");
                if (!button) return;
                if (button.dataset.uuid) return void this.#openEntry(button.dataset.uuid);
                const command = button.dataset.browserCommand;
                if (command === "import" && canInstallCompendiumContent(game.user)) return void openContentInstaller?.();
                if (command === "refresh") return void this.#rebuild(root);
                if (command === "reset") return this.#reset(root);
                if (command !== "prev" && command !== "next") return;
                this.#page += command === "prev" ? -1 : 1;
                this.#paint(root);
                root.querySelector(".scrpg-compendium-results").scrollTop = 0;
            });

            root.addEventListener("dragstart", event => {
                const entry = this.#visibleEntry(event.target.closest("[data-uuid]")?.dataset.uuid);
                if (!entry || !event.dataTransfer) return event.preventDefault();
                event.dataTransfer.effectAllowed = "copy";
                event.dataTransfer.setData("text/plain", JSON.stringify(browserDragData(entry)));
            });
        }

        async #rebuild(root) {
            const generation = ++this.#generation;
            this.#loading = true;
            this.#failed = 0;
            this.#paint(root);
            const result = await buildBrowserIndex(game.packs.values(), packageTitle);
            if (generation !== this.#generation || !root.isConnected) return;
            this.#entries = result.entries;
            this.#entryByUuid = new Map(result.entries.map(entry => [entry.uuid, entry]));
            this.#failed = result.failed;
            this.#loading = false;
            this.#populateFilters(root);
            this.#paint(root);
        }

        #populateFilters(root) {
            const entries = this.#visibleEntries();
            for (const field of FILTER_FIELDS) {
                const select = root.querySelector('select[name="' + field + '"]');
                const choices = browserOptions(entries, field);
                if (!choices.includes(this.#filters[field])) this.#filters[field] = "";
                const options = choices.map(value => new Option(value, value));
                if (field === "supplement") {
                    select.closest("label").hidden = !options.length;
                    const group = document.createElement("optgroup");
                    group.label = "Supplements";
                    group.append(...options);
                    select.replaceChildren(new Option(select.dataset.allLabel, ""), group);
                } else {
                    select.replaceChildren(new Option(select.dataset.allLabel, ""), ...options);
                }
                select.value = this.#filters[field];
            }
        }

        #setFilter(root, field, value) {
            this.#filters[field] = value;
            this.#page = 0;
            this.#paint(root);
            root.querySelector(".scrpg-compendium-results").scrollTop = 0;
        }

        #reset(root) {
            for (const field of Object.keys(this.#filters)) {
                this.#filters[field] = "";
                root.querySelector('[name="' + field + '"]').value = "";
            }
            this.#page = 0;
            this.#paint(root);
            root.querySelector('input[name="query"]').focus();
        }

        #visibleEntries() {
            const packs = new Set(Array.from(game.packs.values()).filter(isBrowsablePack).map(pack => pack.collection));
            return this.#entries.filter(entry => packs.has(entry.packId));
        }

        #paint(root) {
            const matches = this.#loading ? [] : filterBrowserEntries(this.#visibleEntries(), this.#filters);
            const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
            this.#page = Math.min(pages - 1, Math.max(0, this.#page));
            const tbody = root.querySelector("[data-browser-rows]");
            tbody.replaceChildren();
            for (const entry of matches.slice(this.#page * PAGE_SIZE, (this.#page + 1) * PAGE_SIZE)) appendEntry(tbody, entry);

            let status = this.#loading ? "Indexing accessible compendiums…" : matches.length
                ? matches.length.toLocaleString() + (matches.length === 1 ? " match" : " matches")
                : "No matches in accessible compendiums.";
            if (this.#failed) status += " Some compendiums could not be read. Try Refresh.";
            root.querySelector("[data-browser-status]").textContent = status;
            root.querySelector("[data-browser-page]").textContent = "Page " + (this.#page + 1) + " of " + pages;
            root.querySelector('[data-browser-command="prev"]').disabled = this.#page === 0;
            root.querySelector('[data-browser-command="next"]').disabled = this.#page + 1 === pages;
            root.querySelector('[data-browser-command="refresh"]').disabled = this.#loading;
        }

        #visibleEntry(uuid) {
            const entry = this.#entryByUuid.get(uuid);
            return entry && isBrowsablePack(game.packs.get(entry.packId)) ? entry : null;
        }

        async #openEntry(uuid) {
            const entry = this.#visibleEntry(uuid);
            if (!entry) return ui.notifications.warn("This compendium entry is no longer available.");
            try {
                const record = await game.packs.get(entry.packId)?.getDocument(entry.id);
                if (!this.#visibleEntry(uuid) || !record?.sheet || !record.testUserPermission(game.user, "LIMITED")) {
                    return ui.notifications.warn("This compendium entry is no longer available.");
                }
                const sheet = record.sheet;
                return await sheet.render(sheet instanceof ApplicationV2 ? {force: true} : true);
            } catch (error) {
                console.warn("SCRPG | Unable to open a compendium entry", error);
                ui.notifications.warn("Could not open this compendium entry.");
            }
        }
    }

    let browser;
    const open = () => (browser ??= new CompendiumBrowser()).render({force: true});
    Hooks.on("renderCompendiumDirectory", (_app, element) => addBrowserLauncher(element, open));
    game.keybindings.register("scrpg", "compendiumBrowser", {
        name: "Open Compendium Browser",
        hint: "Search accessible Actor and Item compendiums.",
        onDown: () => { open(); return true; }
    });
}
