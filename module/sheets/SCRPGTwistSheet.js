import { TWIST_CATEGORIES, TWIST_SEVERITIES, writeTwistDrag } from "../twists.js";

export class SCRPGTwistSheet extends foundry.appv1.sheets.ActorSheet {
    static get defaultOptions() {
        return foundry.utils.mergeObject(super.defaultOptions, {
            classes:["scrpg-twist","sheet","actor"], width:560, height:530,
            closeOnSubmit:false, submitOnChange:true
        });
    }

    get template() { return "systems/scrpg/templates/sheets/twist-sheet.hbs"; }

    async getData(options) {
        return {...await super.getData(options), twist:this.actor.system, editable:this.isEditable,
            examplePage:this.actor.flags.scrpg?.example ? this.actor.flags.scrpg.page : null, categories:TWIST_CATEGORIES, severities:TWIST_SEVERITIES, canDrag:!this.actor.isToken};
    }

    activateListeners(html) {
        super.activateListeners(html);
        html.find("[data-scrpg-twist-drag]").on("dragstart", event => writeTwistDrag(event.originalEvent ?? event, this.actor));
    }
}
