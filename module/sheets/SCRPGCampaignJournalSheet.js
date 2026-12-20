import {activateLinkedFoundryScene,refreshLinkedFoundryScenes} from "../linked-foundry-scenes.js";
import {bindCampaignChatPictures,openCampaignHandout,shareCampaignExcerpt} from "../campaign-handouts.js";
import {
    CAMPAIGN_PAGE_TYPE, CAMPAIGN_DICE, CAMPAIGN_BLOCK_LIMIT, campaignPageModel,
    campaignLinkable, campaignCanShareLink, campaignLinkGroups, campaignMediaPath, campaignTextTokens
} from "../campaign-journal.js";

const systemRoot = "systems/scrpg";
const campaignTemplate = systemRoot + "/templates/sheets/campaign-journal.hbs";
const notify = message => ui.notifications.warn(message);
const dialog = () => foundry.applications.api.DialogV2;
const ownedByGM = () => ({default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE});
const newBlock = () => ({key:foundry.utils.randomID(),heading:"",body:"",links:[]});
const newPage = name => ({name,type:CAMPAIGN_PAGE_TYPE,ownership:ownedByGM(),system:{blocks:[newBlock()]}});

function blockMarkup(body) {
    const parent = document.createElement("div");
    for (const token of campaignTextTokens(body)) {
        if (token.kind === "text") { parent.append(token.value); continue; }
        if (token.kind === "die") {
            const die = document.createElement("span");
            die.className = "scrpg-polymath-die";
            die.dataset.die = token.value;
            die.textContent = token.value;
            die.title = token.value;
            parent.append(die);
        } else if (token.kind === "image") {
            const button = document.createElement("button");
            button.type = "button";
            button.dataset.campaignPreview = token.url;
            button.dataset.caption = token.label;
            button.title = "Preview image";
            const image = document.createElement("img");
            image.src = token.url;
            image.alt = token.label;
            image.loading = "lazy";
            button.append(image);
            parent.append(button);
        } else {
            const a = document.createElement("a");
            a.textContent = token.label;
            if (token.kind === "document") {
                // A private link is resolved at click time and never grants access.
                a.href = "#";
                a.dataset.campaignOpen = token.uuid;
            } else {
                a.href = token.url;
                a.target = "_blank";
                a.rel = "noopener noreferrer";
            }
            parent.append(a);
        }
    }
    return parent.innerHTML;
}

async function openCampaignLink(uuid) {
    let target;
    try { target = await fromUuid(uuid); }
    catch { /* Old or absent document. */ }
    if (!campaignLinkable(target) || !target.testUserPermission(game.user,"LIMITED")) return notify("This link is unavailable.");
    if (target.documentName === "Scene") return target.view();
    if (target.documentName === "JournalEntryPage") return target.parent.sheet.render({force:true,pageId:target.id});
    return target.sheet?.render(target.sheet.isV2 ? {force:true} : true);
}

async function shareCampaignLink(uuid) {
    if (!game.user.isGM) return;
    let target;
    try { target = await fromUuid(uuid); }
    catch { /* The link may have expired while the dialog is open. */ }
    if (!campaignCanShareLink(target,game.users)) return notify("Players do not all have access to this document. Share a handout instead.");
    const linkText = document.createElement("strong");
    linkText.textContent = target.name;
    if (!await dialog().confirm({window:{title:"Share link with players"},
        content:"<p>Post a link to " + linkText.outerHTML + " in public chat? This does not change permissions.</p>"})) return;
    // Recheck permissions after the confirmation before publishing.
    if (!campaignCanShareLink(target,game.users)) return notify("The link is no longer available to all players.");
    const anchor = document.createElement("a");
    anchor.className = "content-link";
    anchor.dataset.uuid = target.uuid;
    anchor.textContent = target.name;
    return foundry.documents.ChatMessage.create({content:anchor.outerHTML,whisper:[]});
}

export async function createPrivateCampaignJournal(name, initialPage = "Opening") {
    if (!game.user.isGM || !name?.trim()) return;
    return foundry.documents.JournalEntry.implementation.create({
        name:name.trim(), ownership:ownedByGM(), pages:[newPage(initialPage)]
    });
}

async function createManager() {
    if (!game.user.isGM) return;
    const result = await dialog().input({window:{title:"New Campaign Manager"},
        content:'<label>Campaign name<input name="name" maxlength="180" required /></label><p>The journal starts GM-only.</p>',
        ok:{label:"Create journal"}});
    const name = result?.name?.trim();
    if (!name) return;
    const journal = await createPrivateCampaignJournal(name);
    return journal?.sheet.render({force:true});
}

export function registerCampaignJournal() {
    const Base = foundry.applications.sheets.journal.JournalEntryPageHandlebarsSheet;
    class SCRPGCampaignJournalSheet extends Base {
        static DEFAULT_OPTIONS = {
            classes:["scrpg-campaign-window"], position:{width:970,height:760},
            form:{submitOnChange:false},
            actions:{closeCampaignEditor:async function() {
                try { await this.closeCampaignEditor(); }
                catch (error) { notify(error.message); }
            }}
        };

        static EDIT_PARTS = {
            header:{...Base.EDIT_PARTS.header,classes:[...(Base.EDIT_PARTS.header.classes ?? []),"scrpg-campaign-editor-header"]},
            content:{template:campaignTemplate,classes:["scrollable"],scrollable:[""]},
            footer:{...Base.EDIT_PARTS.footer,classes:[...(Base.EDIT_PARTS.footer.classes ?? []),"scrpg-campaign-editor-footer"]}
        };
        // Foundry copies only the children of a root part in journal view mode.
        // Keep the styled section as a nested part so its classes survive embedding.
        static VIEW_PARTS = {content:{template:campaignTemplate}};

        get canManage() { return Boolean(game.user.isGM && this.page.isOwner); }

        async _prepareContentContext(context) {
            context.canManage = this.canManage;
            context.editBlocks = this.canManage && !this.isView;
            context.campaignDice = CAMPAIGN_DICE;
            // Do not render GM content in a player's page, even if a GM changes the native journal ownership.
            context.blocks = this.canManage ? await Promise.all(this.page.system.blocks.map(async block => ({
                key:block.key, heading:block.heading, body:block.body, markup:blockMarkup(block.body),
                groups:await campaignLinkGroups(block.links,fromUuid,game.users)
            }))) : [];
        }

        _prepareFooterContext(context) {
            context.buttons = [
                {type:"submit",label:"Save",icon:"fa-solid fa-floppy-disk"},
                {type:"button",label:"Close",action:"closeCampaignEditor"}
            ];
        }

        async closeCampaignEditor() {
            if (!this.canManage || this.isView) return;
            const fields = this.element.querySelectorAll(".scrpg-campaign-editor-header input,.scrpg-campaign-editor-header select,[data-block-heading],[data-block-body]");
            const dirty = Array.from(fields).some(field => {
                if (field.type === "checkbox") return field.checked !== field.defaultChecked;
                if (field.tagName === "SELECT") {
                    const options = Array.from(field.options);
                    return field.value !== ([...options].reverse().find(option=>option.defaultSelected) ?? options[0])?.value;
                }
                return field.value !== field.defaultValue;
            });
            if (dirty && !await dialog().confirm({window:{title:"Close without saving?"},
                content:"<p>Unsaved changes to this page will be discarded.</p>",rejectClose:false})) return;
            return this.close();
        }

        _prepareSubmitData(event, form, formData, updateData) {
            if (!this.canManage) throw new Error("Only the GM can edit Campaign Manager notes.");
            const data = super._prepareSubmitData(event,form,formData,updateData);
            return {...data,"system.blocks":this.readBlocks(form)};
        }

        readBlocks(root = this.element) {
            return this.page.system.blocks.map(block => {
                const editor = [...root.querySelectorAll("[data-block-key]")].find(el=>el.dataset.blockKey===block.key);
                return {key:block.key,
                    heading:editor?.querySelector("[data-block-heading]")?.value ?? block.heading,
                    body:editor?.querySelector("[data-block-body]")?.value ?? block.body,
                    links:[...block.links]};
            });
        }

        async updateBlocks(change) {
            if (!this.canManage || this._savingBlocks) return;
            this._savingBlocks = true;
            try {
                const blocks = this.readBlocks();
                if (change(blocks) === false) return;
                const name = this.element.querySelector('input[name="name"]')?.value.trim();
                await this.page.update({"system.blocks":blocks,...(name ? {name} : {})});
            } finally { this._savingBlocks = false; }
        }

        async _onRender(context, options) {
            await super._onRender(context,options);
            if (!this.canManage) return;
            const content = this.element.matches(".scrpg-campaign-page") ? this.element : this.element.querySelector(".scrpg-campaign-page");
            if (!content || content.dataset.bound) return;
            content.dataset.bound = "true";
            content.addEventListener("click",event=>{
                void this.onCampaignClick(event).catch(error=>notify(error.message));
            });
            if (this.isView) return;
            content.addEventListener("dragover",event=>{
                if (event.target.closest("[data-campaign-drop],[data-block-body]")) event.preventDefault();
            });
            content.addEventListener("drop",event=>{
                if (!event.target.closest("[data-campaign-drop],[data-block-body]")) return;
                event.preventDefault();
                event.stopPropagation();
                void this.dropCampaignLink(event).catch(error=>notify(error.message));
            });
        }

        async onCampaignClick(event) {
            if (!this.canManage) return;
            const target = event.target.closest("[data-campaign-open],[data-foundry-scene-activate],[data-campaign-share],[data-campaign-preview],[data-campaign-action]");
            if (!target) return;
            event.preventDefault();
            event.stopPropagation();
            const {campaignOpen,foundrySceneActivate,campaignShare,campaignPreview,campaignAction} = target.dataset;
            if (foundrySceneActivate) return activateLinkedFoundryScene(foundrySceneActivate,target,()=>
                this.isView && this.canManage && this.page.system.blocks.some(block=>block.links.includes(foundrySceneActivate)));
            if (campaignOpen) return openCampaignLink(campaignOpen);
            if (campaignShare) return shareCampaignLink(campaignShare);
            if (campaignPreview) return openCampaignHandout(campaignPreview,target.dataset.caption);
            const block = target.closest("[data-block-key]");
            const key = block?.dataset.blockKey;
            const body = block?.querySelector("[data-block-body]");
            if (campaignAction === "excerpt") {
                const source = body?.value ?? this.page.system.blocks.find(entry=>entry.key===key)?.body;
                return shareCampaignExcerpt(source,()=>this.canManage);
            }
            if (campaignAction === "add-page") {
                const result = await dialog().input({window:{title:"Add campaign page"},
                    content:'<label>Page name<input name="name" maxlength="180" required /></label>'});
                const name = result?.name?.trim();
                if (!name) return;
                await this.updateBlocks(()=>true);
                const parent = this.page.parent;
                const sort = Math.max(0,...parent.pages.map(page=>page.sort)) + CONST.SORT_INTEGER_DENSITY;
                const [page] = await parent.createEmbeddedDocuments("JournalEntryPage",[{...newPage(name),sort}]);
                if (page) this.page.parent.sheet.render({force:true,pageId:page.id});
                return;
            }
            if (campaignAction === "add-block") return this.updateBlocks(blocks=>{
                if (blocks.length >= CAMPAIGN_BLOCK_LIMIT) { notify("This page is full. Add another campaign page."); return false; }
                blocks.push(newBlock());
            });
            if (campaignAction === "delete-block") {
                if (!await dialog().confirm({window:{title:"Delete this text block?"},
                    content:"<p>This removes its notes and link list, not the linked documents.</p>"})) return;
                return this.updateBlocks(blocks=>{
                    const index = blocks.findIndex(block=>block.key===key);
                    if (index < 0) return false;
                    blocks.splice(index,1);
                });
            }
            if (campaignAction === "remove-link") return this.updateBlocks(blocks=>{
                const entry = blocks.find(block=>block.key===key);
                if (!entry) return false;
                entry.links = entry.links.filter(uuid=>uuid!==target.dataset.uuid);
            });
            if (!body) return;
            if (campaignAction === "insert-die") {
                const die = block.querySelector("[data-campaign-die]").value;
                if (CAMPAIGN_DICE.includes(die)) this.insert(body,"[" + die + "]");
            } else if (campaignAction === "insert-image") {
                const Picker = foundry.applications.apps.FilePicker.implementation;
                return new Picker({type:"image",callback:path=>{
                    if (campaignMediaPath(path,true)) this.insert(body,"![](" + path.replaceAll(")","%29") + ")");
                }}).browse();
            } else if (campaignAction === "insert-link") {
                const result = await dialog().input({window:{title:"Insert a web link"},
                    content:'<label>Link text<input name="label" /></label><label>URL<input name="url" type="url" required /></label>'});
                if (!result) return;
                const url = campaignMediaPath(result.url);
                if (!url) return notify("Enter an http or https link.");
                const caption = String(result.label || "Link").replace(/[\]\r\n]/g," ");
                this.insert(body,"[" + caption + "](" + url.replaceAll(")","%29") + ")");
            }
        }

        insert(input,text) {
            if (!input.isConnected) return;
            input.setRangeText(text,input.selectionStart,input.selectionEnd,"end");
            input.focus();
        }

        async dropCampaignLink(event) {
            const {TextEditor} = foundry.applications.ux;
            const data = TextEditor.implementation.getDragEventData(event);
            if (!data?.uuid) return notify("Drop a Foundry Scene, Actor, journal, or item.");
            const blockKey = event.target.closest("[data-block-key]")?.dataset.blockKey;
            const target = await fromUuid(data.uuid);
            if (!campaignLinkable(target) || !target.testUserPermission(game.user,"LIMITED")) return notify("This document cannot be linked.");
            if (event.target.matches("[data-block-body]")) {
                const name = target.name.replace(/[}\r\n]/g," ");
                return this.insert(event.target,"@UUID[" + target.uuid + "]{" + name + "}");
            }
            return this.updateBlocks(blocks=>{
                const block = blocks.find(entry=>entry.key===blockKey);
                if (!block || block.links.includes(target.uuid)) return false;
                if (block.links.length >= 100) { notify("This block has 100 links. Add another block."); return false; }
                block.links.push(target.uuid);
            });
        }
    }

    CONFIG.JournalEntryPage.dataModels[CAMPAIGN_PAGE_TYPE] = campaignPageModel(foundry);
    CONFIG.JournalEntryPage.typeLabels ??= {};
    CONFIG.JournalEntryPage.typeLabels[CAMPAIGN_PAGE_TYPE] = "SCRPG.campaignJournal.pageType";
    CONFIG.JournalEntryPage.typeIcons ??= {};
    CONFIG.JournalEntryPage.typeIcons[CAMPAIGN_PAGE_TYPE] = "fa-solid fa-book-open";
    foundry.applications.apps.DocumentSheetConfig.registerSheet(foundry.documents.JournalEntryPage,
        "SCRPG",SCRPGCampaignJournalSheet,{types:[CAMPAIGN_PAGE_TYPE],makeDefault:true,label:"SCRPG.campaignJournal.pageType"});
    Hooks.on("renderChatMessageHTML",bindCampaignChatPictures);
    Hooks.on("updateScene", (scene,changes) => {
        if (game.user.isGM && changes.active === true) refreshLinkedFoundryScenes(scene.uuid);
    });
    Hooks.on("preCreateJournalEntryPage",(page,_data,_options,userId)=>{
        if (page.type !== CAMPAIGN_PAGE_TYPE) return;
        if (!game.users.get(userId)?.isGM) return false;
        page.updateSource({ownership:ownedByGM()});
    });
    Hooks.on("renderJournalDirectory",(_app,html)=>{
        if (!game.user.isGM || !html?.querySelector) return;
        const directory = html.querySelector(".directory-header");
        if (!directory || directory.querySelector("[data-scrpg-create-campaign]")) return;
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.scrpgCreateCampaign = "true";
        button.textContent = "New Campaign Manager";
        button.addEventListener("click",()=>{void createManager().catch(error=>notify(error.message));});
        directory.prepend(button);
    });
}
