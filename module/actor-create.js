const ACTOR_CREATE_TEMPLATE = "systems/scrpg/templates/actor-create.hbs";

const GROUPS = [
    {label:"SCRPG.actorCreation.characters", ids:["hero","villain","singleMinion","lieutenant","sidekick","summon"]},
    {label:"SCRPG.actorCreation.planning", ids:["scene","environment","challenge","twist","adventure"]},
    {label:"SCRPG.actorCreation.rosters", ids:["minionGroup","summonsRoster","minion"]}
];

export function actorCreationGroups(types) {
    const remaining = new Map(types.map(option => [option.value, option]));
    const groups = GROUPS.map(({label, ids}) => ({
        label,
        options:ids.flatMap(id => {
            const option = remaining.get(id);
            remaining.delete(id);
            return option ? [option] : [];
        })
    }));
    groups.push({label:"SCRPG.actorCreation.other", options:[...remaining.values()]});
    return groups.filter(group => group.options.length);
}

export function registerActorCreationDialog(config = CONFIG, handlebars = Handlebars) {
    const Actor = config.Actor.documentClass;
    if (!Actor?.createDialog) return;
    handlebars.registerHelper("scrpgActorCreationGroups", actorCreationGroups);

    // Only supply the grouped presentation; the core dialog still handles
    // type restrictions, the proposed name, folders, authorization and creation.
    config.Actor.documentClass = class SCRPGActor extends Actor {
        static createDialog(data, createOptions, dialogOptions, renderOptions) {
            if (dialogOptions?.template) return super.createDialog(data, createOptions, dialogOptions, renderOptions);
            return super.createDialog(data, createOptions,
                {...dialogOptions, template:ACTOR_CREATE_TEMPLATE}, renderOptions);
        }
    };
}
