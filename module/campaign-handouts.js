import {campaignMediaPath, campaignTextTokens} from "./campaign-journal.js";

const title = "Campaign Handout";
const checked = value => value === true || value === "on";
const notify = message => ui.notifications.warn(message);

export function campaignPictures(body) {
    const paths = campaignTextTokens(body).filter(token => token.kind === "image").map(token => token.url);
    return [...new Set(paths)];
}

function picture(src, alt) {
    const image = document.createElement("img");
    image.setAttribute("src",src);
    image.alt = alt;
    return image;
}

function handoutViewer(src, label = title) {
    const path = campaignMediaPath(src,true);
    if (!path) return null;
    const {ImagePopout} = foundry.applications.apps;
    return new ImagePopout({src:path,window:{title:label}});
}

export async function openCampaignHandout(src, caption) {
    if (!game.user.isGM) return;
    const viewer = handoutViewer(src,caption || title);
    if (!viewer) return;
    await viewer.render({force:true});
    const header = viewer.element.querySelector(".window-header");
    if (!header) return viewer;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "scrpg-campaign-share-handout";
    button.textContent = "Share with Players";
    button.title = "Show this picture to connected players";
    button.addEventListener("click", () => {
        if (!game.user.isGM) return;
        const users = Array.from(game.users).filter(user => user.active && !user.isGM).map(user => user.id);
        if (!users.length) return notify("No players are connected to receive this picture.");
        // Use Foundry's native popup delivery; do not attach a private journal UUID or caption.
        viewer.shareImage({users,title,caption:"",uuid:null});
    });
    header.append(button);
    return viewer;
}

function excerptImageOptions(pictures) {
    if (!pictures.length) return "";
    const fieldset = document.createElement("fieldset");
    fieldset.className = "scrpg-excerpt-picture-options";
    fieldset.innerHTML = '<legend>Picture</legend><label class="scrpg-include-picture"><input type="checkbox" name="includePicture"> Include picture</label>';
    const list = document.createElement("div");
    list.className = "scrpg-excerpt-thumbnails";
    pictures.forEach((src,index) => {
        const label = document.createElement("label");
        if (pictures.length > 1) {
            const radio = document.createElement("input");
            radio.type = "radio";
            radio.name = "picture";
            radio.value = String(index);
            if (!index) radio.setAttribute("checked","");
            label.append(radio);
        }
        label.append(picture(src,"Picture " + (index + 1)));
        list.append(label);
    });
    fieldset.append(list);
    return fieldset.outerHTML;
}

export function campaignExcerptContent({text,src}) {
    const content = document.createElement("div");
    content.className = "scrpg-campaign-excerpt";
    if (src) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "scrpg-excerpt-open-image";
        button.title = "Open full-size picture";
        button.setAttribute("aria-label",button.title);
        button.append(picture(src,title));
        content.append(button);
    }
    if (text) {
        const line = document.createElement("div");
        line.className = "scrpg-excerpt-text";
        line.textContent = text;
        content.append(line);
    }
    return content.outerHTML;
}

export async function shareCampaignExcerpt(body, canManage) {
    if (!game.user.isGM || !canManage()) return;
    const pictures = campaignPictures(body);
    const result = await foundry.applications.api.DialogV2.input({
        window:{title:"Share an excerpt with players"},
        content:'<p>Public chat receives only the text you enter and the picture you choose to include.</p>' +
            '<label>Player-facing text<textarea name="excerpt" rows="7" maxlength="30000"></textarea></label>' +
            excerptImageOptions(pictures),
        ok:{label:"Post to chat"}
    });
    if (!result || !game.user.isGM || !canManage()) return;
    const text = String(result.excerpt ?? "").trim().slice(0,30000);
    const index = result.picture == null ? 0 : Number(result.picture);
    const src = checked(result.includePicture) && Number.isInteger(index) ? pictures[index] : null;
    if (!text && !src) return;
    return foundry.documents.ChatMessage.create({content:campaignExcerptContent({text,src}),whisper:[]});
}

export function bindCampaignChatPictures(_message, html) {
    for (const button of html.querySelectorAll?.(".scrpg-campaign-excerpt .scrpg-excerpt-open-image") ?? []) {
        button.onclick = event => {
            event.preventDefault();
            const src = button.querySelector("img")?.getAttribute("src");
            void handoutViewer(src)?.render({force:true});
        };
    }
}
