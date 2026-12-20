export function registerCreditsMenu() {
    const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

    class CreditsWindow extends HandlebarsApplicationMixin(ApplicationV2) {
        static DEFAULT_OPTIONS = {
            id: "scrpg-credits",
            window: { title: "SCRPG.Credits.Title", icon: "fa-solid fa-circle-info", resizable: true },
            position: { width: 560, height: "auto" }
        };

        static PARTS = {
            credits: { template: "systems/scrpg/templates/apps/credits.hbs", scrollable: [""] }
        };
    }

    game.settings.registerMenu("scrpg", "credits", {
        name: "SCRPG.Credits.Title",
        label: "SCRPG.Credits.Open",
        hint: "SCRPG.Credits.Hint",
        icon: "fa-solid fa-circle-info",
        type: CreditsWindow,
        restricted: false
    });
}
